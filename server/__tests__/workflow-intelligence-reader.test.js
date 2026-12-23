/**
 * @file The Workflows page aggregates are computed in a worker with the same
 * result as on the spot, and reused for a while after the data changed.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-wf-reader-"));
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");

const { db } = require("../db");
const { setMaxAgeMs, workflowData } = require("../lib/workflow-intelligence-reader");
const { computeWorkflowData } = require("../lib/workflow-intelligence");

after(() => {
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

let n = 0;
function addSession() {
  const id = `wf-session-${++n}`;
  db.prepare(
    "INSERT INTO sessions (id, name, status, started_at, ended_at) VALUES (?, ?, 'completed', ?, ?)"
  ).run(id, id, "2026-12-01T10:00:00.000Z", "2026-12-01T10:05:00.000Z");
  db.prepare(
    "INSERT INTO agents (id, session_id, name, type, status) VALUES (?, ?, 'main', 'main', 'completed')"
  ).run(`${id}-main`, id);
  for (const tool of ["Read", "Edit", "Bash"]) {
    db.prepare(
      "INSERT INTO events (session_id, agent_id, event_type, tool_name) VALUES (?, ?, 'PreToolUse', ?)"
    ).run(id, `${id}-main`, tool);
  }
}

describe("workflow statistics reader", () => {
  const scope = { status: null, providers: null, sources: null };

  it("computes in a worker exactly what the direct computation gives", async () => {
    addSession();
    assert.deepEqual(await workflowData(scope), computeWorkflowData(db, scope));
  });

  it("reuses the last result for a minute after a change, then catches up", async () => {
    const first = await workflowData(scope);
    addSession();
    assert.equal(await workflowData(scope), first, "served from memory");
    setMaxAgeMs(0);
    const current = await workflowData(scope);
    assert.equal(current.stats.totalSessions, first.stats.totalSessions + 1);
    assert.equal(await workflowData(scope), current, "unchanged data is not recomputed");
  });
});
