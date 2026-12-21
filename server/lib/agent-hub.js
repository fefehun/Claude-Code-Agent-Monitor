/**
 * @file CCAM agent hub: the dashboard side of the machine agents (agent/) that
 * run next to Claude Code on every monitored machine. An agent opens an
 * outbound WebSocket to `<base>/agent-ws` (Bearer DASHBOARD_AGENT_TOKEN), so
 * no machine needs an inbound port. Over that socket the agent mirrors its
 * Claude Code project files (offset-checked appends, see machine-mirror.js),
 * reports which `claude` processes are alive (census), and answers requests
 * the dashboard makes on the machine's behalf (session backfill, images,
 * Agent Config, Run). This module keeps the machine registry (`machines`
 * table), the live connections, request/response correlation and streams,
 * and schedules transcript re-extraction after mirror updates.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const crypto = require("node:crypto");
const { WebSocketServer } = require("ws");
const { db } = require("../db");
const { broadcast, registerUpgradeRoute } = require("../websocket");
const { getAgentToken, isHostAllowed, tokensMatch } = require("./security");
const mirror = require("./machine-mirror");

const HELLO_TIMEOUT_MS = 10_000;
const CENSUS_FRESH_MS = 60_000;
const RESYNC_DEBOUNCE_MS = 750;
// Largest agent frame: an 8 MiB whole-file put or a 10 MiB image, base64
// encoded (×4/3) inside JSON, plus headroom.
const MAX_PAYLOAD = 16 * 1024 * 1024;
const SYNC_REQUEST_TTL_MS = 60_000;

function maxMachines() {
  const n = Number(process.env.DASHBOARD_AGENT_MAX_MACHINES);
  return Number.isFinite(n) && n > 0 ? n : 200;
}

/** machineId → { ws, hello, connectedAt, census } */
const connections = new Map();
/** rpc id → { resolve, reject, timer, machineId } */
const pending = new Map();
/** stream id → { machineId, onEvent } */
const streams = new Map();
const resyncTimers = new Map();
const sessionSyncRequested = new Map();
let bridge = {
  resync: () => {},
  census: () => {},
};
let wss = null;

const stmts = {
  get: db.prepare("SELECT * FROM machines WHERE id = ?"),
  list: db.prepare("SELECT * FROM machines ORDER BY COALESCE(label, hostname, id)"),
  insert: db.prepare(
    `INSERT INTO machines (id, hostname, platform, claude_home, projects_dir)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO NOTHING`
  ),
  hello: db.prepare(
    `UPDATE machines SET hostname = ?, platform = ?, claude_home = ?, projects_dir = ?,
       agent_version = ?, capabilities = ?, last_seen_at = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ),
  hook: db.prepare(
    `UPDATE machines SET hostname = COALESCE(?, hostname), platform = COALESCE(?, platform),
       projects_dir = COALESCE(?, projects_dir), last_hook_at = ?
     WHERE id = ?`
  ),
  seen: db.prepare("UPDATE machines SET last_seen_at = ? WHERE id = ?"),
  count: db.prepare("SELECT COUNT(*) AS c FROM machines"),
  pin: db.prepare(
    "UPDATE machines SET secret_hash = ? WHERE id = ? AND (secret_hash IS NULL OR secret_hash = '')"
  ),
  update: db.prepare(
    `UPDATE machines SET label = ?, allow_write = ?, allow_run = ?, revoked = ?,
       editor_url_template = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  ),
  remove: db.prepare("DELETE FROM machines WHERE id = ?"),
  detachSessions: db.prepare("UPDATE sessions SET machine_id = NULL WHERE machine_id = ?"),
};

