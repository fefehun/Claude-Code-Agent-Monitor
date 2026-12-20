/**
 * @file REST surface for the machines whose CCAM agents (or remote hooks)
 * report to this dashboard: list them with their live connection state,
 * change the operator-controlled settings (label, remote write / run
 * permission, editor link template, revoke), forget a machine, and pull a
 * machine's older Claude Code history into the dashboard.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");
const { Router } = require("express");
const agentHub = require("../lib/agent-hub");
const mirror = require("../lib/machine-mirror");
const dbModule = require("../db");
const { broadcast } = require("../websocket");
const storage = require("../lib/mirror-storage");

const router = Router();
const syncing = new Map();

function notFound(res) {
  return res.status(404).json({ error: { code: "ENOMACHINE", message: "machine not found" } });
}

router.get("/", (_req, res) => {
  res.json({ machines: agentHub.listMachines() });
});

// ── Mirror storage policy (server-wide) ─────────────────────────────────────
// GET  /api/machines/storage        policy, defaults, per-machine usage
// PUT  /api/machines/storage        save global policy ({ key: value | null })
// POST /api/machines/storage/sweep  run the archive / retention / quota pass now
router.get("/storage", async (_req, res) => {
  const machines = agentHub.listMachines().map((m) => ({
    id: m.id,
    overrides: storage.machineOverrides(m.id),
    effective: storage.getEffectiveSettings(m.id),
    usage: storage.machineUsage(m.id),
  }));
  res.json({
    settings: storage.getGlobalSettings(),
    fields: Object.fromEntries(
      Object.entries(storage.FIELDS).map(([key, spec]) => [
        key,
        { type: spec.type, env: spec.env, default: spec.default, values: spec.values || null },
      ])
    ),
    machine_fields: storage.MACHINE_FIELDS,
    machines,
    status: await storage.storageStatus(),
  });
});

router.put("/storage", (req, res) => {
  try {
    const settings = storage.updateGlobalSettings(req.body || {});
    storage.startMirrorStorageSweep();
    return res.json({ settings });
  } catch (err) {
    return res
      .status(err.code === "EBADREQ" ? 400 : 500)
      .json({ error: { code: err.code || "EINTERNAL", message: err.message } });
  }
});

router.post("/storage/db-backup", async (_req, res) => {
  try {
    const ok = await storage.runDbBackup({ force: true });
    if (ok === null) {
      return res
        .status(409)
        .json({ error: { code: "ENOGDRIVE", message: "Google Drive storage is not configured" } });
    }
    return res.status(ok ? 200 : 502).json({ ok });
  } catch (err) {
    return res.status(500).json({ error: { code: "EINTERNAL", message: err.message } });
  }
});

router.post("/storage/sweep", async (_req, res) => {
  try {
    return res.json({ ok: true, ...(await storage.runSweep()) });
  } catch (err) {
    return res.status(500).json({ error: { code: "EINTERNAL", message: err.message } });
  }
});

router.get("/:id", (req, res) => {
  const row = agentHub.getMachine(req.params.id);
  if (!row) return notFound(res);
  return res.json({
    machine: { ...agentHub.publicMachine(row), syncing: syncing.has(row.id) },
    storage: {
      overrides: storage.machineOverrides(row.id),
      effective: storage.getEffectiveSettings(row.id),
      usage: storage.machineUsage(row.id),
    },
  });
});

router.patch("/:id", (req, res) => {
  const body = req.body || {};
  const patch = {};
  for (const key of ["allow_write", "allow_run", "revoked"]) {
    if (key in body) {
      if (typeof body[key] !== "boolean") {
        return res
          .status(400)
          .json({ error: { code: "EBADREQ", message: `${key} must be a boolean` } });
      }
      patch[key] = body[key];
    }
  }
  for (const key of ["label", "editor_url_template"]) {
    if (key in body) {
      if (body[key] !== null && typeof body[key] !== "string") {
        return res
          .status(400)
          .json({ error: { code: "EBADREQ", message: `${key} must be a string or null` } });
      }
      patch[key] = body[key];
    }
  }
  if (
    typeof patch.editor_url_template === "string" &&
    patch.editor_url_template.trim() &&
    !/^(https?|vscode|vscode-insiders|cursor|windsurf|zed|idea|jetbrains):/i.test(
      patch.editor_url_template.trim()
    )
  ) {
    return res.status(400).json({
      error: { code: "EBADREQ", message: "editor_url_template must be an http(s) or editor URL" },
    });
  }
  if (!agentHub.getMachine(req.params.id)) return notFound(res);
  let overrides;
  if (body.storage !== undefined) {
    if (!body.storage || typeof body.storage !== "object") {
      return res
        .status(400)
        .json({ error: { code: "EBADREQ", message: "storage must be an object" } });
    }
    try {
      overrides = storage.updateMachineOverrides(req.params.id, body.storage);
    } catch (err) {
      return res.status(400).json({ error: { code: err.code || "EBADREQ", message: err.message } });
    }
  }
  const updated = agentHub.updateMachine(req.params.id, patch);
  if (!updated) return notFound(res);
  return res.json({
    machine: updated,
    ...(overrides
      ? { storage: { overrides, effective: storage.getEffectiveSettings(req.params.id) } }
      : {}),
  });
});

router.delete("/:id", (req, res) => {
  const removed = agentHub.removeMachine(req.params.id);
  if (removed === "revoked") {
    return res.status(409).json({
      error: { code: "EREVOKED", message: "restore a revoked machine before forgetting it" },
    });
  }
  if (!removed) return notFound(res);
  return res.json({ ok: true });
});

/**
 * Tag every session whose main transcript sits in this machine's mirror with
 * the machine and make sure its stored path points at the mirror copy.
 */
