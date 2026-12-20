/**
 * @file Mirror uploader of the CCAM machine agent. Watches the machine's
 * Claude Code `projects/` tree (main transcripts, subagent transcripts and
 * `.meta.json`, workflow journals and scripts) and uploads new bytes to the
 * dashboard: append-only `.jsonl` files as offset-checked chunks of complete
 * lines, small `.json` / `.js` files as whole-file replacements. Recently
 * modified files are tracked automatically; older sessions are uploaded on
 * request (`forceSession` / `forceAll`). The dashboard's acknowledgements
 * drive resumption, so a restarted agent or server continues where the
 * mirror ends instead of re-sending everything.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");

const CHUNK_BYTES = 512 * 1024;
const MAX_PUT_BYTES = 8 * 1024 * 1024;
const MAX_TICK_BYTES = 4 * 1024 * 1024;
const PARTIAL_LINE_GRACE_MS = 3000;
const SEGMENT_RE = /^[A-Za-z0-9._-]{1,200}$/;
const MAX_DEPTH = 8;

function isAppendFile(name) {
  return name.endsWith(".jsonl");
}

function isPutFile(name) {
  return name.endsWith(".json") || name.endsWith(".js");
}

class Uploader {
  /**
   * @param {object} opts
   * @param {string} opts.projectsDir Claude Code `projects/` directory.
   * @param {(msg: object) => Promise<object>} opts.sendFile Sends a file
   *   message and resolves with the dashboard's `file.ack`.
   * @param {number} [opts.backfillMs] Files modified within this window
   *   before start are uploaded automatically.
   * @param {(line: string) => void} [opts.log]
   * @param {string[]} [opts.projects] Only mirror these projects: working
   *   directories (`/home/me/app`) or Claude's encoded folder names
   *   (`-home-me-app`). Empty = every project.
   * @param {number} [opts.maxFileMb] Skip transcripts larger than this.
   */
  constructor({
    projectsDir,
    sendFile,
    backfillMs = 2 * 24 * 3600 * 1000,
    log = () => {},
    projects = [],
    maxFileMb = 512,
  }) {
    this.projectsDir = projectsDir;
    this.projects = new Set(
      (Array.isArray(projects) ? projects : [])
        .filter((p) => typeof p === "string" && p.trim())
        .map((p) => p.trim().replace(/[^a-zA-Z0-9]/g, "-"))
    );
    this.maxFileBytes = (Number.isFinite(maxFileMb) && maxFileMb > 0 ? maxFileMb : 512) * 1048576;
    this.skippedLarge = new Set();
    this.sendFile = sendFile;
    this.log = log;
    this.since = Date.now() - backfillMs;
    this.files = new Map();
    this.forcedSessions = new Set();
    this.forceAllSince = null;
    this.uploadedBytes = 0;
    this.uploadedFiles = 0;
    this.lastError = null;
  }

  /** Forget server-confirmed offsets (new connection): acks re-establish them. */
  resetOffsets() {
    for (const f of this.files.values()) {
      f.offset = 0;
      f.sentMtime = 0;
      f.sentSize = -1;
      f.truncate = false;
      f.disabled = false;
    }
  }

  /**
   * Upload a session's files now, from the start: the dashboard asked for it
   * (e.g. it freed its copy and someone opened the session), so files already
   * tracked are re-sent with `truncate` instead of resuming at the old offset.
   */
  forceSession(sessionId) {
    if (typeof sessionId !== "string" || !SEGMENT_RE.test(sessionId)) return;
    this.forcedSessions.add(sessionId);
    this.resendSessions = this.resendSessions || new Set();
    this.resendSessions.add(sessionId);
    for (const f of this.files.values()) {
      if (f.sessionId !== sessionId) continue;
      f.offset = 0;
      f.truncate = f.kind === "append";
      f.sentMtime = 0;
      f.sentSize = -1;
      f.disabled = false;
    }
  }

  forceAll(days) {
    this.forceAllSince = Number.isFinite(days) && days > 0 ? Date.now() - days * 86400_000 : 0;
  }

  _wanted(sessionId, mtimeMs) {
    if (mtimeMs >= this.since) return true;
    if (sessionId && this.forcedSessions.has(sessionId)) return true;
    return this.forceAllSince !== null && mtimeMs >= this.forceAllSince;
  }

  /** True when the project folder is allowed by the `projects` filter. */
  includesProject(projectName) {
    return this.projects.size === 0 || this.projects.has(projectName);
  }

  _track(rel, abs, mtimeMs, sessionId, size = 0) {
    if (this.files.has(rel)) return;
    if (!this._wanted(sessionId, mtimeMs)) return;
    if (size > this.maxFileBytes) {
      if (!this.skippedLarge.has(rel)) {
        this.skippedLarge.add(rel);
        this.log(`skipping ${rel}: ${Math.round(size / 1048576)} MB exceeds the size limit`);
      }
      return;
    }
    const base = path.basename(abs);
    const resend = !!(this.resendSessions && this.resendSessions.has(sessionId));
    this.files.set(rel, {
      rel,
      abs,
      sessionId,
      kind: isAppendFile(base) ? "append" : "put",
      offset: 0,
      truncate: resend && isAppendFile(base),
      sentMtime: 0,
      sentSize: -1,
      disabled: false,
    });
  }

  _walkSessionDir(dir, relBase, sessionId, depth) {
    if (depth > MAX_DEPTH) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (!SEGMENT_RE.test(ent.name)) continue;
      const abs = path.join(dir, ent.name);
      const rel = `${relBase}/${ent.name}`;
      if (ent.isDirectory()) {
        this._walkSessionDir(abs, rel, sessionId, depth + 1);
      } else if (ent.isFile() && (isAppendFile(ent.name) || isPutFile(ent.name))) {
        let st;
        try {
          st = fs.statSync(abs);
        } catch {
          continue;
        }
        this._track(rel, abs, st.mtimeMs, sessionId, st.size);
      }
    }
  }

  /** Walk the projects tree and start tracking files that should be mirrored. */
  discover() {
    let projects = [];
    try {
      projects = fs.readdirSync(this.projectsDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const project of projects) {
      if (!project.isDirectory() || !SEGMENT_RE.test(project.name)) continue;
      if (!this.includesProject(project.name)) continue;
      const projectDir = path.join(this.projectsDir, project.name);
      let entries = [];
      try {
        entries = fs.readdirSync(projectDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (!SEGMENT_RE.test(ent.name)) continue;
        const abs = path.join(projectDir, ent.name);
        if (ent.isFile() && isAppendFile(ent.name)) {
          let st;
          try {
            st = fs.statSync(abs);
          } catch {
            continue;
          }
          this._track(
            `${project.name}/${ent.name}`,
            abs,
            st.mtimeMs,
            ent.name.slice(0, -6),
            st.size
          );
        } else if (ent.isDirectory()) {
          // A session folder is only worth walking when it is wanted at all.
          let st;
          try {
            st = fs.statSync(abs);
          } catch {
            continue;
          }
          const wanted =
            this.forcedSessions.has(ent.name) ||
            this.forceAllSince !== null ||
            st.mtimeMs >= this.since ||
            this.files.has(`${project.name}/${ent.name}.jsonl`);
          if (wanted) this._walkSessionDir(abs, `${project.name}/${ent.name}`, ent.name, 2);
        }
      }
    }
  }

  /** Files that still have bytes (or a new version) to upload. */
  pendingFiles() {
    const out = [];
    for (const f of this.files.values()) {
      if (f.disabled) continue;
      let st;
      try {
        st = fs.statSync(f.abs);
      } catch {
        continue;
      }
      if (
        f.kind === "append"
          ? st.size !== f.offset || f.truncate
          : st.mtimeMs !== f.sentMtime || st.size !== f.sentSize
      ) {
        out.push(f);
      }
    }
    return out;
  }

  async _uploadAppend(f, budget) {
    let st;
    try {
      st = fs.statSync(f.abs);
    } catch {
      return 0;
    }
    if (st.size > this.maxFileBytes) {
      f.disabled = true;
      this.log(`stopped mirroring ${f.rel}: it grew past the size limit`);
      return 0;
    }
    if (st.size < f.offset) {
      f.offset = 0;
      f.truncate = true;
    }
    let sent = 0;
    while ((st.size > f.offset || f.truncate) && sent < budget) {
      const length = Math.min(CHUNK_BYTES, st.size - f.offset);
      const buf = Buffer.alloc(length);
      const fd = fs.openSync(f.abs, "r");
      try {
        fs.readSync(fd, buf, 0, length, f.offset);
      } finally {
        fs.closeSync(fd);
      }
      let chunk = buf;
      const reachesEnd = f.offset + length >= st.size;
      const fresh = Date.now() - st.mtimeMs < PARTIAL_LINE_GRACE_MS;
      if (!reachesEnd || fresh) {
        // Only complete lines while the writer may still be mid-line.
        const nl = buf.lastIndexOf(10);
        if (nl < 0) {
          if (!reachesEnd && length === CHUNK_BYTES)
            chunk = buf; // giant line: send as-is
          else break;
        } else chunk = buf.subarray(0, nl + 1);
      }
      if (!chunk.length && !f.truncate) break;
      const ack = await this.sendFile({
        type: "file.append",
        rel: f.rel,
        offset: f.offset,
        truncate: f.truncate,
        data: chunk.toString("base64"),
      });
      if (ack && ack.ok) {
        f.offset = ack.size;
        f.truncate = false;
        sent += chunk.length;
        this.uploadedBytes += chunk.length;
      } else if (ack && ack.code === "OFFSET_MISMATCH") {
        if (ack.size <= st.size) f.offset = ack.size;
        else {
          f.offset = 0;
          f.truncate = true;
        }
      } else {
        // A missing ack (disconnect) is retried after the next connection;
        // only permanent refusals stop mirroring the file.
        if (!ack) this.stalled = true;
        f.disabled = !!ack && ["TOO_LARGE", "BAD_PATH", "QUOTA"].includes(ack.code);
        this.lastError = `${f.rel}: ${ack ? ack.code : "no ack"}`;
        break;
      }
      try {
        st = fs.statSync(f.abs);
      } catch {
        break;
      }
    }
    if (sent > 0) this.uploadedFiles++;
    return sent;
  }

  async _uploadPut(f) {
    let st;
    let buf;
    try {
      st = fs.statSync(f.abs);
      if (st.size > MAX_PUT_BYTES) {
        f.disabled = true;
        return 0;
      }
      buf = fs.readFileSync(f.abs);
    } catch {
      return 0;
    }
    const ack = await this.sendFile({ type: "file.put", rel: f.rel, data: buf.toString("base64") });
    if (ack && ack.ok) {
      f.sentMtime = st.mtimeMs;
      f.sentSize = st.size;
      this.uploadedBytes += buf.length;
      this.uploadedFiles++;
      return buf.length;
    }
    if (!ack) this.stalled = true;
    f.disabled = !!ack && ["TOO_LARGE", "BAD_PATH", "QUOTA"].includes(ack.code);
    this.lastError = `${f.rel}: ${ack ? ack.code : "no ack"}`;
    return 0;
  }

  /**
   * Upload pending work, main transcripts first, up to a byte budget per call
   * so one huge history never starves live sessions. Returns bytes sent,
   * whether work remains, and `stalled` when a send got no ack at all (the
   * connection is gone): the pass stops there instead of trying every other
   * file against a dead socket.
   */
  async pump(budget = MAX_TICK_BYTES) {
    const pending = this.pendingFiles().sort((a, b) => {
      const rank = (f) => (f.kind === "append" && f.rel.split("/").length === 2 ? 0 : 1);
      return rank(a) - rank(b);
    });
    let sent = 0;
    this.stalled = false;
    for (const f of pending) {
      if (sent >= budget || this.stalled) break;
      sent +=
        f.kind === "append" ? await this._uploadAppend(f, budget - sent) : await this._uploadPut(f);
    }
    return { sent, remaining: this.pendingFiles().length, stalled: this.stalled };
  }

  /** Number of tracked files belonging to a session. */
  sessionFileCount(sessionId) {
    let n = 0;
    for (const f of this.files.values()) if (f.sessionId === sessionId) n++;
    return n;
  }
}

module.exports = { Uploader, CHUNK_BYTES };