function parseJson(text, fallback) {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

/** Public shape of a machine row plus its live connection state. */
function publicMachine(row) {
  if (!row) return null;
  const conn = connections.get(row.id);
  const census = conn?.census || null;
  return {
    id: row.id,
    hostname: row.hostname,
    label: row.label,
    platform: row.platform,
    claude_home: row.claude_home,
    projects_dir: row.projects_dir,
    agent_version: row.agent_version,
    capabilities: parseJson(row.capabilities, {}),
    allow_write: !!row.allow_write,
    allow_run: !!row.allow_run,
    revoked: !!row.revoked,
    editor_url_template: row.editor_url_template || null,
    last_hook_at: row.last_hook_at,
    last_seen_at: row.last_seen_at,
    created_at: row.created_at,
    online: !!conn,
    connected_at: conn ? new Date(conn.connectedAt).toISOString() : null,
    census_at: census ? new Date(census.at).toISOString() : null,
    live_processes: census && census.available ? census.count : null,
  };
}

function secretHash(secret) {
  return crypto.createHash("sha256").update(String(secret)).digest("hex");
}

/**
 * Trust-on-first-use machine credential. The first hook or agent hello that
 * presents a machine secret pins its hash; afterwards every caller claiming
 * that machine id must present the same secret. Returns false when the claim
 * must be refused.
 */
function verifyMachineSecret(row, secret) {
  if (!row) return false;
  const valid = typeof secret === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(secret);
  if (row.secret_hash) return valid && tokensMatch(secretHash(secret), row.secret_hash);
  if (valid) stmts.pin.run(secretHash(secret), row.id);
  return true;
}

/** Create a machine row unless the registry is full. Returns the row or null. */
function ensureMachineRow(id, fields) {
  const existing = stmts.get.get(id);
  if (existing) return existing;
  if (stmts.count.get().c >= maxMachines()) return null;
  stmts.insert.run(id, fields.hostname, fields.platform, fields.claude_home, fields.projects_dir);
  return stmts.get.get(id);
}

function getMachine(id) {
  return mirror.isValidMachineId(id) ? stmts.get.get(id) : undefined;
}

function listMachines() {
  return stmts.list.all().map(publicMachine);
}

function announce(id) {
  try {
    broadcast("machine_updated", publicMachine(stmts.get.get(id)));
  } catch {
    /* websocket not initialised (tests) */
  }
}

/**
 * Validate the `machine` object a remote hook carries and record that the
 * machine is sending hooks. Returns `null` when the hook names no (valid)
 * machine, `{ error }` when the claim must be refused (`revoked`,
 * `credential` mismatch, registry `full`), else `{ row }`.
 */
function recordHookMachine(machine) {
  if (!machine || typeof machine !== "object" || !mirror.isValidMachineId(machine.id)) return null;
  const str = (v, max = 512) => (typeof v === "string" && v ? v.slice(0, max) : null);
  const existed = !!stmts.get.get(machine.id);
  const created = ensureMachineRow(machine.id, {
    hostname: str(machine.hostname, 255),
    platform: str(machine.platform, 32),
    claude_home: null,
    projects_dir: str(machine.projects_dir),
  });
  if (!created) return { error: "full" };
  if (created.revoked) return { error: "revoked" };
  if (!verifyMachineSecret(created, machine.secret)) return { error: "credential" };
  stmts.hook.run(
    str(machine.hostname, 255),
    str(machine.platform, 32),
    str(machine.projects_dir),
    new Date().toISOString(),
    machine.id
  );
  const row = stmts.get.get(machine.id);
  if (!existed) announce(machine.id);
  return { row };
}

/** Update the operator-controlled fields of a machine. */
function updateMachine(id, patch) {
  const row = getMachine(id);
  if (!row) return null;
  const pick = (key, current) => (key in patch ? patch[key] : current);
  const label = pick("label", row.label);
  const template = pick("editor_url_template", row.editor_url_template);
  stmts.update.run(
    typeof label === "string" && label.trim() ? label.trim().slice(0, 120) : null,
    pick("allow_write", !!row.allow_write) ? 1 : 0,
    pick("allow_run", !!row.allow_run) ? 1 : 0,
    pick("revoked", !!row.revoked) ? 1 : 0,
    typeof template === "string" && template.trim() ? template.trim().slice(0, 1000) : null,
    id
  );
  const updated = stmts.get.get(id);
  if (updated.revoked) disconnect(id, 4003, "machine revoked");
  announce(id);
  return publicMachine(updated);
}

/** Forget a machine: closes its agent and detaches (but keeps) its sessions. */
function removeMachine(id) {
  const row = getMachine(id);
  if (!row) return false;
  // A revoked machine is kept as a tombstone so it cannot simply reconnect.
  if (row.revoked) return "revoked";
  disconnect(id, 4004, "machine removed");
  stmts.detachSessions.run(id);
  stmts.remove.run(id);
  try {
    broadcast("machine_removed", { id });
  } catch {
    /* ignore */
  }
  return true;
}

/** Fail every request and stream that was sent over `ws` (a closed or replaced socket). */
function failInflight(ws, reason) {
  for (const [id, entry] of pending) {
    if (entry.ws !== ws) continue;
    pending.delete(id);
    clearTimeout(entry.timer);
    entry.reject(makeError("ENOAGENT", reason));
  }
  for (const [id, entry] of streams) {
    if (entry.ws !== ws) continue;
    streams.delete(id);
    try {
      entry.onEvent("error", { message: reason });
    } catch {
      /* ignore */
    }
  }
}

function disconnect(id, code, reason) {
  const conn = connections.get(id);
  if (!conn) return;
  try {
    conn.ws.close(code, reason);
  } catch {
    /* already closed */
  }
}

function send(ws, message) {
  if (ws.readyState !== 1) return false;
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

/** True when the machine's agent is connected right now. */
/** Agents report every minute; an older report proves nothing. */
const RUNNING_SESSION_MAX_AGE_MS = 5 * 60_000;

function isOnline(id) {
  return connections.has(id);
}

/** Whether the session's connected machine recently reported it as running. */
function isSessionRunning(machineId, sessionId) {
  const census = connections.get(machineId)?.census;
  return !!census?.sessions?.has(sessionId) && Date.now() - census.at < RUNNING_SESSION_MAX_AGE_MS;
}

/** Home directory the connected agent reported (Run page default cwd). */
function agentHome(id) {
  return connections.get(id)?.hello?.home || null;
}

/** Capabilities the agent itself declared (its local opt-in). */
function agentCapabilities(id) {
  return connections.get(id)?.hello?.capabilities || {};
}

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Send a request to a machine's agent and await its answer.
 * Rejects with ENOAGENT (offline), ETIMEOUT, or the agent's error code.
 */
function rpc(machineId, method, params = {}, { timeoutMs = 15_000 } = {}) {
  const conn = connections.get(machineId);
  if (!conn) return Promise.reject(makeError("ENOAGENT", "machine agent is not connected"));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(makeError("ETIMEOUT", `machine agent did not answer ${method}`));
    }, timeoutMs);
    timer.unref?.();
    pending.set(id, { resolve, reject, timer, machineId, ws: conn.ws });
    if (!send(conn.ws, { type: "rpc", id, method, params })) {
      clearTimeout(timer);
      pending.delete(id);
      reject(makeError("ENOAGENT", "machine agent is not connected"));
    }
  });
}

