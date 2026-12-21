/**
 * @file Types a dashboard message into the terminal of a *running* Claude Code
 * session, as if the user had typed it there. Which sessions accept messages
 * is decided on this machine only: `claudeCodeAgentMonitor.remoteInput.sessions`
 * lists session names (`*` wildcard); empty (default) means none.
 *
 * Finding the terminal: Claude Code registers every live session in
 * `<claude dir>/sessions/<pid>.json` (id, name, status). The terminal is the
 * one whose shell is an ancestor of that process. Terminals belong to a VS
 * Code window and only one window hosts the machine agent, so every window
 * serves a private socket (`~/.ccam/windows/<pid>.sock`) and the agent's
 * window asks them all.
 *
 * Rules that keep this safe:
 *  - never type while a dialog is open (`waiting`): Enter would pick its default
 *    answer, usually "Yes"; never type while Claude works (a dialog could open
 *    mid-message) — the dashboard waits for the session to become free;
 *  - never type into a window that lost its client: its host process lives on
 *    for hours and swallows the text (checked by a round trip to the UI);
 *  - control characters are removed, so a message cannot send key presses;
 *  - "delivered" is reported only once the message is in the transcript.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const MAX_TEXT_CHARS = 10_000;
/** Statuses in which the prompt is free. `shell`: idle with a background shell. */
const FREE_STATUSES = new Set(["idle", "shell"]);
const CHUNK_CHARS = 400;
const KEY_GAP_MS = 30;
const LIVE_TIMEOUT_MS = 1500;
const CONFIRM_TIMEOUT_MS = 10_000;
/** Claude Code's "stash prompt" key: a half-typed draft is put back after sending. */
const STASH_KEY = "\x13";
/** Newline inside the prompt (Alt+Enter); a plain line feed would submit each line. */
const NEWLINE_KEY = "\x1b\r";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

/** Session names allowed by the setting: `*` matches anything, case-insensitive. */
function nameAllowed(name, patterns) {
  if (typeof name !== "string" || !name || !Array.isArray(patterns)) return false;
  return patterns.some((raw) => {
    const pattern = typeof raw === "string" ? raw.trim() : "";
    if (!pattern) return false;
    const source = pattern
      .split("*")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    return new RegExp(`^${source}$`, "i").test(name);
  });
}

/**
 * Normalize a message for typing. Throws `EBADTEXT` for an empty or oversized
 * one, and for a leading `/` or `!`: those are commands of the terminal UI
 * (`/exit` ends the session, `!` runs a shell command), not messages.
 */
function cleanText(text) {
  if (typeof text !== "string") throw fail("EBADTEXT", "text is required", 400);
  const clean = text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "")
    .trim();
  if (!clean) throw fail("EBADTEXT", "the message is empty", 400);
  if (clean.length > MAX_TEXT_CHARS) {
    throw fail("EBADTEXT", `the message is longer than ${MAX_TEXT_CHARS} characters`, 400);
  }
  if (/^[/!]/.test(clean)) {
    throw fail("EBADTEXT", "a message cannot start with / or ! (terminal commands)", 400);
  }
  return clean;
}

/** `{ ppid, start }` of a process, or null when it is gone (or unsupported). */
function processInfo(pid) {
  if (process.platform === "linux") {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return { ppid: Number(fields[1]), start: fields[19] };
    } catch {
      return null;
    }
  }
  if (process.platform === "darwin") {
    try {
      const out = execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" });
      return { ppid: Number(out.trim()), start: null };
    } catch {
      return null;
    }
  }
  return null;
}

/** The pid and all its ancestors. */
function ancestors(pid, info = processInfo) {
  const chain = new Set();
  let current = pid;
  while (current > 1 && !chain.has(current) && chain.size < 64) {
    chain.add(current);
    const next = info(current);
    if (!next || !Number.isFinite(next.ppid)) break;
    current = next.ppid;
  }
  return chain;
}

