/**
 * @file Per-machine mirror of Claude Code project files uploaded by the CCAM
 * agent (agent/). Files land in `<dataDir>/machines/<machineId>/projects/<rel>`
 * using Claude Code's own layout, so every existing transcript reader
 * (TranscriptCache, task progress, subagent import, workflow ingest,
 * Conversation tab) works on them unchanged. This module owns path
 * validation, offset-checked appends, atomic whole-file writes, and the
 * mapping from a hook's origin `transcript_path` to its mirror path.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");
const { getMachinesDir, invalidateMirrorProjectsDirs } = require("./claude-home");

const MACHINE_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]{1,200}$/;
const ALLOWED_EXT = [".jsonl", ".json", ".js"];
const MAX_DEPTH = 8;

function maxFileBytes() {
  const mb = Number(process.env.DASHBOARD_AGENT_MAX_FILE_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 512) * 1024 * 1024;
}

function machineQuotaBytes() {
  const gb = Number(process.env.DASHBOARD_AGENT_MAX_MACHINE_GB);
  return (Number.isFinite(gb) && gb > 0 ? gb : 50) * 1024 * 1024 * 1024;
}

/** Bytes stored per machine mirror; computed once by a walk, then tracked. */
const usage = new Map();

function dirBytes(dir) {
  let total = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) total += dirBytes(p);
    else if (ent.isFile()) {
      try {
        total += fs.statSync(p).size;
      } catch {
        /* vanished */
      }
    }
  }
  return total;
}

function machineUsage(machineId) {
  if (!usage.has(machineId)) usage.set(machineId, dirBytes(machineDir(machineId)));
  return usage.get(machineId);
}

function addUsage(machineId, delta) {
  usage.set(machineId, Math.max(0, machineUsage(machineId) + delta));
}

function isValidMachineId(id) {
  return typeof id === "string" && MACHINE_ID_RE.test(id);
}

/**
 * Validate a path relative to a machine's Claude `projects/` dir. Accepts
 * only plain segments (no `.`/`..`, no separators beyond `/`) and the file
 * kinds Claude Code writes there (transcripts, subagent `.meta.json`, workflow
 * journals and scripts). Returns the normalized rel path or null.
 */
function normalizeRelPath(rel) {
  if (typeof rel !== "string" || !rel || rel.length > 1024) return null;
  const parts = rel.split("/");
  if (parts.length < 2 || parts.length > MAX_DEPTH) return null;
  for (const part of parts) {
    if (!SEGMENT_RE.test(part) || part === "." || part === "..") return null;
  }
  const base = parts[parts.length - 1];
  if (!ALLOWED_EXT.some((ext) => base.endsWith(ext))) return null;
  return parts.join("/");
}

function machineDir(machineId) {
  if (!isValidMachineId(machineId)) throw new Error("invalid machine id");
  return path.join(getMachinesDir(), machineId);
}

function mirrorProjectsDir(machineId) {
  return path.join(machineDir(machineId), "projects");
}

function mirrorPath(machineId, rel) {
  const normalized = normalizeRelPath(rel);
  if (!normalized) return null;
  const root = mirrorProjectsDir(machineId);
  const abs = path.join(root, ...normalized.split("/"));
  return abs.startsWith(root + path.sep) ? abs : null;
}

/**
 * Map a hook's origin transcript path (absolute on the sending machine) to
 * the mirror path, given the sender's projects dir. Handles both POSIX and
 * Windows origin paths. Returns null when the path is outside that dir.
 */
function mapOriginToMirror(machineId, originProjectsDir, originPath) {
  if (!isValidMachineId(machineId)) return null;
  if (typeof originProjectsDir !== "string" || typeof originPath !== "string") return null;
  const norm = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const root = norm(originProjectsDir);
  const file = norm(originPath);
  if (!root || !file.startsWith(`${root}/`)) return null;
  return mirrorPath(machineId, file.slice(root.length + 1));
}

