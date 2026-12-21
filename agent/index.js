/**
 * @file CCAM machine agent. Runs next to Claude Code on a monitored machine —
 * embedded in the VS Code extension or standalone (`agent/cli.js`) — and
 * keeps one outbound WebSocket to the dashboard's `<base>/agent-ws`
 * (Bearer DASHBOARD_AGENT_TOKEN). Over it the agent mirrors the machine's
 * Claude Code project files (agent/uploader.js), reports which `claude`
 * processes are alive, and answers dashboard requests (agent/handlers.js).
 * Reconnects with backoff; a machine-level lock keeps one agent per Claude
 * home even when several VS Code windows embed it.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const WebSocket = require("ws");
const { agentLockFile, getMachineIdentity } = require("../scripts/lib/machine-identity");
const { Uploader } = require("./uploader");
const { runningSessions } = require("./live-sessions");
const { createHandlers, createStreamHandlers } = require("./handlers");

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const PUMP_INTERVAL_MS = 1500;
const DISCOVER_EVERY_TICKS = 20;
const CENSUS_INTERVAL_MS = 15_000;
const ACK_TIMEOUT_MS = 60_000;
/** A history drain waits this long (growing per idle round) when nothing could be sent. */
const DRAIN_IDLE_BASE_MS = 1000;
const DRAIN_IDLE_MAX_MS = 5000;
/** Idle rounds (no byte accepted) before a drain gives up; the periodic pump keeps going. */
const DRAIN_MAX_IDLE_ROUNDS = 120;
const LOCK_STALE_MS = 30_000;
/**
 * The machine lock is refreshed on its own timer, connected or not: tying it
 * to the upload loop (which only runs while online) let it go stale during a
 * reconnect, so a second window's agent took the machine over and the two
 * kept replacing each other on the dashboard.
 */
const LOCK_HEARTBEAT_MS = 10_000;
/**
 * The dashboard pings every 30 s. A connection that stays silent longer than
 * this is treated as dead: a reverse proxy may keep the agent's side of the
 * socket open after the dashboard restarted, and without this check the agent
 * believed it was online forever and never reconnected.
 */
const SERVER_SILENCE_MS = 75_000;
const SILENCE_CHECK_MS = 15_000;
/**
 * An attempt that is not online by then is abandoned. Inside a VS Code window
 * whose browser tab was closed, an HTTPS request never even starts: VS Code
 * first asks the (gone) window for its proxy settings.
 */
const CONNECT_TIMEOUT_MS = 30_000;
/**
 * A lock holder offline this long is replaced. Longer than the connect timeout
 * plus the largest backoff, so a dashboard restart does not shuffle windows.
 */
const HOLDER_OFFLINE_MS = 90_000;
/** Pause after giving up; longer than the 10 s standby poll of other windows. */
const GIVE_UP_PAUSE_MS = 25_000;
/** After the dashboard replaced this connection with a newer one for the same machine. */
const REPLACED_RETRY_MS = 60_000;

function agentVersion() {
  try {
    return require("../package.json").version;
  } catch {
    return "0.0.0";
  }
}