/** Live registry entries of a session id (stale files of dead processes are skipped). */
function liveSessions(claudeDirs, sessionId, info = processInfo) {
  const found = new Map();
  for (const dir of claudeDirs) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(dir, "sessions"));
    } catch {
      continue;
    }
    for (const file of files) {
      if (!/^\d+\.json$/.test(file)) continue;
      let entry;
      try {
        entry = JSON.parse(fs.readFileSync(path.join(dir, "sessions", file), "utf8"));
      } catch {
        continue;
      }
      if (!entry || entry.sessionId !== sessionId || !Number.isInteger(entry.pid)) continue;
      const proc = info(entry.pid);
      if (!proc) continue;
      // A recycled pid is another process.
      if (proc.start && entry.procStart && String(entry.procStart) !== proc.start) continue;
      found.set(entry.pid, entry);
    }
  }
  return [...found.values()];
}

/** The session's main transcript file, or null. */
function transcriptPath(claudeDirs, sessionId) {
  for (const dir of claudeDirs) {
    let projects = [];
    try {
      projects = fs.readdirSync(path.join(dir, "projects"));
    } catch {
      continue;
    }
    for (const project of projects) {
      const file = path.join(dir, "projects", project, `${sessionId}.jsonl`);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/** User prompts appended to a transcript after `offset`. */
function promptsAfter(file, offset) {
  const size = fileSize(file);
  if (size <= offset) return [];
  const buf = Buffer.alloc(size - offset);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buf, 0, buf.length, offset);
  } finally {
    fs.closeSync(fd);
  }
  const prompts = [];
  for (const line of buf.toString("utf8").split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === "user" && !entry.isMeta && !entry.toolUseResult) {
      const content = entry.message && entry.message.content;
      if (typeof content === "string") prompts.push(content);
      else if (Array.isArray(content)) {
        prompts.push(
          content
            .filter((b) => b && b.type === "text")
            .map((b) => b.text)
            .join("\n")
        );
      }
    } else if (entry.type === "queue-operation" && entry.operation === "enqueue") {
      prompts.push(String(entry.content || ""));
    }
  }
  return prompts;
}

const squash = (s) => String(s).replace(/\s+/g, " ").trim();

/** Key sequences that enter `text` into the prompt (without submitting it). */
function keystrokes(text) {
  const keys = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    // An open `@file` suggestion would take the next Enter; a space closes it.
    const typed = /(^|\s)@\S*$/.test(line) ? `${line} ` : line;
    const chars = [...typed];
    for (let k = 0; k < chars.length; k += CHUNK_CHARS) {
      keys.push(chars.slice(k, k + CHUNK_CHARS).join(""));
    }
    if (i < lines.length - 1) keys.push(NEWLINE_KEY);
  });
  return keys;
}

/** Private directory of the per-window sockets. */
function windowsDir() {
  return path.join(process.env.CCAM_STATE_DIR || path.join(os.homedir(), ".ccam"), "windows");
}

class SessionInput {
  /**
   * @param {object} vscode
   * @param {{ claudeDirs: () => string[], patterns: () => string[], log?: (s: string) => void,
   *   confirmMs?: number, liveMs?: number }} opts
   */
  constructor(vscode, opts) {
    this.vscode = vscode;
    this.claudeDirs = opts.claudeDirs;
    this.patterns = opts.patterns;
    this.log = opts.log || (() => {});
    this.confirmMs = opts.confirmMs || CONFIRM_TIMEOUT_MS;
    this.liveMs = opts.liveMs || LIVE_TIMEOUT_MS;
    this.sending = new Set();
    this.server = null;
    this.socketPath = null;
  }

  /** The one live, allowed session process, or throws why there is none. */
  _entry(sessionId) {
    if (!SESSION_ID_RE.test(sessionId || "")) throw fail("EBADSESSION", "invalid session id", 400);
    const live = liveSessions(this.claudeDirs(), sessionId);
    if (!live.length) throw fail("ENOTRUNNING", "the session is not running on this machine");
    if (!live.every((e) => nameAllowed(e.name, this.patterns()))) {
      throw fail("EINPUTDISABLED", "this machine does not accept messages for the session", 403);
    }
    if (live.length > 1) throw fail("EAMBIGUOUS", "the session runs in more than one process");
    return live[0];
  }

