/**
 * @file WebSocket functionalities for real-time communication with clients, including connection management, heartbeat for detecting dead connections, and broadcasting messages to all connected clients.
 * HTTP upgrades are routed by path: `<base>/ws` is the dashboard UI socket and
 * any extra route (e.g. `<base>/agent-ws` for CCAM machine agents) is handed to
 * the handler registered with {@link registerUpgradeRoute}.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { WebSocketServer } = require("ws");
const { isHostAllowed, isWebSocketAuthorized } = require("./lib/security");

let wss = null;
const upgradeRoutes = new Map();
let upgradeServer = null;
let upgradeListener = null;

/**
 * Route WebSocket upgrades for `pathname` (already including the base URL) to
 * `handler(req, socket, head)`. Used by the CCAM agent hub.
 */
function registerUpgradeRoute(pathname, handler) {
  upgradeRoutes.set(pathname, handler);
}

function initWebSocket(server, baseUrl = "") {
  // Express middleware doesn't run on WS upgrades, so enforce the same Host
  // allowlist (anti DNS-rebinding) and optional token here (GHSA-gr74-4xfh-6jw9).
  // noServer + one upgrade router: a `server`-attached WebSocketServer would
  // answer 400 to every other upgrade path, including the agent hub's.
  const uiPath = `${baseUrl}/ws`;
  wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
    verifyClient(info, done) {
      if (!isHostAllowed(info.req.headers.host)) return done(false, 403, "host not allowed");
      if (!isWebSocketAuthorized(info.req)) return done(false, 401, "unauthorized");
      return done(true);
    },
  });

  upgradeServer = server;
  upgradeListener = (req, socket, head) => {
    let pathname = "";
    try {
      pathname = new URL(req.url, "http://localhost").pathname;
    } catch {
      /* malformed → rejected below */
    }
    if (pathname === uiPath && wss) {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
      return;
    }
    const route = upgradeRoutes.get(pathname);
    if (route) {
      route(req, socket, head);
      return;
    }
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
  };
  server.on("upgrade", upgradeListener);

  wss.on("connection", (ws) => {
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });
    ws.on("error", (err) => {
      // Log but don't crash — client disconnects are normal
      if (err.code !== "ECONNRESET") {
        console.warn("[WS] client error:", err.code || err.message);
      }
    });
  });

  // Heartbeat every 30s to detect dead connections
  const interval = setInterval(() => {
    if (!wss) {
      clearInterval(interval);
      return;
    }
    wss.clients.forEach((ws) => {
      if (!ws.isAlive) {
        ws.terminate();
        return;
      }
      ws.isAlive = false;
      ws.ping();
    });
  }, 30000);
  interval.unref();

  wss.on("close", () => {
    clearInterval(interval);
  });

  return wss;
}

// ── Data-scope fields on live messages ────────────────────────────────────
// Clients filter live updates by the same data scope as their API reads
// (sources / machine:<id> / providers). Session messages carry machine_id,
// source and provider already; per-session messages (events, agents) get the
// owning session's values added here, so a machine filter also applies to the
// live "latest activity", notifications and sound cues.
const SESSION_OWNED_TYPES = new Set(["new_event", "agent_created", "agent_updated"]);
const sessionScopeCache = new Map();
const SESSION_SCOPE_CACHE_MAX = 5000;

function rememberSessionScope(session) {
  if (!session || typeof session !== "object" || typeof session.id !== "string") return;
  sessionScopeCache.delete(session.id);
  sessionScopeCache.set(session.id, {
    machine_id: session.machine_id ?? null,
    source: session.source || "local",
    provider: session.provider || "claude",
  });
  if (sessionScopeCache.size > SESSION_SCOPE_CACHE_MAX) {
    sessionScopeCache.delete(sessionScopeCache.keys().next().value);
  }
}

function sessionScope(sessionId) {
  if (!sessionScopeCache.has(sessionId)) {
    try {
      rememberSessionScope(require("./db").stmts.getSession.get(sessionId));
    } catch {
      return null;
    }
  }
  return sessionScopeCache.get(sessionId) || null;
}

function withScopeFields(type, data) {
  if (type === "session_created" || type === "session_updated") {
    rememberSessionScope(data);
    return data;
  }
  if (!SESSION_OWNED_TYPES.has(type) || !data || typeof data !== "object") return data;
  if (Array.isArray(data) || typeof data.session_id !== "string") return data;
  const scope = sessionScope(data.session_id);
  if (!scope) return data;
  // The owning session is authoritative (agents and events have no such columns).
  return { ...data, machine_id: scope.machine_id, source: scope.source, provider: scope.provider };
}

function broadcast(type, data) {
  if (!wss) return;
  data = withScopeFields(type, data);
  const message = JSON.stringify({ type, data, timestamp: new Date().toISOString() });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      try {
        client.send(message);
      } catch {
        // Client closed between readyState check and send — safe to ignore
      }
    }
  });
}

function getConnectionCount() {
  if (!wss) return 0;
  let count = 0;
  wss.clients.forEach((client) => {
    if (client.readyState === 1) count++;
  });
  return count;
}

/**
 * Tear down the WebSocket server for a graceful shutdown. Open WS clients keep
 * their underlying TCP sockets alive, which prevents http.Server#close() from
 * ever completing — under `node --watch` that turns every restart into a
 * multi-second "waiting for graceful termination" stall. Terminating the
 * clients first lets the HTTP server drain and close promptly.
 */
function closeWebSocket() {
  if (upgradeServer && upgradeListener) {
    upgradeServer.removeListener("upgrade", upgradeListener);
    upgradeServer = null;
    upgradeListener = null;
  }
  if (!wss) return;
  wss.clients.forEach((client) => {
    try {
      client.terminate();
    } catch {
      /* already gone */
    }
  });
  try {
    wss.close();
  } catch {
    /* ignore */
  }
  wss = null;
}

module.exports = {
  initWebSocket,
  broadcast,
  getConnectionCount,
  closeWebSocket,
  registerUpgradeRoute,
  /** Exposed for tests: the scope fields added to a live message. */
  withScopeFields,
};
