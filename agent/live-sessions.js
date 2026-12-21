/**
 * @file Claude Code's own registry of running sessions,
 * `<claude dir>/sessions/<pid>.json` (id, name, status). An entry counts only
 * while its process lives and, where the start time can be read (Linux), is
 * still the same process: files of crashed sessions stay behind and pids are
 * reused. Shared by the machine agent (census) and the extension's messages to
 * running sessions.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

/** `{ ppid, start }` of a process, or null when it is gone (or unsupported). */
function processInfo(pid) {
  if (process.platform === "linux") {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return { ppid: Number(fields[1]), start: fields[19] };
    } catch {
      return null;
    }
  }
  if (process.platform === "darwin") {
    try {
      const out = execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" });
      return { ppid: Number(out.trim()), start: null };
    } catch {
      return null;
    }
  }
  return null;
}

/** Registry entries of live processes; `sessionId` null returns every session. */
function liveSessions(claudeDirs, sessionId = null, info = processInfo) {
  const found = new Map();
  for (const dir of claudeDirs) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(dir, "sessions"));
    } catch {
      continue;
    }
    for (const file of files) {
      if (!/^\d+\.json$/.test(file)) continue;
      let entry;
      try {
        entry = JSON.parse(fs.readFileSync(path.join(dir, "sessions", file), "utf8"));
      } catch {
        continue;
      }
      if (!entry || typeof entry.sessionId !== "string" || !Number.isInteger(entry.pid)) continue;
      if (sessionId !== null && entry.sessionId !== sessionId) continue;
      const proc = info(entry.pid);
      if (!proc) continue;
      // A recycled pid is another process.
      if (proc.start && entry.procStart && String(entry.procStart) !== proc.start) continue;
      found.set(entry.pid, entry);
    }
  }
  return [...found.values()];
}

/** Sessions provably running now, `[{ id, status }]`; Linux only (see the file overview). */
function runningSessions(claudeDirs, info = processInfo) {
  if (process.platform !== "linux") return [];
  const byId = new Map();
  for (const entry of liveSessions(claudeDirs, null, info)) {
    if (!entry.procStart) continue;
    const status = typeof entry.status === "string" ? entry.status : null;
    if (byId.get(entry.sessionId)?.status !== "busy") {
      byId.set(entry.sessionId, { id: entry.sessionId, status });
    }
  }
  return [...byId.values()];
}

module.exports = { liveSessions, processInfo, runningSessions };