  // ── This window ──────────────────────────────────────────────────────────

  async _terminal(pid) {
    const chain = ancestors(pid);
    for (const terminal of this.vscode.window.terminals) {
      const shell = await Promise.race([terminal.processId, sleep(this.liveMs)]);
      if (shell && chain.has(shell)) return terminal;
    }
    return null;
  }

  /** A window without a connected client never answers a UI round trip. */
  async _windowLive() {
    const answered = Promise.resolve(this.vscode.commands.getCommands(true)).then(
      () => true,
      () => false
    );
    return Promise.race([answered, sleep(this.liveMs).then(() => false)]);
  }

  /** Whether this window can type into the session's terminal. */
  async locateHere(sessionId) {
    const entry = this._entry(sessionId);
    const terminal = await this._terminal(entry.pid);
    return { found: !!terminal && (await this._windowLive()) };
  }

  /** Type and submit in this window; resolves after the transcript was checked. */
  async sendHere(sessionId, rawText) {
    const text = cleanText(rawText);
    if (this.sending.has(sessionId)) throw fail("EBUSY", "another message is being typed");
    this.sending.add(sessionId);
    try {
      const entry = this._entry(sessionId);
      this._requireFree(sessionId);
      const terminal = await this._terminal(entry.pid);
      if (!terminal || !(await this._windowLive())) {
        throw fail("ENOTERMINAL", "the session's terminal is not open in a VS Code window");
      }
      const dirs = this.claudeDirs();
      const file = transcriptPath(dirs, sessionId);
      const offset = file ? fileSize(file) : 0;

      this._requireFree(sessionId);
      terminal.sendText(STASH_KEY, false);
      await sleep(250);
      try {
        for (const keys of keystrokes(text)) {
          this._requireFree(sessionId);
          terminal.sendText(keys, false);
          await sleep(KEY_GAP_MS);
        }
        await sleep(300);
        this._requireFree(sessionId);
      } catch {
        throw fail(
          "EINTERRUPTED",
          "the session became busy while the message was being typed; the unsent text may still be in its terminal"
        );
      }
      terminal.sendText("\r", false);
      this.log(`message (${text.length} characters) typed into ${entry.name}`);
      return await this._confirm(sessionId, text, file, offset);
    } finally {
      this.sending.delete(sessionId);
    }
  }

  _requireFree(sessionId) {
    const { status } = this._entry(sessionId);
    if (status === "waiting") {
      throw fail("EWAITING", "the session is waiting for an answer in its terminal");
    }
    if (!FREE_STATUSES.has(status)) throw fail("EBUSY", "the session is working");
  }

  async _confirm(sessionId, text, knownFile, offset) {
    const wanted = squash(text);
    const deadline = Date.now() + this.confirmMs;
    while (Date.now() < deadline) {
      await sleep(250);
      const file = knownFile || transcriptPath(this.claudeDirs(), sessionId);
      if (!file) continue;
      const hit = promptsAfter(file, offset)
        .map(squash)
        .find((p) => p.includes(wanted));
      if (hit) return { delivered: true, exact: hit === wanted };
    }
    return { delivered: false, exact: false };
  }

  // ── All windows of this machine ──────────────────────────────────────────

  /** State shown by the dashboard; never throws. */
  async status(sessionId) {
    let entry;
    try {
      entry = this._entry(sessionId);
    } catch (err) {
      // Without a live entry the name, and so the permission, is unknown.
      return { allowed: err.code === "EAMBIGUOUS", ready: false, reason: err.code };
    }
    if (entry.status === "waiting") return { allowed: true, ready: false, reason: "EWAITING" };
    if (!FREE_STATUSES.has(entry.status)) return { allowed: true, ready: false, reason: "EBUSY" };
    const target = await this._findWindow(sessionId);
    return target
      ? { allowed: true, ready: true, reason: null }
      : { allowed: true, ready: false, reason: "ENOTERMINAL" };
  }

