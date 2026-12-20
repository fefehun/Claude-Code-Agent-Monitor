/**
 * @file Storage management for the CCAM machine mirrors
 * (`<dataDir>/machines/<id>/projects`). The mirror is a cache of the machines'
 * Claude Code transcripts, not the archive: originals stay on the machines and
 * nothing here ever touches them. This module
 *
 *  - resolves the storage policy: environment defaults < global settings
 *    (`mirror_storage_settings`, edited in Settings › Machines) < per-machine
 *    overrides (`machines.storage_overrides`);
 *  - archives closed sessions into the durable transcript snapshot store
 *    (compressed `.jsonl.gz`, read by the Conversation tab like any snapshot)
 *    and then frees their mirror files;
 *  - without the archive, frees closed sessions' mirror files after the
 *    retention period, and expires archives after their own retention;
 *  - keeps per-machine and total mirror quotas by evicting the oldest closed
 *    sessions (or refusing uploads, when the policy says so);
 *  - remembers freed files (`evicted.json`) so a reconnecting agent does not
 *    re-upload them, and restores a file from the archive when its session is
 *    resumed and grows again.
 *
 * With Google Drive configured (gdrive.js), archives are uploaded and
 * verified (size + MD5) before any local copy is deleted, read back through
 * the Drive mount, expired on Drive, and the SQLite database is backed up to
 * Drive on a schedule. A free-disk floor (`min_free_disk_gb`) archives and
 * uploads early and, as a last resort, pauses agent uploads (agents keep their
 * data and resume) so this host's disk never fills.
 *
 * Active sessions are never archived or evicted.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");
const { db } = require("../db");
const { getMachinesDir, getTranscriptSnapshotDir } = require("./claude-home");
const store = require("./snapshot-store");
const gdrive = require("./gdrive");

const GB = 1024 * 1024 * 1024;

/** Every tunable, with its env variable, type, and default. */
const FIELDS = {
  archive_enabled: { env: "DASHBOARD_MIRROR_ARCHIVE", type: "bool", default: true },
  archive_after_hours: {
    env: "DASHBOARD_MIRROR_ARCHIVE_AFTER_HOURS",
    type: "num",
    default: 24,
    min: 0,
  },
  archive_retention_days: {
    env: "DASHBOARD_MIRROR_ARCHIVE_RETENTION_DAYS",
    type: "num",
    default: 0,
    min: 0,
  },
  mirror_retention_days: {
    env: "DASHBOARD_MIRROR_RETENTION_DAYS",
    type: "num",
    default: 7,
    min: 0,
  },
  machine_quota_gb: { env: "DASHBOARD_AGENT_MAX_MACHINE_GB", type: "num", default: 20, min: 0 },
  total_quota_gb: { env: "DASHBOARD_AGENT_MAX_TOTAL_GB", type: "num", default: 100, min: 0 },
  quota_action: {
    env: "DASHBOARD_MIRROR_QUOTA_ACTION",
    type: "enum",
    values: ["evict", "stop"],
    default: "evict",
  },
  refetch_on_demand: { env: "DASHBOARD_MIRROR_REFETCH", type: "bool", default: true },
  max_file_mb: { env: "DASHBOARD_AGENT_MAX_FILE_MB", type: "num", default: 512, min: 1 },
  sweep_minutes: { env: "DASHBOARD_MIRROR_SWEEP_MINUTES", type: "num", default: 60, min: 1 },
  min_free_disk_gb: { env: "DASHBOARD_MIN_FREE_DISK_GB", type: "num", default: 20, min: 0 },
  db_backup_hours: { env: "DASHBOARD_DB_BACKUP_HOURS", type: "num", default: 24, min: 0 },
  db_backup_retention_days: {
    env: "DASHBOARD_DB_BACKUP_RETENTION_DAYS",
    type: "num",
    default: 30,
    min: 0,
  },
};

/** Settings a single machine may override (the rest are server-wide). */
const MACHINE_FIELDS = [
  "archive_enabled",
  "archive_after_hours",
  "archive_retention_days",
  "mirror_retention_days",
  "machine_quota_gb",
  "quota_action",
  "refetch_on_demand",
];