/**
 * Open a long-lived stream (used by remote Run). `onEvent(event, data)` gets
 * every `stream` message; the returned handle sends follow-up messages and
 * closes the stream. A disconnect delivers an `error` event.
 */
function openStream(machineId, method, params, onEvent) {
  const conn = connections.get(machineId);
  if (!conn) throw makeError("ENOAGENT", "machine agent is not connected");
  const id = crypto.randomUUID();
  streams.set(id, { machineId, onEvent, ws: conn.ws });
  send(conn.ws, { type: "stream.open", id, method, params });
  return {
    id,
    send(event, data) {
      return streams.has(id) ? send(conn.ws, { type: "stream.input", id, event, data }) : false;
    },
    close() {
      if (streams.has(id)) send(conn.ws, { type: "stream.close", id });
      streams.delete(id);
    },
  };
}

/** Ask an agent to upload one session's files now (throttled per session). */
function requestSessionSync(machineId, sessionId) {
  if (!isOnline(machineId) || typeof sessionId !== "string") return;
  const key = `${machineId}:${sessionId}`;
  const now = Date.now();
  const last = sessionSyncRequested.get(key) || 0;
  if (now - last < SYNC_REQUEST_TTL_MS) return;
  for (const [k, at] of sessionSyncRequested) {
    if (now - at >= SYNC_REQUEST_TTL_MS) sessionSyncRequested.delete(k);
  }
  sessionSyncRequested.set(key, now);
  rpc(machineId, "sync.session", { session_id: sessionId }, { timeoutMs: 60_000 }).catch(() => {});
}

