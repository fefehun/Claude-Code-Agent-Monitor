/**
 * @file run.js
 * @description HTTP routes for the dashboard's Run Agent feature. Spawns and
 * supervises Claude Code processes or interactive Codex app-server threads,
 * streams structured envelopes over the existing WebSocket, and exposes one
 * provider-aware surface for live runs, history, and dynamic model discovery.
 *
 * Security model:
 *   - Local-first dashboard. The dashboard server is expected to bind to
 *     localhost (or the user's intranet at most). To prevent a malicious
 *     webpage from drive-by spawning processes via CSRF, we enforce a
 *     same-origin / loopback-Origin check on every route here. curl from the
 *     terminal (no Origin header) is allowed; browser requests must come from
 *     a localhost-ish origin.
 *   - cwd is sanitised: must be absolute and exist as a directory at request
 *     time. Anything else is rejected.
 *   - Concurrency cap (RUN_MAX_CONCURRENT, default 10) prevents runaway spawn.
 *
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { Router } = require("express");
const fs = require("node:fs");
const path = require("node:path");
const claudeRuns = require("../lib/run-spawner");
const codexRuns = require("../lib/codex-run-spawner");
const { startCodexAppServer } = require("../lib/codex-app-server");
const { isHostAllowed } = require("../lib/security");

const router = Router();

/**
 * Same-origin guard. Browser requests carry Origin; it must use a loopback or
 * operator-allowlisted hostname. Server/CLI requests (curl) typically don't
 * carry Origin and pass.
 *
 * Referer is checked as a fallback for older browsers / fetch with credentials
 * disabled — the same trusted-host rule applies.
 */
function sameOriginGuard(req, res, next) {
  const checkHost = (raw) => {
    try {
      const u = new URL(raw);
      return isHostAllowed(u.hostname);
    } catch {
      return false;
    }
  };
  const origin = req.headers.origin;
  if (origin) {
    if (!checkHost(origin)) {
      return res.status(403).json({
        error: { code: "EBADORIGIN", message: "cross-origin requests are not allowed" },
      });
    }
    return next();
  }
  const referer = req.headers.referer;
  if (referer && !checkHost(referer)) {
    return res.status(403).json({
      error: { code: "EBADORIGIN", message: "cross-origin requests are not allowed" },
    });
  }
  return next();
}

router.use(sameOriginGuard);

const runLocal = require("../lib/run-local");
const agentHub = require("../lib/agent-hub");
const { isExistingDir } = runLocal;

function sanitiseCwd(input) {
  return runLocal.sanitiseCwd(input, process.cwd());
}

/**
 * Resolve `?machine=` / body.machine for remote runs. Returns null for the
 * dashboard host, the machine row when it may run Claude remotely, or sends
 * the error response and returns false.
 */
function remoteMachineFor(res, machineId) {
  if (machineId !== undefined && machineId !== null && typeof machineId !== "string") {
    res.status(400).json({ error: { code: "EBADREQ", message: "machine must be a single id" } });
    return false;
  }
  if (typeof machineId !== "string" || !machineId) return null;
  const row = agentHub.getMachine(machineId);
  if (!row || row.revoked) {
    res.status(404).json({ error: { code: "ENOMACHINE", message: "machine not found" } });
    return false;
  }
  if (!agentHub.isOnline(machineId)) {
    res
      .status(503)
      .json({ error: { code: "ENOAGENT", message: "the machine's CCAM agent is not connected" } });
    return false;
  }
  if (!row.allow_run || !agentHub.agentCapabilities(machineId).run) {
    res.status(403).json({
      error: { code: "ERUNDISABLED", message: "remote runs are not enabled for this machine" },
    });
    return false;
  }
  return row;
}

function agentError(res, err) {
  const status = err.code === "ENOAGENT" ? 503 : err.code === "ETIMEOUT" ? 504 : err.status || 400;
  return res.status(status).json({ error: { code: err.code || "EAGENT", message: err.message } });
}

const ALLOWED_PERMISSION_MODES = new Set(["acceptEdits", "default", "plan", "bypassPermissions"]);
const ALLOWED_CODEX_APPROVALS = new Set(["untrusted", "on-request", "never"]);
const ALLOWED_CODEX_SANDBOXES = new Set(["read-only", "workspace-write", "danger-full-access"]);

function providerOf(value) {
  return value === "codex" ? "codex" : "claude";
}
function spawnerFor(provider) {
  return provider === "codex" ? codexRuns : claudeRuns;
}
function allLiveRuns() {
  return [...claudeRuns.listRuns(), ...codexRuns.listRuns()];
}
function totalLiveCount() {
  return claudeRuns.liveCount() + codexRuns.liveCount();
}