db.exec(`
  CREATE TABLE IF NOT EXISTS mirror_storage_state (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  CREATE TABLE IF NOT EXISTS mirror_storage_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    settings TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);
try {
  db.prepare("SELECT storage_overrides FROM machines LIMIT 1").get();
} catch {
  db.prepare("ALTER TABLE machines ADD COLUMN storage_overrides TEXT").run();
}

function coerce(field, value) {
  const spec = FIELDS[field];
  if (value === undefined || value === null || value === "") return undefined;
  if (spec.type === "bool") {
    if (typeof value === "boolean") return value;
    const s = String(value).trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(s)) return true;
    if (["0", "false", "no", "off"].includes(s)) return false;
    return undefined;
  }
  if (spec.type === "num") {
    const n = Number(value);
    if (!Number.isFinite(n) || n < (spec.min ?? -Infinity)) return undefined;
    return n;
  }
  return spec.values.includes(String(value)) ? String(value) : undefined;
}

/** Validate a partial settings object; throws with `code = EBADREQ` on errors. */
function validatePatch(patch, allowed = Object.keys(FIELDS)) {
  const out = {};
  for (const [key, value] of Object.entries(patch || {})) {
    if (!allowed.includes(key)) {
      const err = new Error(`unknown storage setting: ${key}`);
      err.code = "EBADREQ";
      throw err;
    }
    if (value === null) {
      out[key] = null; // remove an override / fall back to the default
      continue;
    }
    const v = coerce(key, value);
    if (v === undefined) {
      const err = new Error(`invalid value for ${key}`);
      err.code = "EBADREQ";
      throw err;
    }
    out[key] = v;
  }
  return out;
}

function envDefaults() {
  const out = {};
  for (const [key, spec] of Object.entries(FIELDS)) {
    const v = coerce(key, process.env[spec.env]);
    out[key] = v === undefined ? spec.default : v;
  }
  return out;
}

function parse(text) {
  try {
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function storedGlobal() {
  const row = db.prepare("SELECT settings FROM mirror_storage_settings WHERE id = 1").get();
  return row ? parse(row.settings) : {};
}

/** Server-wide policy: env defaults overlaid with the saved global settings. */
function getGlobalSettings() {
  const base = envDefaults();
  for (const [key, value] of Object.entries(storedGlobal())) {
    const v = coerce(key, value);
    if (FIELDS[key] && v !== undefined) base[key] = v;
  }
  return base;
}

/** Save global settings (`null` resets a field to its env default). */
function updateGlobalSettings(patch) {
  const clean = validatePatch(patch);
  const next = { ...storedGlobal() };
  for (const [key, value] of Object.entries(clean)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  db.prepare(
    `INSERT INTO mirror_storage_settings (id, settings) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET settings = excluded.settings,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  ).run(JSON.stringify(next));
  return getGlobalSettings();
}

function machineOverrides(machineId) {
  const row = db.prepare("SELECT storage_overrides FROM machines WHERE id = ?").get(machineId);
  return row ? parse(row.storage_overrides) : {};
}