/** Latest process census from a machine, if fresh. */
function getCensus(machineId) {
  const census = connections.get(machineId)?.census;
  if (!census || Date.now() - census.at > CENSUS_FRESH_MS) return null;
  return census;
}

function scheduleResync(machineId, sessionId) {
  const key = `${machineId}:${sessionId}`;
  if (resyncTimers.has(key)) return;
  const timer = setTimeout(() => {
    resyncTimers.delete(key);
    try {
      bridge.resync(machineId, sessionId);
    } catch (err) {
      console.warn(`[agent-hub] resync ${sessionId} failed: ${err.message}`);
    }
  }, RESYNC_DEBOUNCE_MS);
  timer.unref?.();
  resyncTimers.set(key, timer);
}

function handleFileMessage(machineId, conn, msg) {
  let buf;
  try {
    buf = Buffer.from(typeof msg.data === "string" ? msg.data : "", "base64");
  } catch {
    buf = null;
  }
  let result;
  try {
    result =
      msg.type === "file.put"
        ? mirror.putFile(machineId, msg.rel, buf)
        : mirror.appendChunk(machineId, msg.rel, msg.offset, buf, { truncate: !!msg.truncate });
  } catch (err) {
    result = { ok: false, code: "WRITE_FAILED", size: 0, message: err.message };
  }
  send(conn.ws, {
    type: "file.ack",
    rel: msg.rel,
    seq: msg.seq,
    ok: result.ok,
    code: result.code || null,
    size: result.size ?? 0,
  });
  if (!result.ok) return;
  const info = mirror.classifyRel(mirror.normalizeRelPath(msg.rel));
  if (info.sessionId) scheduleResync(machineId, info.sessionId);
}

function handleMessage(machineId, conn, raw) {
  let msg;
  try {
    msg = JSON.parse(raw.toString("utf8"));
  } catch {
    return;
  }
  if (!msg || typeof msg.type !== "string") return;
  switch (msg.type) {
    case "file.append":
    case "file.put":
      handleFileMessage(machineId, conn, msg);
      break;
    case "census": {
      const cwds = Array.isArray(msg.cwds) ? msg.cwds.filter((c) => typeof c === "string") : [];
      conn.census = {
        at: Date.now(),
        available: msg.available === true,
        cwds: new Set(cwds),
        count: Number.isFinite(msg.count) ? msg.count : cwds.length,
        // Running session ids with their registry status (extension 1.10.0+).
        sessions: new Map(
          (Array.isArray(msg.sessions) ? msg.sessions : [])
            .filter((s) => s && typeof s.id === "string" && s.id)
            .slice(0, 1000)
            .map((s) => [s.id, typeof s.status === "string" ? s.status : null])
        ),
      };
      try {
        bridge.census(machineId, conn.census);
      } catch (err) {
        console.warn(`[agent-hub] census handling failed: ${err.message}`);
      }
      break;
    }
    case "rpc.result": {
      const entry = pending.get(msg.id);
      if (!entry || entry.machineId !== machineId || entry.ws !== conn.ws) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.result);
      else {
        const err = makeError(
          (msg.error && msg.error.code) || "EAGENT",
          (msg.error && msg.error.message) || "agent request failed"
        );
        if (msg.error && msg.error.status) err.status = msg.error.status;
        entry.reject(err);
      }
      break;
    }
    case "stream": {
      const entry = streams.get(msg.id);
      if (!entry || entry.machineId !== machineId || entry.ws !== conn.ws) return;
      if (msg.event === "end") streams.delete(msg.id);
      try {
        entry.onEvent(msg.event, msg.data);
      } catch {
        /* consumer error must not break the socket */
      }
      break;
    }
    case "ping":
      send(conn.ws, { type: "pong", at: Date.now() });
      break;
    default:
      break;
  }
}