router.get("/", (_req, res) => {
  res.json({
    items: allLiveRuns(),
    maxConcurrent: claudeRuns.getMaxConcurrent(),
    activeCount: totalLiveCount(),
  });
});

/**
 * Persistent history of every run spawned via the dashboard. Survives the
 * 5-minute in-memory reap so the user can see (and resume) past runs days
 * after they finished. Backed by the `dashboard_runs` sqlite table.
 *
 * Optional ?limit=<n> caps results (default 50, max 500). The most recent
 * runs are first.
 */
router.get("/history", (req, res) => {
  let dr = null;
  try {
    dr = require("../lib/dashboard-runs");
  } catch {
    return res.json({ items: [] });
  }
  const limit = Number.parseInt(String(req.query.limit || "50"), 10);
  const items = dr.listRuns({ limit: Number.isFinite(limit) ? limit : 50 });
  // Cross-reference with live handles so the UI can mark which history
  // entries are still attached / running.
  const liveIds = new Set();
  for (const h of allLiveRuns()) {
    if (h.id && (h.status === "running" || h.status === "spawning")) liveIds.add(h.id);
  }
  res.json({
    items: items.map((it) => ({ ...it, isLive: liveIds.has(it.id) })),
  });
});

/**
 * Suggest plausible working directories. Pulls from:
 *   - "dashboard": the dashboard server's cwd
 *   - "home": $HOME (the Run page's default cwd and first autocomplete group —
 *     a neutral spawn location that doesn't inherit this repo's project
 *     context, issue #202)
 *   - "recent": distinct cwds Claude Code has been used in, sourced from the
 *     dashboard's own sessions table. Filtered to dirs that still exist.
 *
 * Optional ?q=<substring> filter applied client-side as well.
 */
router.get("/cwds", (req, res) => {
  if (req.query.machine !== undefined && typeof req.query.machine !== "string") {
    return res
      .status(400)
      .json({ error: { code: "EBADREQ", message: "machine must be a single id" } });
  }
  if (typeof req.query.machine === "string" && req.query.machine) {
    // A remote machine's directories cannot be checked from here; offer its
    // home and the cwds its sessions used. The agent validates on spawn.
    const row = agentHub.getMachine(req.query.machine);
    if (!row) {
      return res.status(404).json({ error: { code: "ENOMACHINE", message: "machine not found" } });
    }
    const items = [];
    const seenRemote = new Set();
    const add = (kind, p, label) => {
      if (typeof p !== "string" || !p || seenRemote.has(p)) return;
      seenRemote.add(p);
      items.push({ kind, path: p, label: label || p.split(/[\\/]/).filter(Boolean).pop() || p });
    };
    const home = agentHub.agentHome(row.id);
    if (home) add("home", home, "Home");
    try {
      const { db } = require("../db");
      const rows = db
        .prepare(
          `SELECT cwd, MAX(started_at) AS last_at FROM sessions
           WHERE machine_id = ? AND cwd IS NOT NULL AND cwd <> ''
           GROUP BY cwd ORDER BY last_at DESC LIMIT 30`
        )
        .all(row.id);
      for (const r of rows) add("recent", r.cwd);
    } catch {
      /* ignore */
    }
    return res.json({ items });
  }
  const out = [];
  const seen = new Set();
  const push = (kind, p, label) => {
    if (!p) return;
    const abs = path.resolve(p);
    if (seen.has(abs)) return;
    if (!isExistingDir(abs)) return;
    seen.add(abs);
    out.push({ kind, path: abs, label: label || path.basename(abs) || abs });
  };

  push("dashboard", process.cwd(), "Dashboard server");
  push("home", require("node:os").homedir(), "Home");

  // Pull recent cwds from the sessions DB (best-effort; if the DB isn't
  // ready or has a different schema, just return what we have).
  try {
    const { db } = require("../db");
    const rows = db
      .prepare(
        `SELECT cwd, MAX(started_at) AS last_at FROM sessions
         WHERE cwd IS NOT NULL AND cwd <> ''
         GROUP BY cwd ORDER BY last_at DESC LIMIT 30`
      )
      .all();
    for (const row of rows) {
      push("recent", row.cwd, path.basename(row.cwd));
    }
  } catch {
    /* ignore — DB may not be ready in tests */
  }

  res.json({ items: out });
});

/**
 * File autocomplete for the prompt editor's `@` references. Walks `cwd`
 * (must be inside the cwd allowlist via sanitiseCwd), returns up to 40
 * matching paths relative to that cwd. Skips dotdirs, node_modules, build,
 * dist, .git, etc. Substring-matches against `q` case-insensitively.
 */