/** Normalize the dashboard URL to the agent socket URL; HTTPS required off-host. */
function agentSocketUrl(serverUrl) {
  const url = new URL(String(serverUrl || "").trim());
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("dashboard URL must use http or https");
  }
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) {
    throw new Error("a remote dashboard URL must use HTTPS");
  }
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/agent-ws`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

/**
 * One agent per Claude home: a lock file holding the owner's pid and a
 * heartbeat. A lock whose heartbeat is older than LOCK_STALE_MS, or whose pid
 * is gone, is taken over.
 */
/** Negative, zero, or positive like a sort callback; numeric `x.y.z` parts only. */
function compareVersions(a, b) {
  const parts = (v) =>
    String(v)
      .split(/[.+-]/)
      .slice(0, 3)
      .map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

class MachineLock {
  constructor(claudeHome, { client = "cli", version = "0.0.0" } = {}) {
    // Per-host state dir (not inside a possibly synced Claude home).
    this.file = agentLockFile(claudeHome);
    this.held = false;
    this.client = client;
    this.version = version;
    this.offlineSince = Date.now();
  }

  _read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      return null;
    }
  }

  _alive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return err.code === "EPERM";
    }
  }

  /**
   * Whether the live holder of a fresh lock must make way: a newer build
   * replaces an older one (locks written before 1.9.0 carry no version), and
   * any build replaces a holder that has been offline for too long. A replaced
   * agent notices it on its next heartbeat and goes to standby.
   */
  _outranks(holder, now) {
    if (!holder.version) return true;
    if (holder.offlineSince && now - holder.offlineSince > HOLDER_OFFLINE_MS) return true;
    return holder.client === this.client && compareVersions(this.version, holder.version) > 0;
  }

  /** Record whether this agent is connected; others read it from the lock. */
  setOnline(online, now = Date.now()) {
    if (online) this.offlineSince = null;
    else if (!this.offlineSince) this.offlineSince = now;
  }

  tryAcquire() {
    const current = this._read();
    const now = Date.now();
    const mine = !!current && current.pid === process.pid;
    if (
      current &&
      !mine &&
      now - (current.at || 0) < LOCK_STALE_MS &&
      this._alive(current.pid) &&
      !this._outranks(current, now)
    ) {
      this.held = false;
      return false;
    }
    // A new holder gets the full time to connect.
    if (!mine && this.offlineSince) this.offlineSince = now;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(
        this.file,
        JSON.stringify({
          pid: process.pid,
          at: now,
          client: this.client,
          version: this.version,
          offlineSince: this.offlineSince,
        })
      );
      this.held = true;
    } catch {
      // Unwritable home: run without coordination rather than not at all.
      this.held = true;
    }
    return this.held;
  }

  release() {
    if (!this.held) return;
    const current = this._read();
    if (current && current.pid === process.pid) {
      try {
        fs.unlinkSync(this.file);
      } catch {
        /* ignore */
      }
    }
    this.held = false;
  }
}

class CcamAgent extends EventEmitter {
  /**
   * @param {object} opts
   * @param {string} opts.serverUrl Dashboard URL (https://…).
   * @param {string} opts.token DASHBOARD_AGENT_TOKEN.
   * @param {string} [opts.claudeHome]
   * @param {boolean} [opts.allowWrite] Allow Agent Config writes.
   * @param {boolean} [opts.allowRun] Allow running `claude` for the Run page.
   * @param {number} [opts.backfillDays] Auto-upload window for older files.
   * @param {string[]} [opts.projects] Only mirror these projects (cwd paths or
   *   encoded folder names); empty = all projects of this Claude home.
   * @param {number} [opts.maxFileMb] Skip transcripts larger than this (default 512).
   * @param {(line: string) => void} [opts.log]
   * @param {string} [opts.version]
   * @param {string} [opts.deviceName] Name shown on the dashboard (default
   *   `CCAM_DEVICE_NAME` or the hostname).
   * @param {boolean} [opts.exportClaudeHome] Set process CLAUDE_HOME to
   *   `claudeHome` (default true; tests that host the dashboard in the same
   *   process turn it off).
   */
  constructor(opts = {}) {
    super();
    this.serverUrl = opts.serverUrl;
    this.token = opts.token;
    this.identity = getMachineIdentity(opts.claudeHome, { deviceName: opts.deviceName });
    this.capabilities = { write: !!opts.allowWrite, run: !!opts.allowRun, census: true };
    this.log = typeof opts.log === "function" ? opts.log : () => {};
    this.version = opts.version || agentVersion();
    this.state = "stopped";
    this.lastError = null;
    this.ws = null;
    this.seq = 0;
    this.acks = new Map();
    this.streams = new Map();
    this.timers = [];
    this.backoffMs = 1000;
    this.connectTimeoutMs = opts.connectTimeoutMs || CONNECT_TIMEOUT_MS;
    this.stopped = true;
    /** What hosts the agent: `vscode` (extension) or `cli`; versions differ. */
    this.client = opts.client === "vscode" ? "vscode" : "cli";
    this.lock = new MachineLock(this.identity.claudeHome, {
      client: this.client,
      version: this.version,
    });
    // Agent Config operations read CLAUDE_HOME through claude-home.js.
    if (opts.claudeHome && opts.exportClaudeHome !== false) {
      process.env.CLAUDE_HOME = this.identity.claudeHome;
    }
    this.uploader = new Uploader({
      projectsDir: this.identity.projectsDir,
      sendFile: (msg) => this._sendFile(msg),
      backfillMs: (Number.isFinite(opts.backfillDays) ? opts.backfillDays : 2) * 86400_000,
      log: this.log,
      projects: opts.projects,
      maxFileMb: opts.maxFileMb,
    });
    this.handlers = createHandlers({
      projectsDir: this.identity.projectsDir,
      uploader: this.uploader,
      drain: () => this._drain(),
      capabilities: this.capabilities,
      sessionInput: opts.sessionInput || null,
    });
    this.streamHandlers = createStreamHandlers({ capabilities: this.capabilities });
    this._pumping = false;
    this._tick = 0;
  }

  status() {
    return {
      state: this.state,
      lastError: this.lastError,
      machineId: this.identity.id,
      hostname: this.identity.hostname,
      claudeHome: this.identity.claudeHome,
      capabilities: { ...this.capabilities },
      uploadedBytes: this.uploader.uploadedBytes,
      trackedFiles: this.uploader.files.size,
    };
  }

  _setState(state, error = null) {
    this.state = state;
    this.lock.setOnline(state === "online");
    if (error !== undefined) this.lastError = error;
    this.emit("status", this.status());
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    try {
      agentSocketUrl(this.serverUrl);
    } catch (err) {
      this._setState("error", err.message);
      return;
    }
    if (!this.token) {
      this._setState("error", "agent token is not set");
      return;
    }
    this._startLockHeartbeat();
    this._connectWhenLocked();
  }

  _startLockHeartbeat() {
    if (this.lockTimer) return;
    this.lockTimer = setInterval(() => {
      if (this.stopped || !this.lock.held) return;
      if (this.lock.tryAcquire()) return;
      // Another agent for this Claude home holds a fresh lock: step aside.
      this._setState("standby", "another CCAM agent is running for this Claude home");
      if (this.ws) {
        try {
          this.ws.close(1000, "standby");
        } catch {
          /* ignore */
        }
      }
    }, LOCK_HEARTBEAT_MS);
    this.lockTimer.unref?.();
  }

  _connectWhenLocked() {
    if (this.stopped) return;
    if (!this.lock.tryAcquire()) {
      this._setState("standby", "another CCAM agent is running for this Claude home");
      this._later(() => this._connectWhenLocked(), 10_000);
      return;
    }
    this._connect();
  }

  _later(fn, ms) {
    const t = setTimeout(fn, ms);
    t.unref?.();
    this.timers.push(t);
    return t;
  }

  _connect() {
    if (this.stopped) return;
    this._setState("connecting", null);
    let ws;
    try {
      ws = new WebSocket(agentSocketUrl(this.serverUrl), {
        headers: { Authorization: `Bearer ${this.token}` },
        handshakeTimeout: 15_000,
        maxPayload: 64 * 1024 * 1024,
      });
    } catch (err) {
      this._scheduleReconnect(err.message);
      return;
    }
    this.ws = ws;
    clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => this._abandonConnect(ws), this.connectTimeoutMs);
    this.connectTimer.unref?.();
    ws.on("unexpected-response", (_req, res) => {
      const code = res.statusCode;
      const reason =
        code === 401
          ? "the dashboard rejected the agent token"
          : code === 503
            ? "the dashboard has no DASHBOARD_AGENT_TOKEN configured"
            : `HTTP ${code}`;
      this._setState(code === 401 ? "unauthorized" : "error", reason);
      try {
        ws.terminate();
      } catch {
        /* ignore */
      }
    });
    ws.on("open", () => {
      this.backoffMs = 1000;
      this.uploader.resetOffsets();
      this._send({
        type: "hello",
        agent_version: this.version,
        client: this.client,
        machine: {
          id: this.identity.id,
          hostname: this.identity.hostname,
          platform: this.identity.platform,
          claude_home: this.identity.claudeHome,
          projects_dir: this.identity.projectsDir,
          home: os.homedir(),
          // Pinned by the dashboard on first contact; proves this is the
          // same machine on every later connection.
          ...(this.identity.secret ? { secret: this.identity.secret } : {}),
        },
        capabilities: this.capabilities,
      });
    });
    this.lastHeard = Date.now();
    ws.on("ping", () => {
      this.lastHeard = Date.now();
    });
    ws.on("pong", () => {
      this.lastHeard = Date.now();
    });
    ws.on("message", (raw) => {
      this.lastHeard = Date.now();
      this._onMessage(raw);
    });
    ws.on("close", (code, reasonBuf) => {
      if (this.ws !== ws) return; // abandoned attempt
      clearTimeout(this.connectTimer);
      const reason = reasonBuf ? reasonBuf.toString() : "";
      this.ws = null;
      for (const [, entry] of this.acks) entry.resolve(null);
      this.acks.clear();
      for (const [, handle] of this.streams) handle?.close?.();
      this.streams.clear();
      this._stopLoops();
      if (this.stopped) return;
      if (code === 4003 || code === 4006 || code === 4008) {
        const reason =
          code === 4003
            ? "this machine was revoked on the dashboard"
            : code === 4006
              ? "the dashboard knows this machine id with a different credential"
              : "the dashboard's machine registry is full";
        this._setState(code === 4003 ? "revoked" : "error", reason);
        this._later(() => this._connectWhenLocked(), 5 * 60_000);
        return;
      }
      if (this.state === "unauthorized") {
        this._later(() => this._connectWhenLocked(), 60_000);
        return;
      }
      if (code === 4005) {
        // A newer connection took this machine over (another agent with the
        // same identity). Back off instead of taking it straight back.
        this._setState("offline", "replaced by a newer agent connection");
        this._later(() => this._connectWhenLocked(), REPLACED_RETRY_MS);
        return;
      }
      if (this.state === "standby") {
        this._later(() => this._connectWhenLocked(), 10_000);
        return;
      }
      this._scheduleReconnect(
        this.state === "error" && this.lastError
          ? this.lastError
          : reason || `connection closed (${code})`
      );
    });
    ws.on("error", (err) => {
      this.lastError = err.message;
    });
  }

  /**
   * The attempt neither connected nor failed. Release the machine so that the
   * agent of a window that is still open can take over, then try again.
   */
  _abandonConnect(ws) {
    if (this.stopped || this.ws !== ws || this.state === "online") return;
    this.ws = null;
    ws.on("error", () => {});
    try {
      ws.terminate();
    } catch {
      /* never opened */
    }
    this._setState("offline", "the connection attempt timed out");
    this.lock.release();
    this._later(() => this._connectWhenLocked(), GIVE_UP_PAUSE_MS);
  }

  _scheduleReconnect(reason) {
    if (this.stopped) return;
    this._setState("offline", reason);
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 30_000);
    this._later(() => this._connectWhenLocked(), delay);
  }

  _send(msg) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  _sendFile(msg) {
    const seq = ++this.seq;
    return new Promise((resolve) => {
      if (!this._send({ ...msg, seq })) return resolve(null);
      const timer = setTimeout(() => {
        this.acks.delete(seq);
        resolve(null);
      }, ACK_TIMEOUT_MS);
      timer.unref?.();
      this.acks.set(seq, {
        resolve: (ack) => {
          clearTimeout(timer);
          resolve(ack);
        },
      });
    });
  }

  async _onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString("utf8"));
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;
    switch (msg.type) {
      case "hello.ack":
        clearTimeout(this.connectTimer);
        this._setState("online", null);
        this._startLoops();
        break;
      case "file.ack": {
        const entry = this.acks.get(msg.seq);
        if (entry) {
          this.acks.delete(msg.seq);
          entry.resolve(msg);
        }
        break;
      }
      case "rpc":
        await this._onRpc(msg);
        break;
      case "stream.open":
        this._onStreamOpen(msg);
        break;
      case "stream.input":
        this.streams.get(msg.id)?.input?.(msg.event, msg.data);
        break;
      case "stream.close": {
        const handle = this.streams.get(msg.id);
        this.streams.delete(msg.id);
        handle?.close?.();
        break;
      }
      default:
        break;
    }
  }

  async _onRpc(msg) {
    const handler = Object.prototype.hasOwnProperty.call(this.handlers, msg.method)
      ? this.handlers[msg.method]
      : null;
    if (!handler) {
      this._send({
        type: "rpc.result",
        id: msg.id,
        ok: false,
        error: { code: "EBADMETHOD", message: `unknown method ${msg.method}`, status: 400 },
      });
      return;
    }
    try {
      const result = await handler(msg.params || {});
      this._send({ type: "rpc.result", id: msg.id, ok: true, result });
    } catch (err) {
      this._send({
        type: "rpc.result",
        id: msg.id,
        ok: false,
        error: { code: err.code || "EAGENT", message: err.message, status: err.status || 400 },
      });
    }
  }

  _onStreamOpen(msg) {
    const factory = Object.prototype.hasOwnProperty.call(this.streamHandlers, msg.method)
      ? this.streamHandlers[msg.method]
      : null;
    const emit = (event, data) => {
      this._send({ type: "stream", id: msg.id, event, data });
      if (event === "end") this.streams.delete(msg.id);
    };
    if (!factory) {
      emit("error", { message: `unknown stream ${msg.method}` });
      emit("end", null);
      return;
    }
    const handle = factory(msg.params || {}, emit);
    if (handle) this.streams.set(msg.id, handle);
  }

  /**
   * Upload everything pending (history sync). Every round yields to the event
   * loop — the agent may share a thread with other code (the VS Code extension
   * host) — and a round that could send nothing (socket gone, dashboard
   * refusing for now) backs off instead of spinning; a dead socket ends the
   * drain at once.
   */
  async _drain() {
    let idle = 0;
    for (let i = 0; i < 100_000; i++) {
      if (!this._isOpen()) throw Object.assign(new Error("disconnected"), { code: "ENOAGENT" });
      const { sent, remaining, stalled } = await this._pumpOnce(16 * 1024 * 1024);
      if (remaining === 0) return;
      if (stalled && !this._isOpen()) {
        throw Object.assign(new Error("disconnected"), { code: "ENOAGENT" });
      }
      if (sent > 0) {
        idle = 0;
        await new Promise((resolve) => setImmediate(resolve));
        continue;
      }
      idle++;
      if (idle > DRAIN_MAX_IDLE_ROUNDS) {
        throw Object.assign(new Error("upload made no progress"), { code: "ESTALLED" });
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(DRAIN_IDLE_BASE_MS * idle, DRAIN_IDLE_MAX_MS))
      );
    }
  }

  _isOpen() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  async _pumpOnce(budget) {
    while (this._pumping) await new Promise((r) => setTimeout(r, 50));
    this._pumping = true;
    try {
      return await this.uploader.pump(budget);
    } finally {
      this._pumping = false;
    }
  }

  _startLoops() {
    this._stopLoops();
    this.uploader.discover();
    const pump = setInterval(async () => {
      if (!this.ws) return;
      this._tick++;
      if (this._tick % DISCOVER_EVERY_TICKS === 1) this.uploader.discover();
      try {
        this.lock.tryAcquire();
        await this._pumpOnce();
      } catch (err) {
        this.lastError = err.message;
      }
    }, PUMP_INTERVAL_MS);
    pump.unref?.();
    const census = setInterval(() => this._census(), CENSUS_INTERVAL_MS);
    census.unref?.();
    const silence = setInterval(() => this._checkServerSilence(), SILENCE_CHECK_MS);
    silence.unref?.();
    this.loops = [pump, census, silence];
    this._census();
  }

  /** Drop a connection the dashboard has been silent on for too long (see SERVER_SILENCE_MS). */
  _checkServerSilence(now = Date.now()) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (now - (this.lastHeard || 0) <= SERVER_SILENCE_MS) return false;
    this.lastError = "no message or ping from the dashboard; reconnecting";
    try {
      ws.terminate();
    } catch {
      /* close follows */
    }
    return true;
  }

  _stopLoops() {
    for (const t of this.loops || []) clearInterval(t);
    this.loops = [];
  }

  async _census() {
    // Claude Code's own list of running sessions; exact where a process's
    // working directory is only a hint (a session can move to a subfolder).
    let sessions = [];
    try {
      sessions = runningSessions([this.identity.claudeHome]);
    } catch {
      /* the working-directory census below still works */
    }
    try {
      const liveness = require("../server/lib/session-liveness");
      const probe = await liveness.probeLiveCwdsAsync("claude", { agentLocal: true });
      this._send({
        type: "census",
        available: !!probe.available,
        cwds: [...probe.cwds],
        count: probe.cwds.size,
        sessions,
      });
    } catch (err) {
      this._send({ type: "census", available: false, cwds: [], count: 0, sessions });
      this.lastError = err.message;
    }
  }

  stop() {
    this.stopped = true;
    if (this.lockTimer) clearInterval(this.lockTimer);
    this.lockTimer = null;
    clearTimeout(this.connectTimer);
    this._stopLoops();
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    for (const [, handle] of this.streams) handle?.close?.();
    this.streams.clear();
    if (this.ws) {
      try {
        this.ws.close(1000, "agent stopped");
      } catch {
        /* ignore */
      }
    }
    this.ws = null;
    this.lock.release();
    this._setState("stopped", null);
  }
}

/** Convenience: construct and start an agent. */
function startAgent(opts) {
  const agent = new CcamAgent(opts);
  agent.start();
  return agent;
}

module.exports = { CcamAgent, MachineLock, agentSocketUrl, startAgent };
