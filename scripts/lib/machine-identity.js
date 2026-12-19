/**
 * @file Stable identity of one Claude Code installation ("machine") shared by
 * the remote hook client (scripts/hook-transport.js) and the CCAM machine agent
 * (agent/). Both must present the same id — so the dashboard can route a
 * hook's session to the agent that mirrors that machine's transcripts — and
 * the same per-machine secret, which the dashboard pins on first contact so a
 * holder of the shared agent / hook token cannot impersonate another machine.
 *
 * The record lives outside the Claude home, in `~/.ccam/machines/<hash>.json`
 * keyed by the resolved Claude home: a synced `~/.claude` therefore never makes
 * two hosts share one identity, while two Claude homes on one host remain two
 * machines. An id created by an earlier build in `<CLAUDE_HOME>/ccam-machine-id`
 * is adopted once so existing sessions keep their machine.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const LEGACY_MACHINE_ID_FILE = "ccam-machine-id";
const MACHINE_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{32,128}$/;

/** Claude home resolution identical to server/lib/claude-home.js#getClaudeHome. */
function resolveClaudeHome(env = process.env) {
  const configured = env.CLAUDE_HOME || env.CLAUDE_CONFIG_DIR;
  return configured
    ? configured.replace(/^~(?=[\\/]|$)/, os.homedir())
    : path.join(os.homedir(), ".claude");
}

function isValidMachineId(value) {
  return typeof value === "string" && MACHINE_ID_RE.test(value);
}

function isValidMachineSecret(value) {
  return typeof value === "string" && SECRET_RE.test(value);
}

/** Per-host state directory for CCAM identity and agent locks. */
function stateDir() {
  const override = process.env.CCAM_STATE_DIR;
  return override && override.trim()
    ? path.resolve(override.trim())
    : path.join(os.homedir(), ".ccam", "machines");
}

/** File holding the identity record for one Claude home on this host. */
function identityFile(claudeHome) {
  const key = crypto.createHash("sha256").update(path.resolve(claudeHome)).digest("hex");
  return path.join(stateDir(), `${key.slice(0, 24)}.json`);
}

function readRecord(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (isValidMachineId(parsed.id) && isValidMachineSecret(parsed.secret)) return parsed;
  } catch {
    /* missing or corrupt */
  }
  return null;
}

function legacyId(claudeHome) {
  try {
    const stored = fs.readFileSync(path.join(claudeHome, LEGACY_MACHINE_ID_FILE), "utf8").trim();
    return isValidMachineId(stored) ? stored : null;
  } catch {
    return null;
  }
}

const cache = new Map();

/**
 * Read (or create once) the identity of a Claude home on this host. Never
 * throws; when the state dir is unwritable the identity is derived from the
 * hostname and path and carries no secret (the dashboard then cannot pin it).
 * @param {string} [claudeHome]
 * @returns {{id: string, secret: string|null, hostname: string, claudeHome: string, projectsDir: string, platform: string}}
 */
function getMachineIdentity(claudeHome = resolveClaudeHome()) {
  const home = path.resolve(claudeHome);
  if (cache.has(home)) return cache.get(home);
  const file = identityFile(home);
  let record = readRecord(file);
  if (!record) {
    const fresh = {
      id: legacyId(home) || crypto.randomUUID(),
      secret: crypto.randomBytes(32).toString("base64url"),
      claudeHome: home,
    };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      // `wx`: if another process created it first, use theirs.
      fs.writeFileSync(file, JSON.stringify(fresh), { flag: "wx", mode: 0o600 });
      record = fresh;
    } catch {
      record = readRecord(file);
    }
  }
  const identity = {
    id: record
      ? record.id
      : crypto.createHash("sha256").update(`${os.hostname()}\0${home}`).digest("hex").slice(0, 32),
    secret: record ? record.secret : null,
    hostname: os.hostname(),
    claudeHome: home,
    projectsDir: path.join(home, "projects"),
    platform: process.platform,
  };
  cache.set(home, identity);
  return identity;
}

/** Lock file used to keep one agent per Claude home on this host. */
function agentLockFile(claudeHome = resolveClaudeHome()) {
  return identityFile(claudeHome).replace(/\.json$/, ".agent.lock");
}

module.exports = {
  agentLockFile,
  getMachineIdentity,
  identityFile,
  isValidMachineId,
  isValidMachineSecret,
  resolveClaudeHome,
};