router.get("/files", async (req, res) => {
  const machine = remoteMachineFor(res, req.query.machine);
  if (machine === false) return undefined;
  const q = typeof req.query.q === "string" ? req.query.q : "";
  if (machine) {
    try {
      const result = await agentHub.rpc(machine.id, "run.files", { cwd: req.query.cwd, q });
      return res.json({ items: Array.isArray(result?.items) ? result.items : [] });
    } catch (err) {
      return agentError(res, err);
    }
  }
  let cwd;
  try {
    cwd = sanitiseCwd(req.query.cwd);
  } catch (err) {
    return res.status(400).json({ error: { code: err.code, message: err.message } });
  }
  return res.json({ items: runLocal.listFiles(cwd, q) });
});

router.get("/binary", async (req, res) => {
  const provider = providerOf(req.query.provider);
  const binary = provider === "codex" ? "codex" : "claude";
  const machine = remoteMachineFor(res, req.query.machine);
  if (machine === false) return undefined;
  if (machine) {
    if (provider !== "claude") {
      return res.json({ found: false, path: null, provider });
    }
    try {
      const result = await agentHub.rpc(machine.id, "run.binary", {});
      return res.json({ found: !!result?.found, path: result?.path || null, provider });
    } catch (err) {
      return agentError(res, err);
    }
  }
  // Surface whether the selected CLI is on PATH so the UI can show a helpful error
  // before the user clicks Run. We don't actually invoke it — just let the
  // user know the spawn will work.
  const which = require("node:child_process").spawnSync(
    process.platform === "win32" ? "where" : "which",
    [binary],
    { encoding: "utf8" }
  );
  const stdout = (which.stdout || "").trim();
  res.json({
    found: which.status === 0 && stdout.length > 0,
    path: stdout || null,
    provider,
  });
});

const CLAUDE_FALLBACK_MODELS = [
  {
    id: "",
    label: "Default (recommended)",
    hint: "Use the default model configured in Claude Code",
    isDefault: true,
  },
  {
    id: "opus",
    label: "Opus 5 (1M context)",
    hint: "Best for everyday, complex tasks · $5/$25 per Mtok",
  },
  {
    id: "fable",
    label: "Fable 5",
    hint: "Most capable for your hardest and longest-running tasks",
  },
  {
    id: "sonnet",
    label: "Sonnet 5",
    hint: "Efficient for routine tasks · $3/$15 per Mtok",
  },
  {
    id: "haiku",
    label: "Haiku 4.5",
    hint: "Fastest for quick answers · $1/$5 per Mtok",
  },
];

async function discoverCodexModels() {
  const server = startCodexAppServer({ cwd: process.cwd() });
  try {
    await server.initialize();
    const result = await server.request("model/list", { includeHidden: false, limit: 100 }, 10_000);
    const candidates = Array.isArray(result?.models)
      ? result.models
      : Array.isArray(result?.items)
        ? result.items
        : Array.isArray(result?.data)
          ? result.data
          : [];
    return candidates
      .filter((item) => typeof item?.id === "string" && item.id)
      .map((item) => ({
        id: item.id,
        label: item.displayName || item.name || item.id,
        hint: item.description || null,
        supportedEfforts: Array.isArray(item.supportedReasoningEfforts)
          ? item.supportedReasoningEfforts
              .map((entry) => entry?.reasoningEffort || entry)
              .filter(Boolean)
          : [],
        defaultEffort: item.defaultReasoningEffort || null,
        isDefault: Boolean(item.isDefault),
      }));
  } finally {
    server.close();
  }
}

router.get("/models", async (req, res) => {
  const provider = providerOf(req.query.provider);
  if (provider === "codex") {
    try {
      const models = await discoverCodexModels();
      return res.json({ provider, dynamic: true, source: "codex-app-server", items: models });
    } catch (err) {
      return res.status(503).json({
        error: {
          code: err.code || "ECODEXMODELS",
          message: err.message || "Could not read Codex models",
        },
      });
    }
  }
  // Claude Code intentionally does not expose an account model-list command.
  // Do not infer availability from old transcript model strings: those can be
  // stale, unavailable to this account, or difficult to understand. Mirror
  // the CLI's stable chooser and leave uncommon/legacy IDs to Custom model.
  return res.json({
    provider,
    dynamic: false,
    source: "claude-cli-curated-aliases",
    items: CLAUDE_FALLBACK_MODELS,
  });
});