  /** Deliver a message through whichever window shows the session's terminal. */
  async send(sessionId, text) {
    cleanText(text);
    this._requireFree(sessionId);
    const target = await this._findWindow(sessionId);
    if (!target) {
      throw fail("ENOTERMINAL", "the session's terminal is not open in a VS Code window");
    }
    if (target === "here") return this.sendHere(sessionId, text);
    return askWindow(target, { op: "send", sessionId, text }, this.confirmMs + 40_000);
  }

  async _findWindow(sessionId) {
    if ((await this.locateHere(sessionId)).found) return "here";
    const answers = await Promise.all(
      otherWindows(this.socketPath).map((socket) =>
        askWindow(socket, { op: "locate", sessionId }, this.liveMs * 3 + 1000).then(
          (r) => (r && r.found ? socket : null),
          () => null
        )
      )
    );
    return answers.find(Boolean) || null;
  }

  /** Serve this window's terminals to the window that hosts the machine agent. */
  listen() {
    if (process.platform === "win32" || this.server) return;
    const dir = windowsDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    this.socketPath = path.join(dir, `${process.pid}.sock`);
    fs.rmSync(this.socketPath, { force: true });
    this.server = net.createServer((socket) => {
      let buffer = "";
      socket.setEncoding("utf8");
      socket.on("error", () => {});
      socket.on("data", async (chunk) => {
        buffer += chunk;
        if (buffer.length > 256 * 1024) return socket.destroy();
        const end = buffer.indexOf("\n");
        if (end < 0) return undefined;
        const line = buffer.slice(0, end);
        buffer = "";
        let reply;
        try {
          const msg = JSON.parse(line);
          if (msg.op === "locate") reply = await this.locateHere(msg.sessionId);
          else if (msg.op === "send") reply = await this.sendHere(msg.sessionId, msg.text);
          else throw fail("EBADOP", "unknown operation", 400);
          reply = { ok: true, result: reply };
        } catch (err) {
          reply = {
            ok: false,
            error: { code: err.code || "EFAILED", message: err.message, status: err.status || 500 },
          };
        }
        socket.end(`${JSON.stringify(reply)}\n`);
        return undefined;
      });
    });
    this.server.on("error", (err) => this.log(`window socket: ${err.message}`));
    this.server.listen(this.socketPath);
    this.server.unref();
  }

  dispose() {
    if (this.server) this.server.close();
    this.server = null;
    if (this.socketPath) fs.rmSync(this.socketPath, { force: true });
    this.socketPath = null;
  }
}

/** Sockets of the other windows; leftovers of dead processes are removed. */
function otherWindows(own) {
  const dir = windowsDir();
  let files = [];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const file of files) {
    const match = /^(\d+)\.sock$/.exec(file);
    const full = path.join(dir, file);
    if (!match || full === own) continue;
    try {
      process.kill(Number(match[1]), 0);
      out.push(full);
    } catch {
      fs.rmSync(full, { force: true });
    }
  }
  return out;
}

/** One request to another window's socket. */
function askWindow(socketPath, message, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let buffer = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(fail("ETIMEOUT", "the VS Code window did not answer", 504));
    }, timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify(message)}\n`));
    socket.on("data", (chunk) => (buffer += chunk));
    socket.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      try {
        const reply = JSON.parse(buffer);
        if (reply.ok) resolve(reply.result);
        else reject(fail(reply.error.code, reply.error.message, reply.error.status));
      } catch {
        reject(fail("EWINDOW", "the VS Code window closed the connection", 502));
      }
    });
  });
}

module.exports = {
  SessionInput,
  ancestors,
  cleanText,
  keystrokes,
  liveSessions,
  nameAllowed,
  promptsAfter,
  windowsDir,
};