/** Relative path of a mirror file under its machine's projects dir. */
function relFromMirror(machineId, abs) {
  const root = mirrorProjectsDir(machineId);
  if (typeof abs !== "string" || !abs.startsWith(root + path.sep)) return null;
  return abs
    .slice(root.length + 1)
    .split(path.sep)
    .join("/");
}

function currentSize(abs) {
  try {
    return fs.statSync(abs).size;
  } catch {
    return 0;
  }
}

function ensureParent(abs) {
  const existed = fs.existsSync(path.dirname(abs));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!existed) invalidateMirrorProjectsDirs();
}

/**
 * Append a chunk at `offset`. `offset` must equal the mirror's current size
 * (or be 0 with `truncate` to restart a file the agent saw shrink). Returns
 * `{ok:true,size}` or `{ok:false,code,size}` so the agent can resume.
 */
function appendChunk(machineId, rel, offset, buf, { truncate = false } = {}) {
  const abs = mirrorPath(machineId, rel);
  if (!abs) return { ok: false, code: "BAD_PATH", size: 0 };
  if (!Buffer.isBuffer(buf)) return { ok: false, code: "BAD_DATA", size: 0 };
  const size = currentSize(abs);
  if (truncate && offset === 0) {
    if (buf.length > maxFileBytes()) return { ok: false, code: "TOO_LARGE", size };
    if (machineUsage(machineId) - size + buf.length > machineQuotaBytes()) {
      return { ok: false, code: "QUOTA", size };
    }
    ensureParent(abs);
    fs.writeFileSync(abs, buf);
    addUsage(machineId, buf.length - size);
    return { ok: true, size: buf.length, abs };
  }
  if (!Number.isSafeInteger(offset) || offset !== size) {
    return { ok: false, code: "OFFSET_MISMATCH", size };
  }
  if (size + buf.length > maxFileBytes()) return { ok: false, code: "TOO_LARGE", size };
  if (machineUsage(machineId) + buf.length > machineQuotaBytes()) {
    return { ok: false, code: "QUOTA", size };
  }
  ensureParent(abs);
  fs.appendFileSync(abs, buf);
  addUsage(machineId, buf.length);
  return { ok: true, size: size + buf.length, abs };
}

/** Atomically replace a small whole file (meta / workflow journal / script). */
function putFile(machineId, rel, buf) {
  const abs = mirrorPath(machineId, rel);
  if (!abs) return { ok: false, code: "BAD_PATH" };
  if (!Buffer.isBuffer(buf) || buf.length > Math.min(maxFileBytes(), 32 * 1024 * 1024)) {
    return { ok: false, code: "TOO_LARGE" };
  }
  const previous = currentSize(abs);
  if (machineUsage(machineId) - previous + buf.length > machineQuotaBytes()) {
    return { ok: false, code: "QUOTA" };
  }
  ensureParent(abs);
  const tmp = `${abs}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, abs);
  addUsage(machineId, buf.length - previous);
  return { ok: true, size: buf.length, abs };
}

/**
 * Classify a mirror rel path: the main transcript of a session, a file that
 * belongs to a session folder (subagents / workflows), or something else.
 */
function classifyRel(rel) {
  const parts = String(rel || "").split("/");
  if (parts.length === 2 && parts[1].endsWith(".jsonl")) {
    return { kind: "main", project: parts[0], sessionId: parts[1].slice(0, -".jsonl".length) };
  }
  if (parts.length >= 3) return { kind: "session-file", project: parts[0], sessionId: parts[1] };
  return { kind: "other" };
}

/** Forget cached usage (tests, or after a machine's mirror was removed). */
function resetUsage(machineId) {
  if (machineId) usage.delete(machineId);
  else usage.clear();
}

module.exports = {
  appendChunk,
  machineUsage,
  resetUsage,
  classifyRel,
  isValidMachineId,
  machineDir,
  mapOriginToMirror,
  mirrorPath,
  mirrorProjectsDir,
  normalizeRelPath,
  putFile,
  relFromMirror,
};