router.post("/", (req, res) => {
  const body = req.body || {};
  const provider = providerOf(body.provider);
  const prompt = typeof body.prompt === "string" ? body.prompt : "";
  const mode =
    provider === "codex" ? "conversation" : body.mode === "headless" ? "headless" : "conversation";
  const model = typeof body.model === "string" && body.model ? body.model : null;
  const resumeSessionId =
    typeof body.resumeSessionId === "string" && body.resumeSessionId ? body.resumeSessionId : null;
  const effort = typeof body.effort === "string" && body.effort ? body.effort : null;
  const permissionMode =
    provider === "codex"
      ? typeof body.permissionMode === "string" && ALLOWED_CODEX_APPROVALS.has(body.permissionMode)
        ? body.permissionMode
        : "on-request"
      : typeof body.permissionMode === "string" && ALLOWED_PERMISSION_MODES.has(body.permissionMode)
        ? body.permissionMode
        : "acceptEdits";
  const sandbox =
    provider === "codex" &&
    typeof body.sandbox === "string" &&
    ALLOWED_CODEX_SANDBOXES.has(body.sandbox)
      ? body.sandbox
      : "workspace-write";
  // Resuming a conversation can spawn with an empty prompt — claude waits
  // on stdin until the user types a follow-up. Headless and fresh
  // conversation runs still need a prompt to do anything.
  if (!prompt.trim() && !(mode === "conversation" && resumeSessionId)) {
    return res.status(400).json({ error: { code: "EBADPROMPT", message: "prompt is required" } });
  }
  const machine = remoteMachineFor(res, body.machine);
  if (machine === false) return undefined;
  if (machine && provider !== "claude") {
    return res.status(400).json({
      error: { code: "EREMOTEPROVIDER", message: "remote runs support Claude Code only" },
    });
  }
  let cwd;
  if (machine) {
    if (typeof body.cwd !== "string" || !/^([A-Za-z]:[\\/]|\/)/.test(body.cwd)) {
      return res
        .status(400)
        .json({ error: { code: "EBADCWD", message: "cwd must be an absolute path" } });
    }
    cwd = body.cwd;
  } else {
    try {
      cwd = sanitiseCwd(body.cwd);
    } catch (err) {
      return res.status(400).json({ error: { code: err.code, message: err.message } });
    }
  }
  try {
    if (totalLiveCount() >= claudeRuns.getMaxConcurrent()) {
      const err = new Error(`concurrency limit ${claudeRuns.getMaxConcurrent()} reached`);
      err.code = "ECONCURRENCY";
      err.running = allLiveRuns().filter(
        (run) => run.status === "running" || run.status === "spawning"
      );
      throw err;
    }
    const handle = spawnerFor(provider).spawnRun({
      prompt,
      mode,
      cwd,
      model,
      permissionMode,
      resumeSessionId,
      effort,
      sandbox,
      machineId: machine ? machine.id : null,
    });
    return res.status(201).json(spawnerFor(provider).getRun(handle.id));
  } catch (err) {
    if (err.code === "ECONCURRENCY") {
      return res.status(429).json({
        error: { code: err.code, message: err.message },
        running: err.running || [],
      });
    }
    if (err.code && err.code.startsWith("E")) {
      return res.status(400).json({ error: { code: err.code, message: err.message } });
    }
    return res.status(500).json({ error: { code: "EINTERNAL", message: err.message } });
  }
});

router.post("/:id/message", async (req, res) => {
  const body = req.body || {};
  const text = typeof body.text === "string" ? body.text : "";
  if (!text) {
    return res.status(400).json({ error: { code: "EBADINPUT", message: "text is required" } });
  }
  try {
    const provider = providerOf(body.provider);
    const result = await spawnerFor(provider).sendInput(req.params.id, text);
    return res.json(result);
  } catch (err) {
    const status = err.code === "ENOTFOUND" ? 404 : 400;
    return res.status(status).json({ error: { code: err.code, message: err.message } });
  }
});

router.get("/:id", (req, res) => {
  // ?envelopes=1 includes the in-memory envelope history so the UI can
  // re-attach to an active run started elsewhere and see what it missed.
  const includeEnvelopes = req.query.envelopes === "1";
  const handle =
    claudeRuns.getRun(req.params.id, { includeEnvelopes }) ||
    codexRuns.getRun(req.params.id, { includeEnvelopes });
  if (!handle) {
    return res.status(404).json({ error: { code: "ENOTFOUND", message: "run not found" } });
  }
  return res.json(handle);
});

router.delete("/:id", (req, res) => {
  const ok = claudeRuns.killRun(req.params.id) || codexRuns.killRun(req.params.id);
  if (!ok) {
    return res.status(404).json({ error: { code: "ENOTFOUND", message: "run not found" } });
  }
  return res.json({ ok: true });
});

module.exports = router;
module.exports.__sameOriginGuard = sameOriginGuard;
module.exports.__sanitiseCwd = sanitiseCwd;
