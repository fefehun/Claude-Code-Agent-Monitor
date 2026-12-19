/**
 * @file cc-config.js
 * @description HTTP surface for inspecting and (carefully) mutating Claude
 * Code configuration: skills, subagents, slash commands, output styles,
 * plugins, marketplaces, MCP servers, hooks, settings, memory, keybindings,
 * statusline, hook scripts. Powers the Claude Config Explorer dashboard
 * page.
 *
 * Read paths cover every surface. Write paths exist only for low-risk
 * text-file artifacts (skills, agents, commands, output styles, memory, and
 * per-project auto-memory files) plus the structured keybindings.json editor,
 * and always create a timestamped backup before mutating. Plugins, MCP servers,
 * and the live settings.json files stay read-only because they are written
 * concurrently by the running Claude Code CLI.
 *
 * With `?machine=<id>` every operation runs on that machine through its CCAM
 * agent (server/lib/agent-hub.js); writes additionally need the machine's
 * dashboard-side and agent-side write permission.
 *
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { Router } = require("express");
const { WRITE_OPS, runCcConfigOp } = require("../lib/cc-config-ops");
const agentHub = require("../lib/agent-hub");
const { broadcast } = require("../websocket");

const router = Router();

function emitChanged(payload) {
  try {
    broadcast("cc_config_changed", { source: "dashboard", ...payload });
  } catch {
    /* websocket may not be initialised in unit tests */
  }
}

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

/**
 * Run `op` locally, or on `?machine=<id>` through its agent. Remote writes
 * require both the dashboard-side `allow_write` toggle and the agent's own
 * write opt-in, so neither side alone can modify another machine's files.
 */
function handle(op) {
  return async (req, res) => {
    if (req.query.machine !== undefined && typeof req.query.machine !== "string") {
      return sendError(res, 400, "EBADREQ", "machine must be a single id");
    }
    const machineId = typeof req.query.machine === "string" ? req.query.machine : "";
    const { machine: _machine, ...query } = req.query || {};
    const body = req.body || {};
    if (!machineId) {
      const result = runCcConfigOp(op, { query, body });
      if (result.changed) emitChanged(result.changed);
      return res.status(result.status).json(result.body);
    }
    const row = agentHub.getMachine(machineId);
    if (!row || row.revoked) return sendError(res, 404, "ENOMACHINE", "machine not found");
    if (!agentHub.isOnline(machineId)) {
      return sendError(res, 503, "ENOAGENT", "the machine's CCAM agent is not connected");
    }
    if (WRITE_OPS.has(op)) {
      if (!row.allow_write || !agentHub.agentCapabilities(machineId).write) {
        return sendError(
          res,
          403,
          "EWRITEDISABLED",
          "configuration writes are not enabled for this machine"
        );
      }
    }
    try {
      const result = await agentHub.rpc(machineId, "ccconfig", { op, query, body });
      const status = Number.isInteger(result && result.status) ? result.status : 502;
      if (result && result.changed) emitChanged({ ...result.changed, machine: machineId });
      return res.status(status).json(result ? result.body : null);
    } catch (err) {
      const status =
        err.code === "ENOAGENT" ? 503 : err.code === "ETIMEOUT" ? 504 : err.status || 502;
      return sendError(res, status, err.code || "EAGENT", err.message);
    }
  };
}

router.get("/overview", handle("overview"));
router.get("/skills", handle("skills"));
router.get("/agents", handle("agents"));
router.get("/commands", handle("commands"));
router.get("/output-styles", handle("output-styles"));
router.get("/plugins", handle("plugins"));
router.get("/mcp", handle("mcp"));
router.get("/hooks", handle("hooks"));
router.get("/settings", handle("settings"));
router.get("/memory", handle("memory"));
router.get("/marketplaces", handle("marketplaces"));
router.get("/keybindings", handle("keybindings"));

// PUT /api/cc-config/keybindings — structured overwrite of the user's
// ~/.claude/keybindings.json. Body: { groups: [{ context, bindings: [{ key,
// action }] }] }. Backs the file up first and preserves top-level metadata.
router.put("/keybindings", handle("keybindings.write"));

router.get("/statusline", handle("statusline"));
router.get("/hook-scripts", handle("hook-scripts"));

// GET /api/cc-config/file?path=/abs/path  — return body of a single file.
// Path must resolve under CLAUDE_HOME, project .claude/, or be project CLAUDE.md.
router.get("/file", handle("file.read"));

// ── Phase-2 mutation endpoints ─────────────────────────────────────────
//
// PUT  /api/cc-config/file   — create or overwrite. Body: { scope, type, name?, content }
// DELETE /api/cc-config/file — delete. Body: { scope, type, name? }
// GET  /api/cc-config/backups[?scope=&type=] — list backups
//
// Plugins, MCP, hooks-in-settings, and settings.json files are intentionally
// not mutable here. See cc-mutate.js for the rationale.
router.put("/file", handle("file.write"));
router.delete("/file", handle("file.delete"));
router.get("/backups", handle("backups"));

module.exports = router;
