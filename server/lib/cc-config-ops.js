/**
 * @file Transport-neutral operations behind the Claude Code configuration
 * explorer (`/api/cc-config/*`). Each operation takes `{ query, body }` and
 * returns `{ status, body, changed? }`, so the same code serves the dashboard
 * host's own `~/.claude` (routes/cc-config.js) and a remote machine through its
 * CCAM agent (agent/handlers.js), which runs these operations locally.
 * `changed` describes a successful write for the `cc_config_changed` broadcast.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const cc = require("./cc-discovery");
const ccMutate = require("./cc-mutate");

// Map mutate-error codes → HTTP status. Anything unmapped is a 500.
const ERR_TO_STATUS = {
  EBADTYPE: 400,
  EBADSCOPE: 400,
  EBADNAME: 400,
  EBADPROJECT: 400,
  EBADCONTENT: 400,
  ETOOLARGE: 413,
  EOUTOFROOT: 400,
  ENOTFOUND: 404,
};

function scopeOf(query) {
  const s = String((query && query.scope) || "all");
  return s === "user" || s === "project" ? s : "all";
}

function cwdOf(query) {
  // The serving process's own cwd is the natural "project" — but allow
  // override via ?cwd= so the user can inspect another working dir.
  const c = query && typeof query.cwd === "string" && query.cwd ? query.cwd : null;
  return c || process.cwd();
}

const ok = (body) => ({ status: 200, body });
const bad = (code, message, status = 400) => ({ status, body: { error: { code, message } } });

function mutateError(err) {
  return bad(err.code || "EINTERNAL", err.message, ERR_TO_STATUS[err.code] || 500);
}

/** Operations that modify files; callers gate them behind write permission. */
const WRITE_OPS = new Set(["keybindings.write", "file.write", "file.delete"]);

const OPS = {
  overview: ({ query }) => ok(cc.readOverview({ cwd: cwdOf(query) })),
  skills: ({ query }) => ok({ items: cc.readSkills({ scope: scopeOf(query), cwd: cwdOf(query) }) }),
  agents: ({ query }) => ok({ items: cc.readAgents({ scope: scopeOf(query), cwd: cwdOf(query) }) }),
  commands: ({ query }) =>
    ok({ items: cc.readCommands({ scope: scopeOf(query), cwd: cwdOf(query) }) }),
  "output-styles": ({ query }) =>
    ok({ items: cc.readOutputStyles({ scope: scopeOf(query), cwd: cwdOf(query) }) }),
  plugins: () => ok(cc.readPlugins()),
  mcp: ({ query }) => ok(cc.readMcpServers({ cwd: cwdOf(query) })),
  hooks: ({ query }) => ok({ items: cc.readHooks({ cwd: cwdOf(query) }) }),
  settings: ({ query }) => ok({ items: cc.readSettings({ cwd: cwdOf(query) }) }),
  memory: ({ query }) => ok({ items: cc.readMemory({ cwd: cwdOf(query) }) }),
  marketplaces: () => ok(cc.readMarketplaces()),
  keybindings: () => ok(cc.readKeybindings()),
  statusline: () => ok(cc.readStatusline()),
  "hook-scripts": () => ok(cc.readHookScripts()),
  "file.read": ({ query }) => {
    const p = query && query.path;
    if (typeof p !== "string" || !p) return bad("BAD_PATH", "path is required");
    const result = cc.readFileSafe(p, { cwd: cwdOf(query) });
    if (result.error) return bad("READ_DENIED", result.error);
    return ok(result);
  },
  "keybindings.write": ({ body }) => {
    const { groups } = body || {};
    if (!Array.isArray(groups)) return bad("EBADREQ", "groups array is required");
    try {
      const result = ccMutate.writeKeybindings({ groups });
      return {
        ...ok(result),
        changed: { action: "write", type: "keybindings", name: null, project: null },
      };
    } catch (err) {
      return mutateError(err);
    }
  },
  "file.write": ({ query, body }) => {
    const { scope, type, name, content, project } = body || {};
    if (typeof scope !== "string" || typeof type !== "string") {
      return bad("EBADREQ", "scope and type are required");
    }
    try {
      const result = ccMutate.writeArtifact({
        scope,
        type,
        name,
        content,
        project,
        cwd: cwdOf(query),
      });
      return {
        ...ok(result),
        changed: { action: "write", scope, type, name: name || null, project: project || null },
      };
    } catch (err) {
      return mutateError(err);
    }
  },
  "file.delete": ({ query, body }) => {
    const { scope, type, name, project } = body || {};
    if (typeof scope !== "string" || typeof type !== "string") {
      return bad("EBADREQ", "scope and type are required");
    }
    try {
      const result = ccMutate.deleteArtifact({ scope, type, name, project, cwd: cwdOf(query) });
      return {
        ...ok(result),
        changed: { action: "delete", scope, type, name: name || null, project: project || null },
      };
    } catch (err) {
      return mutateError(err);
    }
  },
  backups: ({ query }) => {
    const scope =
      query && (query.scope === "user" || query.scope === "project") ? query.scope : undefined;
    const type = query && typeof query.type === "string" ? query.type : undefined;
    return ok({ items: ccMutate.listBackups({ scope, type, cwd: cwdOf(query) }) });
  },
};

/**
 * Run one explorer operation. Unknown operations answer 400; unexpected
 * exceptions answer 500 so a remote caller always gets a structured result.
 */
function runCcConfigOp(op, { query = {}, body = {} } = {}) {
  const fn = Object.prototype.hasOwnProperty.call(OPS, op) ? OPS[op] : null;
  if (!fn) return bad("EBADOP", `unknown operation: ${op}`);
  try {
    return fn({ query: query || {}, body: body || {} });
  } catch (err) {
    return bad("EINTERNAL", err.message, 500);
  }
}

module.exports = { WRITE_OPS, runCcConfigOp, OPS };