function validHello(msg) {
  if (!msg || msg.type !== "hello" || !msg.machine) return null;
  const m = msg.machine;
  if (!mirror.isValidMachineId(m.id)) return null;
  const str = (v, max = 512) => (typeof v === "string" && v ? v.slice(0, max) : null);
  const caps = msg.capabilities && typeof msg.capabilities === "object" ? msg.capabilities : {};
  return {
    id: m.id,
    secret: typeof m.secret === "string" ? m.secret : null,
    hostname: str(m.hostname, 255),
    platform: str(m.platform, 32),
    claude_home: str(m.claude_home),
    projects_dir: str(m.projects_dir),
    home: str(m.home),
    agent_version: str(msg.agent_version, 64),
    capabilities: {
      write: caps.write === true,
      run: caps.run === true,
      census: caps.census === true,
      // Whose version agent_version is (absent before extension 1.9.0).
      ...(["vscode", "cli"].includes(msg.client) ? { client: msg.client } : {}),
    },
  };
}

/** One log line per agent connection change, so dropped machines can be diagnosed. */
function logAgent(text) {
  console.log(`[agent-hub] ${text}`);
}

function label(hello, id) {
  return `${(hello && hello.hostname) || "?"} (${String(id || "?").slice(0, 8)})`;
}

function onConnection(ws, req) {
  let machineId = null;
  const remote =
    (req && (req.headers["x-forwarded-for"] || req.socket?.remoteAddress)) || "unknown";
  const helloTimer = setTimeout(() => {
    if (!machineId) ws.close(4001, "hello expected");
  }, HELLO_TIMEOUT_MS);
  helloTimer.unref?.();
  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (raw) => {
    if (machineId) {
      const conn = connections.get(machineId);
      if (conn && conn.ws === ws) handleMessage(machineId, conn, raw);
      return;
    }
    let msg;
    try {
      msg = JSON.parse(raw.toString("utf8"));
    } catch {
      ws.close(4002, "invalid hello");
      return;
    }
    const hello = validHello(msg);
    if (!hello) {
      ws.close(4002, "invalid hello");
      return;
    }
    const row = ensureMachineRow(hello.id, hello);
    if (!row) {
      logAgent(`refused ${label(hello, hello.id)} from ${remote}: machine registry is full`);
      ws.close(4008, "machine registry is full");
      return;
    }
    if (row.revoked) {
      logAgent(`refused ${label(hello, hello.id)} from ${remote}: machine revoked`);
      ws.close(4003, "machine revoked");
      return;
    }
    if (!verifyMachineSecret(row, hello.secret)) {
      logAgent(`refused ${label(hello, hello.id)} from ${remote}: machine credential mismatch`);
      ws.close(4006, "machine credential mismatch");
      return;
    }
    clearTimeout(helloTimer);
    const previous = connections.get(hello.id);
    if (previous && previous.ws !== ws) {
      logAgent(`${label(hello, hello.id)} replaced by a newer connection from ${remote}`);
      failInflight(previous.ws, "machine agent reconnected");
      try {
        previous.ws.close(4005, "replaced by a newer agent connection");
      } catch {
        /* ignore */
      }
    }
    machineId = hello.id;
    const now = new Date().toISOString();
    stmts.hello.run(
      hello.hostname,
      hello.platform,
      hello.claude_home,
      hello.projects_dir,
      hello.agent_version,
      JSON.stringify(hello.capabilities),
      now,
      hello.id
    );
    connections.set(hello.id, { ws, hello, connectedAt: Date.now(), census: null });
    logAgent(`${label(hello, hello.id)} connected from ${remote}`);
    const fresh = stmts.get.get(hello.id);
    send(ws, {
      type: "hello.ack",
      machine: publicMachine(fresh),
      server_time: now,
    });
    announce(hello.id);
  });

  ws.on("close", (code, reasonBuf) => {
    clearTimeout(helloTimer);
    if (!machineId) return;
    const conn = connections.get(machineId);
    failInflight(ws, "machine agent disconnected");
    if (conn && conn.ws === ws) {
      const reason = reasonBuf && reasonBuf.length ? ` ${reasonBuf.toString()}` : "";
      const minutes = Math.round((Date.now() - conn.connectedAt) / 60000);
      logAgent(
        `${label(conn.hello, machineId)} disconnected (code ${code}${reason}) after ${minutes} min`
      );
      connections.delete(machineId);
      stmts.seen.run(new Date().toISOString(), machineId);
      announce(machineId);
    }
  });
  ws.on("error", () => {
    /* close follows */
  });
}

