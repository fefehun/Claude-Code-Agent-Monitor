/**
 * @file Adds sessions a machine reports as running but the dashboard has never
 * seen. A session normally appears with its first hook event, so one that has
 * only been waiting since the extension was installed would stay invisible.
 * Its mirrored transcript is imported alone (no full history sync); without a
 * mirror copy the machine is asked to upload it first.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");
const dbModule = require("../db");
const mirror = require("./machine-mirror");

/** A transcript written to more recently may still be uploading. */
const QUIET_MS = 30_000;
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

/** Machines with an import in progress. */
const busy = new Set();
/** `machine:session` → transcript size already tried (e.g. it has no messages yet). */
const tried = new Map();

/** Mirrored main transcript of a session, or null. */
function mirroredTranscript(machineId, sessionId) {
  const root = mirror.mirrorProjectsDir(machineId);
  let projects = [];
  try {
    projects = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const abs = path.join(root, project.name, `${sessionId}.jsonl`);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

/**
 * Import the unknown ones of a machine's running sessions. `requestSync` asks
 * the machine to upload a session. Resolves to the imported session ids.
 */
async function importUnknownSessions(machineId, sessionIds, { requestSync, now = Date.now() }) {
  if (busy.has(machineId)) return [];
  busy.add(machineId);
  const imported = [];
  try {
    for (const id of sessionIds) {
      if (!SESSION_ID_RE.test(id) || dbModule.stmts.getSession.get(id)) continue;
      const abs = mirroredTranscript(machineId, id);
      if (!abs) {
        requestSync(machineId, id);
        continue;
      }
      const { size, mtimeMs } = fs.statSync(abs);
      const key = `${machineId}:${id}`;
      if (now - mtimeMs < QUIET_MS || tried.get(key) === size) continue;
      tried.set(key, size);
      const { importFromDirectory } = require("../../scripts/import-history");
      await importFromDirectory(dbModule, path.dirname(abs), {
        snapshots: false,
        isExcludedSession: (other) => other !== id,
      });
      const session = dbModule.stmts.getSession.get(id);
      // A hook may have created it meanwhile, for this machine or another one.
      if (!session || (session.machine_id && session.machine_id !== machineId)) continue;
      dbModule.stmts.setSessionMachine.run(machineId, id);
      if (!session.transcript_path || !fs.existsSync(session.transcript_path)) {
        dbModule.stmts.replaceSessionTranscriptPath.run(abs, id);
      }
      tried.delete(key);
      imported.push(id);
    }
  } finally {
    busy.delete(machineId);
  }
  return imported;
}

module.exports = { importUnknownSessions };
