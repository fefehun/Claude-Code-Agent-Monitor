/**
 * @file Messages from the dashboard to a *running* Claude Code session on a
 * CCAM machine: `GET /api/sessions/:id/input` (may it be written to, is it
 * free) and `POST /api/sessions/:id/input { text }`. The machine's VS Code
 * extension types the text into the session's terminal and decides which
 * sessions accept messages (its `remoteInput.sessions` setting); the server
 * only relays. Because a message can make a session act on its machine, the
 * routes are refused unless the dashboard itself is protected by a token.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { Router } = require("express");
const { stmts } = require("../db");
const { getDashboardToken } = require("../lib/security");
const agentHub = require("../lib/agent-hub");

const router = Router();
/** Typing a long message plus the machine's own delivery check. */
const SEND_TIMEOUT_MS = 70_000;

/** The machine session of a request, or null after answering. */
function machineSession(req, res) {
  const session = stmts.getSession.get(req.params.id);
  if (!session) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Session not found" } });
    return null;
  }
  return session;
}

// GET /api/sessions/input - the running sessions that accept messages, per
// machine; `reason` says why a machine lists none. Offline machines are listed
// too, so a missing session is explained.
router.get("/input", async (_req, res) => {
  if (!getDashboardToken()) return res.json({ reason: "ENOTOKEN", machines: [] });
  const machines = agentHub.listMachines().filter((m) => !m.revoked && m.agent_version);
  const list = await Promise.all(
    machines.map(async ({ id, online }) => {
      if (!online) return { id, reason: "ENOAGENT", sessions: [] };
      try {
        const result = await agentHub.rpc(id, "session.input.list");
        const sessions = (Array.isArray(result?.sessions) ? result.sessions : [])
          // Only sessions the dashboard can open.
          .filter((s) => stmts.getSession.get(String(s?.id))?.machine_id === id)
          .map((s) => ({
            id: s.id,
            name: String(s.name || s.id).slice(0, 200),
            ready: s.ready === true,
            reason: typeof s.reason === "string" ? s.reason : null,
          }));
        return { id, reason: null, sessions };
      } catch (err) {
        // EBADMETHOD: an agent older than extension 1.10.0.
        const reason = err.code === "EBADMETHOD" ? "EUNSUPPORTED" : err.code || "EFAILED";
        return { id, reason, sessions: [] };
      }
    })
  );
  return res.json({ reason: null, machines: list });
});

router.get("/:id/input", async (req, res) => {
  const session = machineSession(req, res);
  if (!session) return;
  const no = (reason) => res.json({ allowed: false, ready: false, reason });
  if (!session.machine_id) return no("EUNSUPPORTED");
  if (!getDashboardToken()) return no("ENOTOKEN");
  if (!agentHub.isOnline(session.machine_id)) return no("ENOAGENT");
  try {
    const state = await agentHub.rpc(session.machine_id, "session.input.status", {
      session_id: session.id,
    });
    return res.json({
      allowed: state?.allowed === true,
      ready: state?.allowed === true && state?.ready === true,
      reason: typeof state?.reason === "string" ? state.reason : null,
    });
  } catch (err) {
    // EBADMETHOD: an agent older than extension 1.8.0.
    return no(err.code === "EBADMETHOD" ? "EUNSUPPORTED" : err.code || "EFAILED");
  }
});

router.post("/:id/input", async (req, res) => {
  const session = machineSession(req, res);
  if (!session) return;
  const refuse = (status, code, message) => res.status(status).json({ error: { code, message } });
  const text = req.body?.text;
  if (typeof text !== "string" || !text.trim()) {
    return refuse(400, "EBADTEXT", "text is required");
  }
  if (!session.machine_id) {
    return refuse(400, "EUNSUPPORTED", "the session does not run on a connected machine");
  }
  if (!getDashboardToken()) {
    return refuse(403, "ENOTOKEN", "set DASHBOARD_TOKEN to allow messages to sessions");
  }
  try {
    const result = await agentHub.rpc(
      session.machine_id,
      "session.input.send",
      { session_id: session.id, text },
      { timeoutMs: SEND_TIMEOUT_MS }
    );
    return res.json({ delivered: result?.delivered === true, exact: result?.exact === true });
  } catch (err) {
    const status =
      { ENOAGENT: 503, ETIMEOUT: 504 }[err.code] ||
      (Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 502);
    return refuse(status, err.code || "EFAILED", err.message);
  }
});

module.exports = router;