function rejectUpgrade(socket, status, text) {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/**
 * Attach the hub to the HTTP server's upgrade router at `<base>/agent-ws`.
 * `hooksBridge` supplies `resync(machineId, sessionId)` and
 * `census(machineId, census)` from routes/hooks.js (kept as a callback to
 * avoid a require cycle).
 */
function initAgentHub(baseUrl = "", hooksBridge = null) {
  if (hooksBridge) bridge = { ...bridge, ...hooksBridge };
  if (wss) return wss;
  wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  wss.on("connection", onConnection);
  registerUpgradeRoute(`${baseUrl}/agent-ws`, (req, socket, head) => {
    const from = req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown";
    if (!isHostAllowed(req.headers.host)) {
      logAgent(`rejected an agent connection from ${from}: host not allowed`);
      return rejectUpgrade(socket, 403, "Forbidden");
    }
    const expected = getAgentToken();
    if (!expected) {
      logAgent(`rejected an agent connection from ${from}: DASHBOARD_AGENT_TOKEN is not set`);
      return rejectUpgrade(socket, 503, "Service Unavailable");
    }
    const auth = req.headers.authorization;
    const provided = typeof auth === "string" && auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!tokensMatch(provided, expected)) {
      logAgent(`rejected an agent connection from ${from}: wrong agent token`);
      return rejectUpgrade(socket, 401, "Unauthorized");
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });
  const heartbeat = setInterval(() => {
    if (!wss) return clearInterval(heartbeat);
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, 30_000);
  heartbeat.unref();
  return wss;
}

/** Close every agent connection (graceful shutdown / tests). */
function closeAgentHub() {
  for (const timer of resyncTimers.values()) clearTimeout(timer);
  resyncTimers.clear();
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.reject(makeError("ENOAGENT", "agent hub closed"));
  }
  streams.clear();
  if (!wss) return;
  for (const ws of wss.clients) {
    try {
      ws.terminate();
    } catch {
      /* ignore */
    }
  }
  try {
    wss.close();
  } catch {
    /* ignore */
  }
  wss = null;
  connections.clear();
}

module.exports = {
  agentCapabilities,
  agentHome,
  closeAgentHub,
  getCensus,
  getMachine,
  initAgentHub,
  isOnline,
  isSessionRunning,
  listMachines,
  openStream,
  publicMachine,
  recordHookMachine,
  removeMachine,
  requestSessionSync,
  rpc,
  updateMachine,
};
