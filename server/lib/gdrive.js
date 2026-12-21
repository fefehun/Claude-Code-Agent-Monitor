/**
 * @file Google Drive storage for the dashboard's growing data, through an
 * rclone sidecar container (`gdrive` service in the deployment compose file).
 * The sidecar FUSE-mounts the Drive folder (read access with a bounded VFS
 * cache, seen by the dashboard at DASHBOARD_GDRIVE_MOUNT) and exposes the
 * rclone remote-control API on the private compose network
 * (DASHBOARD_GDRIVE_RC_URL, basic auth). Writes never go through the mount:
 * files are copied with `operations/copyfile` and then verified against the
 * Drive object's size and MD5 (`operations/stat`), so the caller deletes a
 * local copy only after Drive provably holds it. Disabled unless
 * DASHBOARD_GDRIVE_RC_URL is set.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { getDataDir } = require("./claude-home");

const MARKER = ".ccam-gdrive";

const state = {
  lastUploadAt: null,
  lastError: null,
  lastErrorAt: null,
  uploads: 0,
  failures: 0,
};

function readSecretFile(envName) {
  const file = process.env[envName];
  if (!file) return "";
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

function config() {
  return {
    url: (process.env.DASHBOARD_GDRIVE_RC_URL || "").replace(/\/+$/, ""),
    user: process.env.DASHBOARD_GDRIVE_RC_USER || "ccam",
    pass: process.env.DASHBOARD_GDRIVE_RC_PASS || readSecretFile("DASHBOARD_GDRIVE_RC_PASS_FILE"),
    remote: process.env.DASHBOARD_GDRIVE_REMOTE || "gdrive:",
    mount: process.env.DASHBOARD_GDRIVE_MOUNT || "",
    // How the rclone container sees this dashboard's DASHBOARD_DATA_DIR.
    dataDir: process.env.DASHBOARD_GDRIVE_DATA_DIR || "/data",
  };
}

/** True when the dashboard is configured to use Google Drive. */
function isEnabled() {
  return !!config().url;
}

function recordError(err) {
  state.lastError = err && err.message ? err.message : String(err);
  state.lastErrorAt = new Date().toISOString();
}