/** Save per-machine overrides (`null` removes one). Returns the overrides. */
function updateMachineOverrides(machineId, patch) {
  const clean = validatePatch(patch, MACHINE_FIELDS);
  const next = { ...machineOverrides(machineId) };
  for (const [key, value] of Object.entries(clean)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  db.prepare("UPDATE machines SET storage_overrides = ? WHERE id = ?").run(
    Object.keys(next).length ? JSON.stringify(next) : null,
    machineId
  );
  return next;
}

/** Effective policy for one machine. */
function getEffectiveSettings(machineId) {
  const out = getGlobalSettings();
  if (!machineId) return out;
  for (const [key, value] of Object.entries(machineOverrides(machineId))) {
    const v = coerce(key, value);
    if (MACHINE_FIELDS.includes(key) && v !== undefined) out[key] = v;
  }
  return out;
}

function getState(key) {
  const row = db.prepare("SELECT value FROM mirror_storage_state WHERE key = ?").get(key);
  return row ? row.value : null;
}

function setState(key, value) {
  db.prepare(
    `INSERT INTO mirror_storage_state (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

// ── Disk ──────────────────────────────────────────────────────────────────

let diskCache = { at: 0, value: null };
/** Free and total bytes of the data dir's filesystem (cached 5 s). */
function diskInfo() {
  const now = Date.now();
  if (diskCache.value && now - diskCache.at < 5000) return diskCache.value;
  let value = null;
  try {
    const st = fs.statfsSync(require("./claude-home").getDataDir());
    value = { free_bytes: st.bavail * st.bsize, total_bytes: st.blocks * st.bsize };
  } catch {
    value = null;
  }
  diskCache = { at: now, value };
  return value;
}

/** True when writing `incoming` bytes would cross the free-disk floor. */
function belowDiskFloor(incoming = 0) {
  const floor = getGlobalSettings().min_free_disk_gb;
  if (!(floor > 0)) return false;
  const disk = diskInfo();
  return !!disk && disk.free_bytes - incoming < floor * GB;
}

// ── Mirror files ──────────────────────────────────────────────────────────

function machineRoot(machineId) {
  return path.join(getMachinesDir(), machineId);
}

function projectsRoot(machineId) {
  return path.join(machineRoot(machineId), "projects");
}

function walkFiles(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else if (ent.isFile()) out.push(p);
  }
  return out;
}

function fileSize(p) {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}

function mtimeMs(p) {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

/** Mirror files of one session: `{ main, files: [abs...] }` (main may be null). */
function sessionMirrorFiles(machineId, sessionId) {
  const root = projectsRoot(machineId);
  const files = [];
  let main = null;
  let projects = [];
  try {
    projects = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return { main, files };
  }
  for (const project of projects) {
    const m = path.join(root, project.name, `${sessionId}.jsonl`);
    if (fs.existsSync(m)) {
      main = main || m;
      files.push(m);
    }
    walkFiles(path.join(root, project.name, sessionId), files);
  }
  return { main, files };
}

// ── Evicted-file manifest ─────────────────────────────────────────────────

function manifestPath(machineId) {
  return path.join(machineRoot(machineId), "evicted.json");
}

function readManifest(machineId) {
  try {
    const v = JSON.parse(fs.readFileSync(manifestPath(machineId), "utf8"));
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

function writeManifest(machineId, manifest) {
  const file = manifestPath(machineId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest));
  fs.renameSync(tmp, file);
}

/** Size a freed mirror file had, or null. */
function evictedSize(machineId, rel) {
  const v = readManifest(machineId)[rel];
  return Number.isSafeInteger(v) ? v : null;
}

function forgetEvicted(machineId, rel) {
  const manifest = readManifest(machineId);
  if (!(rel in manifest)) return;
  delete manifest[rel];
  writeManifest(machineId, manifest);
}

// ── Archive (durable snapshot store) ──────────────────────────────────────

/** Snapshot-store path (relative to the snapshot root) of a mirror rel path. */
function archiveRelFor(rel) {
  const parts = String(rel).split("/");
  if (parts.length === 2 && parts[1].endsWith(".jsonl")) return parts[1];
  const last = parts[parts.length - 1];
  // Subagent transcripts plus their `.meta.json` (names/types in the picker).
  if (
    parts.length >= 4 &&
    parts[2] === "subagents" &&
    (last.endsWith(".jsonl") || last.endsWith(".meta.json"))
  ) {
    return path.join(parts[1], ...parts.slice(2));
  }
  return null;
}

/** Drive path of an archive file of a machine session. */
function remoteArchivePath(machineId, archiveRel) {
  return `archive/${machineId}/${String(archiveRel).split(path.sep).join("/")}`;
}

/**
 * Path of a session archive file readable through the Drive mount (gzip or
 * plain), or null. `archiveRel` is relative to the snapshot root.
 */
function mountedArchiveFile(machineId, archiveRel) {
  if (!gdrive.isEnabled()) return null;
  const base = gdrive.mountPath(remoteArchivePath(machineId, archiveRel));
  if (!base) return null;
  for (const candidate of [`${base}${store.GZ_SUFFIX}`, base]) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* not there */
    }
  }
  return null;
}

/** Local snapshot files (relative to the snapshot root) of one session. */
function localArchiveFiles(sessionId) {
  const root = getTranscriptSnapshotDir();
  const out = [];
  for (const name of [`${sessionId}.jsonl`, `${sessionId}.jsonl${store.GZ_SUFFIX}`]) {
    if (fs.existsSync(path.join(root, name))) out.push(name);
  }
  for (const abs of walkFiles(path.join(root, sessionId))) {
    out.push(path.relative(root, abs));
  }
  return out;
}

/**
 * Move a session's local archive to Drive: compress plain files, upload each
 * file, verify it, and delete the local copy only after verification.
 * Returns true when nothing of the session's archive is left only locally.
 */
async function uploadSessionArchive(machineId, sessionId) {
  if (!gdrive.isEnabled()) return false;
  const root = getTranscriptSnapshotDir();
  let complete = true;
  for (const rel of localArchiveFiles(sessionId)) {
    let abs = path.join(root, rel);
    if (abs.endsWith(".jsonl")) {
      const c = await store.compressSnapshotFile(abs);
      if (!c.ok) {
        complete = false;
        continue;
      }
      abs = `${abs}${store.GZ_SUFFIX}`;
    }
    const remote = remoteArchivePath(machineId, path.relative(root, abs));
    if (await gdrive.uploadVerified(abs, remote)) {
      fs.rmSync(abs, { force: true });
    } else {
      complete = false;
    }
  }
  // Drop empty local session folders.
  try {
    for (const dir of [path.join(root, sessionId, "subagents"), path.join(root, sessionId)]) {
      fs.rmSync(dir, { recursive: false, force: true });
    }
  } catch {
    /* not empty / not there */
  }
  return complete;
}

/**
 * Copy one session's mirror transcripts into the snapshot store and compress
 * them. Returns true when every transcript of the session is archived.
 */
async function archiveSession(machineId, sessionId, files) {
  const root = getTranscriptSnapshotDir();
  const projects = projectsRoot(machineId);
  let complete = true;
  for (const abs of files) {
    const rel = path.relative(projects, abs).split(path.sep).join("/");
    const archiveRel = archiveRelFor(rel);
    if (!archiveRel) continue; // meta / workflow files: derived data is in the DB
    const res = store.writeSnapshot({ root, sessionId, source: abs, relPath: archiveRel });
    const target = path.join(root, archiveRel);
    if (!archiveRel.endsWith(".jsonl")) {
      if (!fs.existsSync(target)) complete = false;
      continue; // metadata stays plain
    }
    if (fs.existsSync(target)) {
      const c = await store.compressSnapshotFile(target);
      if (!c.ok && c.reason !== "not-a-file") complete = false;
    } else if (!fs.existsSync(`${target}${store.GZ_SUFFIX}`)) {
      complete = false;
    }
    if (res.reason && res.reason.startsWith("error")) complete = false;
  }
  return complete;
}

/**
 * A resumed session grew after its mirror file was freed: put the archived
 * bytes back so the agent can keep appending. Returns the restored size or
 * null when no matching archive exists.
 */
function restoreFromArchive(machineId, rel, abs, expectedSize) {
  const archiveRel = archiveRelFor(rel);
  if (!archiveRel) return null;
  const base = path.join(getTranscriptSnapshotDir(), archiveRel);
  try {
    let buf = null;
    const remote = mountedArchiveFile(machineId, archiveRel);
    if (fs.existsSync(base)) buf = fs.readFileSync(base);
    else if (fs.existsSync(`${base}${store.GZ_SUFFIX}`)) {
      buf = store.readCompressedSync(`${base}${store.GZ_SUFFIX}`, expectedSize + 1);
    } else if (remote) {
      buf = remote.endsWith(store.GZ_SUFFIX)
        ? store.readCompressedSync(remote, expectedSize + 1)
        : fs.readFileSync(remote);
    }
    if (!buf || buf.length !== expectedSize) return null;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    return buf.length;
  } catch {
    return null;
  }
}

// ── Sweep ─────────────────────────────────────────────────────────────────

/** Delete a session's mirror files, remembering their sizes. Returns bytes freed. */
function freeSessionMirror(machineId, files) {
  const projects = projectsRoot(machineId);
  const manifest = readManifest(machineId);
  let freed = 0;
  for (const abs of files) {
    const size = fileSize(abs);
    try {
      fs.unlinkSync(abs);
      freed += size;
      const rel = path.relative(projects, abs).split(path.sep).join("/");
      manifest[rel] = size;
    } catch {
      /* already gone */
    }
  }
  writeManifest(machineId, manifest);
  // Drop now-empty session folders.
  for (const abs of files) {
    let dir = path.dirname(abs);
    while (dir.startsWith(projects + path.sep) && dir !== projects) {
      try {
        fs.rmdirSync(dir);
      } catch {
        break;
      }
      dir = path.dirname(dir);
    }
  }
  try {
    require("./machine-mirror").resetUsage(machineId);
  } catch {
    /* ignore */
  }
  return freed;
}

/** Closed sessions of a machine with their mirror files and idle time. */
function closedSessions(machineId, now = Date.now()) {
  const rows = db
    .prepare(
      `SELECT id, status, ended_at, updated_at FROM sessions
       WHERE machine_id = ? AND status <> 'active'`
    )
    .all(machineId);
  const out = [];
  for (const row of rows) {
    const { main, files } = sessionMirrorFiles(machineId, row.id);
    if (!files.length) continue;
    const lastTouch = Math.max(
      Date.parse(row.ended_at || "") || 0,
      Date.parse(row.updated_at || "") || 0,
      ...files.map(mtimeMs)
    );
    out.push({
      id: row.id,
      main,
      files,
      idleMs: now - lastTouch,
      bytes: files.reduce((n, f) => n + fileSize(f), 0),
    });
  }
  return out.sort((a, b) => b.idleMs - a.idleMs); // oldest first
}

function machineIds() {
  return db
    .prepare("SELECT id FROM machines")
    .all()
    .map((r) => r.id);
}

/** Free one closed session (archiving first when enabled). Returns bytes freed. */
async function releaseSession(machineId, session, settings) {
  if (settings.archive_enabled) {
    const ok = await archiveSession(machineId, session.id, session.files);
    if (!ok) return 0; // never drop the only server copy on a failed archive
    // With Drive, the mirror is freed only once Drive verifiably holds it.
    if (gdrive.isEnabled() && !(await uploadSessionArchive(machineId, session.id))) return 0;
  }
  return freeSessionMirror(machineId, session.files);
}

/** Upload local archives of closed machine sessions that are not on Drive yet. */
async function uploadPendingArchives() {
  if (!gdrive.isEnabled()) return 0;
  const rows = db
    .prepare(
      "SELECT id, machine_id FROM sessions WHERE machine_id IS NOT NULL AND status <> 'active'"
    )
    .all();
  let uploaded = 0;
  for (const row of rows) {
    if (!localArchiveFiles(row.id).length) continue;
    if (await uploadSessionArchive(row.machine_id, row.id)) uploaded++;
  }
  return uploaded;
}

/** Bytes of local archive files of machine sessions still waiting for Drive. */
function pendingArchiveBytes() {
  if (!gdrive.isEnabled()) return 0;
  const root = getTranscriptSnapshotDir();
  const ids = db
    .prepare("SELECT id FROM sessions WHERE machine_id IS NOT NULL")
    .all()
    .map((r) => r.id);
  let bytes = 0;
  for (const id of ids) {
    for (const rel of localArchiveFiles(id)) bytes += fileSize(path.join(root, rel));
  }
  return bytes;
}

// ── Database backups to Drive ─────────────────────────────────────────────

/** Back up the SQLite database to Drive when due; prune old backups. */
async function runDbBackup({ now = Date.now(), force = false } = {}) {
  if (!gdrive.isEnabled()) return null;
  const s = getGlobalSettings();
  if (!(s.db_backup_hours > 0) && !force) return null;
  const last = Date.parse(getState("last_db_backup_at") || "") || 0;
  if (!force && now - last < s.db_backup_hours * 3600_000) return null;
  const zlib = require("node:zlib");
  const { pipeline } = require("node:stream/promises");
  const dir = require("./claude-home").getDataDir();
  const stamp = new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const tmp = path.join(dir, `.db-backup-${process.pid}.db`);
  const gz = `${tmp}.gz`;
  try {
    await db.backup(tmp);
    await pipeline(
      fs.createReadStream(tmp),
      zlib.createGzip({ level: 6 }),
      fs.createWriteStream(gz)
    );
    const ok = await gdrive.uploadVerified(gz, `db-backups/${stamp}/dashboard.db.gz`);
    if (ok) setState("last_db_backup_at", new Date(now).toISOString());
    if (ok && s.db_backup_retention_days > 0) {
      const cutoff = now - s.db_backup_retention_days * 86400_000;
      for (const entry of await gdrive.listRemote("db-backups")) {
        if (!entry.IsDir) continue;
        const when = Date.parse(
          entry.Name.replace(/^(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})$/, "$1T$2:$3:00Z")
        );
        if (Number.isFinite(when) && when < cutoff)
          await gdrive.purgeRemote(`db-backups/${entry.Name}`);
      }
    }
    return ok;
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(gz, { force: true });
  }
}

function mirrorBytes(machineId) {
  return walkFiles(projectsRoot(machineId)).reduce((n, f) => n + fileSize(f), 0);
}

/**
 * One maintenance pass over every machine: age-based archive / release,
 * archive expiry, then quotas. Returns a summary.
 */
async function runSweep({ now = Date.now(), log = console } = {}) {
  const summary = {
    archived: 0,
    released: 0,
    freedBytes: 0,
    expiredArchives: 0,
    uploaded: 0,
    diskPressure: false,
  };
  if (gdrive.isEnabled()) summary.uploaded = await uploadPendingArchives();
  diskCache = { at: 0, value: null };
  // Below the free-disk floor every closed session is released early
  // (archived + verified on Drive first), oldest first.
  const pressure = belowDiskFloor();
  summary.diskPressure = pressure;
  for (const machineId of machineIds()) {
    const s = getEffectiveSettings(machineId);
    for (const session of closedSessions(machineId, now)) {
      const due =
        (pressure && belowDiskFloor()) ||
        (s.archive_enabled
          ? session.idleMs >= s.archive_after_hours * 3600_000
          : s.mirror_retention_days > 0 && session.idleMs >= s.mirror_retention_days * 86400_000);
      if (!due) continue;
      const freed = await releaseSession(machineId, session, s);
      if (freed > 0) {
        summary.freedBytes += freed;
        if (s.archive_enabled) summary.archived++;
        else summary.released++;
      }
    }
    if (s.archive_retention_days > 0) {
      summary.expiredArchives += await expireArchives(machineId, s.archive_retention_days, now);
    }
    summary.freedBytes += await enforceMachineQuota(machineId, 0, now);
  }
  summary.freedBytes += await enforceTotalQuota(0, now);
  try {
    await runDbBackup({ now });
  } catch (err) {
    log.warn?.(`[mirror-storage] database backup failed: ${err.message}`);
  }
  if (gdrive.isEnabled() && process.env.DASHBOARD_GDRIVE_ENV_BACKUPS) {
    try {
      await gdrive.copyDir(process.env.DASHBOARD_GDRIVE_ENV_BACKUPS, "backups");
    } catch (err) {
      log.warn?.(`[mirror-storage] backup folder copy failed: ${err.message}`);
    }
  }
  diskCache = { at: 0, value: null };
  if (summary.archived || summary.released || summary.expiredArchives || summary.uploaded) {
    log.log?.(
      `[mirror-storage] archived ${summary.archived}, released ${summary.released}, ` +
        `expired ${summary.expiredArchives} archive(s), freed ${Math.round(summary.freedBytes / 1048576)} MB`
    );
  }
  return summary;
}

/** Delete archives (local and on Drive) of a machine's closed sessions older than `days`. */
async function expireArchives(machineId, days, now = Date.now()) {
  const cutoff = now - days * 86400_000;
  const rows = db
    .prepare(
      `SELECT id FROM sessions WHERE machine_id = ? AND status <> 'active'
       AND COALESCE(ended_at, updated_at) < ?`
    )
    .all(machineId, new Date(cutoff).toISOString());
  if (!rows.length) return 0;
  const { deleteSnapshotsForSessions } = require("./snapshot-retention");
  const res = deleteSnapshotsForSessions(rows.map((r) => r.id));
  let remote = 0;
  if (gdrive.isEnabled()) {
    for (const r of rows) {
      try {
        await gdrive.deleteRemote(remoteArchivePath(machineId, `${r.id}.jsonl${store.GZ_SUFFIX}`));
        await gdrive.purgeRemote(remoteArchivePath(machineId, r.id));
        remote++;
      } catch {
        /* retried on the next pass */
      }
    }
  }
  return res.files + remote;
}

/**
 * Bring a machine under its quota (plus `incoming` bytes about to be written)
 * by releasing its oldest closed sessions. Returns bytes freed.
 */
async function enforceMachineQuota(machineId, incoming = 0, now = Date.now()) {
  const s = getEffectiveSettings(machineId);
  if (!(s.machine_quota_gb > 0)) return 0;
  const limit = s.machine_quota_gb * GB;
  let used = mirrorBytes(machineId) + incoming;
  if (used <= limit) return 0;
  let freed = 0;
  for (const session of closedSessions(machineId, now)) {
    if (used <= limit) break;
    const f = await releaseSession(machineId, session, s);
    used -= f;
    freed += f;
  }
  return freed;
}

/** Bring all mirrors together under the total quota, oldest closed first. */
async function enforceTotalQuota(incoming = 0, now = Date.now()) {
  const g = getGlobalSettings();
  if (!(g.total_quota_gb > 0)) return 0;
  const limit = g.total_quota_gb * GB;
  const ids = machineIds();
  let used = ids.reduce((n, id) => n + mirrorBytes(id), 0) + incoming;
  if (used <= limit) return 0;
  const candidates = ids
    .flatMap((id) => closedSessions(id, now).map((session) => ({ id, session })))
    .sort((a, b) => b.session.idleMs - a.session.idleMs);
  let freed = 0;
  for (const { id, session } of candidates) {
    if (used <= limit) break;
    const f = await releaseSession(id, session, getEffectiveSettings(id));
    used -= f;
    freed += f;
  }
  return freed;
}

/**
 * Called by the mirror before a write would exceed a quota. With
 * `quota_action = evict` it frees space synchronously-enough for the next
 * retry (archiving runs async; the agent retries on its next tick).
 */
let pressureSweep = null;
function requestSpace(machineId, incoming) {
  if (belowDiskFloor(incoming)) {
    // Free disk first: archive + upload + release closed sessions now.
    if (!pressureSweep) {
      pressureSweep = runSweep()
        .catch(() => {})
        .finally(() => {
          pressureSweep = null;
        });
    }
    return;
  }
  const s = getEffectiveSettings(machineId);
  if (s.quota_action !== "evict") return;
  enforceMachineQuota(machineId, incoming)
    .then(() => enforceTotalQuota(incoming))
    .catch(() => {});
}

/** Release every closed session's mirror of a machine now ("Purge mirror"). */
async function purgeMachineMirror(machineId) {
  const s = getEffectiveSettings(machineId);
  let freed = 0;
  let sessions = 0;
  for (const session of closedSessions(machineId)) {
    const f = await releaseSession(machineId, session, s);
    if (f > 0) {
      freed += f;
      sessions++;
    }
  }
  return { sessions, freedBytes: freed };
}

/** Server-wide storage status for the Settings UI. */
async function storageStatus() {
  return {
    disk: diskInfo(),
    min_free_disk_gb: getGlobalSettings().min_free_disk_gb,
    disk_pressure: belowDiskFloor(),
    pending_upload_bytes: pendingArchiveBytes(),
    last_db_backup_at: getState("last_db_backup_at"),
    gdrive: await gdrive.status(),
  };
}

/** Storage usage of a machine: mirror bytes and archived bytes of its sessions. */
function machineUsage(machineId) {
  const ids = db
    .prepare("SELECT id FROM sessions WHERE machine_id = ?")
    .all(machineId)
    .map((r) => r.id);
  const snapRoot = getTranscriptSnapshotDir();
  let archive = 0;
  for (const id of ids) {
    archive += fileSize(path.join(snapRoot, `${id}.jsonl${store.GZ_SUFFIX}`));
    archive += fileSize(path.join(snapRoot, `${id}.jsonl`));
    archive += walkFiles(path.join(snapRoot, id)).reduce((n, f) => n + fileSize(f), 0);
  }
  return { mirror_bytes: mirrorBytes(machineId), archive_bytes: archive };
}

let timer = null;
/** Start (or restart) the periodic sweep using the current `sweep_minutes`. */
function startMirrorStorageSweep() {
  if (timer) clearTimeout(timer);
  if (gdrive.isEnabled()) {
    gdrive
      .ensureLayout()
      .catch((err) => console.warn(`[mirror-storage] Google Drive: ${err.message}`));
  }
  const schedule = () => {
    const minutes = getGlobalSettings().sweep_minutes;
    timer = setTimeout(() => {
      runSweep()
        .catch((err) => console.warn(`[mirror-storage] sweep failed: ${err.message}`))
        .finally(schedule);
    }, minutes * 60_000);
    timer.unref?.();
  };
  schedule();
}

function stopMirrorStorageSweep() {
  if (timer) clearTimeout(timer);
  timer = null;
}

module.exports = {
  belowDiskFloor,
  diskInfo,
  mountedArchiveFile,
  runDbBackup,
  storageStatus,
  uploadPendingArchives,
  FIELDS,
  MACHINE_FIELDS,
  archiveRelFor,
  archiveSession,
  evictedSize,
  forgetEvicted,
  getEffectiveSettings,
  getGlobalSettings,
  machineOverrides,
  machineUsage,
  purgeMachineMirror,
  requestSpace,
  restoreFromArchive,
  runSweep,
  startMirrorStorageSweep,
  stopMirrorStorageSweep,
  updateGlobalSettings,
  updateMachineOverrides,
};
