/**
 * @file Local-machine helpers behind the Run page: working-directory
 * validation and the `@` file autocomplete walk. Shared by routes/run.js (the
 * dashboard host) and the CCAM agent (agent/handlers.js), which answers the
 * same requests for a remote machine.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");

function isExistingDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function cwdError(message) {
  const e = new Error(message);
  e.code = "EBADCWD";
  return e;
}

/** Resolve a requested cwd to an existing absolute directory (realpath). */
function sanitiseCwd(input, fallback = process.cwd()) {
  if (input == null || input === "") return fallback;
  if (typeof input !== "string") throw cwdError("cwd must be a string");
  if (!path.isAbsolute(input)) throw cwdError("cwd must be an absolute path");
  const resolved = path.resolve(input);
  if (!isExistingDir(resolved)) throw cwdError(`cwd does not exist: ${resolved}`);
  try {
    return fs.realpathSync(resolved);
  } catch {
    throw cwdError(`cwd is not readable: ${resolved}`);
  }
}

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  ".next",
  ".cache",
  ".vite",
  "coverage",
  ".turbo",
  "target",
  ".venv",
  "__pycache__",
]);
const MAX_RESULTS = 40;
const MAX_VISITED = 5000;

/**
 * Up to 40 paths under `cwd` (relative, `/`-separated) whose path contains
 * `q` case-insensitively, shortest first. Skips dot-dirs and build output.
 */
function listFiles(cwd, q = "") {
  const needle = typeof q === "string" ? q.toLowerCase() : "";
  const results = [];
  let visited = 0;
  const walk = (dir, rel) => {
    if (results.length >= MAX_RESULTS || visited >= MAX_VISITED) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (results.length >= MAX_RESULTS || visited >= MAX_VISITED) return;
      visited++;
      if (ent.name.startsWith(".") && ent.name !== ".env" && ent.name !== ".gitignore") continue;
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        walk(path.join(dir, ent.name), rel ? `${rel}/${ent.name}` : ent.name);
      } else if (ent.isFile()) {
        const relPath = rel ? `${rel}/${ent.name}` : ent.name;
        if (!needle || relPath.toLowerCase().includes(needle)) results.push(relPath);
      }
    }
  };
  walk(cwd, "");
  results.sort((a, b) => a.length - b.length || a.localeCompare(b));
  return results.slice(0, MAX_RESULTS);
}

/** Whether a CLI binary is on PATH (no invocation). */
function findBinary(binary) {
  const which = require("node:child_process").spawnSync(
    process.platform === "win32" ? "where" : "which",
    [binary],
    { encoding: "utf8" }
  );
  const stdout = (which.stdout || "").trim().split(/\r?\n/)[0] || "";
  return { found: which.status === 0 && stdout.length > 0, path: stdout || null };
}

module.exports = { findBinary, isExistingDir, listFiles, sanitiseCwd };