/** Call an rclone rc command. Rejects on HTTP or rclone errors. */
async function rc(command, params = {}, { timeoutMs = 120_000 } = {}) {
  const c = config();
  if (!c.url)
    throw Object.assign(new Error("Google Drive is not configured"), { code: "ENOGDRIVE" });
  const res = await fetch(`${c.url}/${command}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${c.user}:${c.pass}`).toString("base64")}`,
    },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { error: text };
  }
  if (!res.ok) {
    throw Object.assign(new Error(body.error || `rclone rc ${command}: HTTP ${res.status}`), {
      code: "EGDRIVE",
      status: res.status,
    });
  }
  return body;
}

/** Wait for an rclone job; throws when it failed or exceeds `timeoutMs`. */
async function waitForJob(jobid, { timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  for (let delay = 100; ; delay = Math.min(delay * 2, 5000)) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    const job = await rc("job/status", { jobid });
    if (job.finished) {
      if (job.success) return job.output || {};
      throw Object.assign(new Error(job.error || "rclone job failed"), { code: "EGDRIVE" });
    }
    if (Date.now() > deadline) {
      await rc("job/stop", { jobid }).catch(() => {});
      throw Object.assign(new Error("rclone job timed out"), { code: "EGDRIVE" });
    }
  }
}

/**
 * Run a long rclone command as a background job. A plain call holds one HTTP
 * request open, which Node's fetch gives up after 5 minutes without a response
 * and rclone then cancels the upload.
 */
async function rcJob(command, params, opts) {
  const { jobid } = await rc(command, { ...params, _async: true });
  return waitForJob(jobid, opts);
}

function md5File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("md5");
    fs.createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}

/** Path of a local file as the rclone container sees it (relative to its data dir). */
function rcloneRelative(localAbs) {
  const dataDir = path.resolve(getDataDir());
  const abs = path.resolve(localAbs);
  if (!abs.startsWith(dataDir + path.sep)) return null;
  return abs
    .slice(dataDir.length + 1)
    .split(path.sep)
    .join("/");
}

/** Size and MD5 of a Drive object, or null when it does not exist. */
async function remoteStat(remotePath) {
  const res = await rc("operations/stat", {
    fs: config().remote,
    remote: remotePath,
    opt: { showHash: true, hashTypes: ["md5"] },
  });
  const item = res && res.item;
  if (!item) return null;
  const md5 = item.Hashes && (item.Hashes.md5 || item.Hashes.MD5);
  return { size: item.Size, md5: md5 ? String(md5).toLowerCase() : null };
}

/**
 * Copy a file below the data dir to `remotePath` on Drive and verify size
 * and MD5. Resolves true only when Drive holds an identical copy.
 */
async function uploadVerified(localAbs, remotePath) {
  const rel = rcloneRelative(localAbs);
  if (!rel) throw new Error(`not below the data dir: ${localAbs}`);
  const c = config();
  try {
    const st = fs.statSync(localAbs);
    const localMd5 = await md5File(localAbs);
    const existing = await remoteStat(remotePath).catch(() => null);
    if (!(existing && existing.size === st.size && existing.md5 === localMd5)) {
      await rcJob(
        "operations/copyfile",
        { srcFs: c.dataDir, srcRemote: rel, dstFs: c.remote, dstRemote: remotePath },
        { timeoutMs: 6 * 3600_000 }
      );
    }
    const remote = await remoteStat(remotePath);
    const ok = !!remote && remote.size === st.size && remote.md5 === localMd5;
    if (ok) {
      state.uploads++;
      state.lastUploadAt = new Date().toISOString();
      // Make the read mount see the new file now instead of after its
      // directory-cache time; otherwise a just-archived session looks missing.
      await rc("vfs/forget", { dir: path.posix.dirname(remotePath) }).catch(() => {});
    } else {
      state.failures++;
      recordError(new Error(`verification failed for ${remotePath}`));
    }
    return ok;
  } catch (err) {
    state.failures++;
    recordError(err);
    return false;
  }
}

/** Delete a Drive file (missing is fine). */
async function deleteRemote(remotePath) {
  try {
    await rc("operations/deletefile", { fs: config().remote, remote: remotePath });
  } catch (err) {
    if (!/not found|doesn't exist|object not found/i.test(err.message)) throw err;
  }
}

/** Delete a Drive folder recursively (missing is fine). */
async function purgeRemote(remotePath) {
  try {
    await rc("operations/purge", { fs: config().remote, remote: remotePath });
  } catch (err) {
    if (!/not found|doesn't exist|directory not found/i.test(err.message)) throw err;
  }
}

/** Entries of a Drive folder (`[{ Name, IsDir, Size, ModTime }]`). */
async function listRemote(remotePath) {
  const res = await rc("operations/list", { fs: config().remote, remote: remotePath });
  return Array.isArray(res.list) ? res.list : [];
}

/** The unfinished rclone job of a group, or null. */
async function runningJob(group) {
  const { jobids } = await rc("job/list");
  for (const jobid of Array.isArray(jobids) ? jobids : []) {
    // A finished job may expire between the two calls.
    const job = await rc("job/status", { jobid }).catch(() => null);
    if (job && job.group === group && !job.finished) return jobid;
  }
  return null;
}

/**
 * Copy a folder of the rclone container (e.g. deploy backups) to Drive, no
 * deletes; `*.partial` files are still being written and skipped. The copy
 * outlives this process, and Drive allows two files of one name, so a copy that
 * still runs from before a restart is awaited instead of started again.
 */
async function copyDir(srcFs, remotePath) {
  const group = `env-${remotePath}`;
  const opts = { timeoutMs: 24 * 3600_000 };
  const running = await runningJob(group);
  if (running !== null) return waitForJob(running, opts);
  return rcJob(
    "sync/copy",
    {
      srcFs,
      dstFs: `${config().remote}${remotePath}`,
      createEmptySrcDirs: false,
      _filter: { ExcludeRule: ["*.partial"] },
      _group: group,
    },
    opts
  );
}

/** Path of a Drive object through the read mount, or null without a mount. */
function mountPath(remotePath) {
  const { mount } = config();
  return mount ? path.join(mount, ...String(remotePath).split("/")) : null;
}

/** True when the Drive folder is actually mounted (marker visible through it). */
function isMounted() {
  const marker = mountPath(MARKER);
  return !!marker && fs.existsSync(marker);
}

/** Create the folder layout and the mount marker (idempotent). */
async function ensureLayout() {
  const c = config();
  for (const dir of ["archive", "db-backups", "backups"]) {
    await rc("operations/mkdir", { fs: c.remote, remote: dir });
  }
  fs.mkdirSync(getDataDir(), { recursive: true });
  const tmp = path.join(getDataDir(), `${MARKER}.tmp`);
  fs.writeFileSync(tmp, `Claude Code Agent Monitor storage (${new Date().toISOString()})\n`);
  try {
    await uploadVerified(tmp, MARKER);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Connection status for the Settings UI. */
async function status() {
  if (!isEnabled()) return { enabled: false };
  let connected = false;
  let error = null;
  try {
    await rc("operations/about", { fs: config().remote }, { timeoutMs: 15_000 });
    connected = true;
  } catch (err) {
    error = err.message;
  }
  return {
    enabled: true,
    connected,
    mounted: isMounted(),
    error: error || null,
    last_upload_at: state.lastUploadAt,
    last_error: state.lastError,
    last_error_at: state.lastErrorAt,
    uploads: state.uploads,
    failures: state.failures,
  };
}

module.exports = {
  copyDir,
  deleteRemote,
  ensureLayout,
  isEnabled,
  isMounted,
  listRemote,
  mountPath,
  purgeRemote,
  rc,
  remoteStat,
  status,
  uploadVerified,
};
