/**
 * @file GET /api/analytics reads its aggregates in the read-only query worker
 * (off the HTTP thread, which a multi-second scan used to stall) and returns
 * exactly what an inline read of the same database returns, with and without
 * a data scope.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-analytics-worker-"));
process.env.DASHBOARD_DB_PATH = path.join(ROOT, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(ROOT, "data");
process.env.CLAUDE_HOME = path.join(ROOT, "claude");
process.env.DASHBOARD_LIVENESS_PROBE = "0";

const { db, readAnalytics } = require("../db");
const { analyticsRows } = require("../lib/analytics-query");

before(() => {
  const now = new Date().toISOString();
  db.prepare("INSERT INTO machines (id, hostname) VALUES ('m1', 'alpha')").run();
  const session = db.prepare(
    `INSERT INTO sessions (id, name, status, cwd, started_at, updated_at, machine_id)
     VALUES (?, ?, 'completed', '/w', ?, ?, ?)`
  );
  const agent = db.prepare(
    `INSERT INTO agents (id, session_id, name, type, subagent_type, status, started_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'completed', ?, ?)`
  );
  const event = db.prepare(
    `INSERT INTO events (session_id, agent_id, event_type, tool_name, summary, created_at)
     VALUES (?, ?, ?, ?, 'x', ?)`
  );
  const tokens = db.prepare(
    `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens) VALUES (?, 'claude-opus-5-5', ?, ?)`
  );
  for (const [id, machine] of [
    ["s-host", null],
    ["s-m1", "m1"],
  ]) {
    session.run(id, id, now, now, machine);
    agent.run(`${id}-main`, id, "Main", "main", null, now, now);
    agent.run(`${id}-sub`, id, "Sub", "subagent", "reviewer", now, now);
    for (const tool of ["Read", "Edit", "Read"])
      event.run(id, `${id}-main`, "PostToolUse", tool, now);
    tokens.run(id, 100, 50);
  }
});

after(() => {
  db.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

describe("analytics read in the query worker", () => {
  for (const [label, scope] of [
    ["unscoped", {}],
    ["one machine", { sources: ["machine:m1"] }],
    ["dashboard host", { sources: ["local"], providers: ["claude", "cursor"] }],
  ]) {
    it(`matches an inline read (${label})`, async () => {
      const query = { sources: null, providers: null, tzModifier: "+0 minutes", ...scope };
      const viaWorker = await readAnalytics(query);
      const inline = db.transaction(() => analyticsRows(db, query))();
      assert.deepEqual(viaWorker, inline);
      assert.ok(viaWorker.toolUsage.length > 0);
    });
  }
});
