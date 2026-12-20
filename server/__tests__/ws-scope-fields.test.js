/**
 * @file Live per-session messages (events, agents) carry the owning session's
 * machine_id, source and provider so clients can apply their data scope (a
 * machine filter) to live updates; a later re-tag of the session wins.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-ws-scope-"));
process.env.DASHBOARD_DB_PATH = path.join(ROOT, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(ROOT, "data");
process.env.CLAUDE_HOME = path.join(ROOT, "claude");

const { db, stmts } = require("../db");
const { withScopeFields } = require("../websocket");

after(() => {
  db.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

describe("live message scope fields", () => {
  it("adds the session's machine, source and provider to events and agents", () => {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO sessions (id, name, status, cwd, started_at, updated_at, machine_id, provider)
       VALUES ('s1', 's1', 'active', '/w', ?, ?, 'm1', 'claude')`
    ).run(now, now);
    const event = withScopeFields("new_event", { session_id: "s1", event_type: "PreToolUse" });
    assert.deepEqual(
      { machine_id: event.machine_id, source: event.source, provider: event.provider },
      { machine_id: "m1", source: "local", provider: "claude" }
    );
    assert.equal(event.event_type, "PreToolUse", "existing fields unchanged");
    const agent = withScopeFields("agent_updated", { id: "a", session_id: "s1" });
    assert.equal(agent.machine_id, "m1");
  });

  it("follows a session update (re-tag) and leaves other messages alone", () => {
    db.prepare("UPDATE sessions SET machine_id = 'm2' WHERE id = 's1'").run();
    withScopeFields("session_updated", stmts.getSession.get("s1"));
    assert.equal(withScopeFields("new_event", { session_id: "s1" }).machine_id, "m2");
    const other = { id: "m1" };
    assert.equal(withScopeFields("machine_updated", other), other);
    assert.deepEqual(withScopeFields("new_event", { session_id: "missing" }), {
      session_id: "missing",
    });
  });
});