function tagMirroredSessions(machineId, untouchable = new Set()) {
  const root = mirror.mirrorProjectsDir(machineId);
  let tagged = 0;
  let projects = [];
  try {
    projects = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return 0;
  }
  for (const project of projects) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(root, project.name));
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".jsonl")) continue;
      const sessionId = file.slice(0, -".jsonl".length);
      const session = dbModule.stmts.getSession.get(sessionId);
      if (!session || untouchable.has(sessionId)) continue;
      if (session.machine_id && session.machine_id !== machineId) continue;
      dbModule.stmts.setSessionMachine.run(machineId, sessionId);
      const abs = path.join(root, project.name, file);
      if (!session.transcript_path || !fs.existsSync(session.transcript_path)) {
        dbModule.stmts.replaceSessionTranscriptPath.run(abs, sessionId);
      }
      tagged++;
    }
  }
  return tagged;
}

/**
 * POST /api/machines/:id/sync { days? } — ask the agent to upload the
 * machine's Claude Code history (optionally only the last N days), then import
 * it like a local history import. Runs in the background; progress is
 * broadcast as `machine_sync` messages.
 */
router.post("/:id/sync", (req, res) => {
  const row = agentHub.getMachine(req.params.id);
  if (!row || row.revoked) return notFound(res);
  if (!agentHub.isOnline(row.id)) {
    return res
      .status(503)
      .json({ error: { code: "ENOAGENT", message: "the machine's CCAM agent is not connected" } });
  }
  if (syncing.has(row.id)) {
    return res.status(409).json({ error: { code: "EBUSY", message: "a sync is already running" } });
  }
  const days = Number((req.body || {}).days);
  const params = Number.isFinite(days) && days > 0 ? { days: Math.min(days, 3650) } : {};
  const emit = (state, extra = {}) => {
    try {
      broadcast("machine_sync", { id: row.id, state, ...extra });
    } catch {
      /* ignore */
    }
  };
  const job = (async () => {
    emit("uploading");
    try {
      const uploaded = await agentHub.rpc(row.id, "sync.all", params, {
        timeoutMs: 60 * 60_000,
      });
      emit("importing", { files: uploaded?.files ?? null });
      const { importFromDirectory } = require("../../scripts/import-history");
      // Sessions that already exist but are not this machine's (the dashboard
      // host's own, or another machine's with a colliding id) are neither
      // re-imported from this mirror nor re-tagged. An untagged session whose
      // transcript is in this machine's mirror is this machine's: the import
      // itself creates such rows (the check runs again after it), and the
      // dashboard host's own sessions never live in a machine mirror.
      const mirrorRoot = mirror.mirrorProjectsDir(row.id);
      const foreign = (id) => {
        const s = dbModule.stmts.getSession.get(id);
        if (!s || s.machine_id === row.id) return false;
        if (s.machine_id) return true;
        return !(
          typeof s.transcript_path === "string" &&
          s.transcript_path.startsWith(mirrorRoot + path.sep)
        );
      };
      const untouchable = new Set();
      const counters = await importFromDirectory(dbModule, mirrorRoot, {
        snapshots: false,
        isExcludedSession: (id) => {
          if (!foreign(id)) return false;
          untouchable.add(id);
          return true;
        },
      });
      const tagged = tagMirroredSessions(row.id, untouchable);
      emit("done", {
        files: uploaded?.files ?? null,
        imported: counters.imported,
        backfilled: counters.backfilled,
        tagged,
      });
    } catch (err) {
      emit("error", { message: err.message, code: err.code || null });
    } finally {
      syncing.delete(row.id);
    }
  })();
  syncing.set(row.id, job);
  return res.status(202).json({ ok: true, state: "uploading" });
});

/**
 * POST /api/machines/:id/purge-mirror — free the mirror of every closed
 * session of this machine now (archived first when the archive is on). The
 * machine's own files are never touched.
 */
router.post("/:id/purge-mirror", async (req, res) => {
  if (!agentHub.getMachine(req.params.id)) return notFound(res);
  try {
    return res.json({ ok: true, ...(await storage.purgeMachineMirror(req.params.id)) });
  } catch (err) {
    return res.status(500).json({ error: { code: "EINTERNAL", message: err.message } });
  }
});

module.exports = router;
module.exports.tagMirroredSessions = tagMirroredSessions;
