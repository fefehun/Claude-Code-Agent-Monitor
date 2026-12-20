/**
 * @file Data-scope filtering by CCAM machine: `?sources=machine:<id>` narrows
 * lists, details, costs, facets, stats and analytics to one machine's
 * sessions, and `local` means the dashboard host's own sessions only.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const http = require("node:http");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-machine-scope-"));
process.env.DASHBOARD_DB_PATH = path.join(ROOT, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(ROOT, "data");
process.env.CLAUDE_HOME = path.join(ROOT, "claude");
process.env.DASHBOARD_REMOTE_SYNC_MS = "0";
process.env.DASHBOARD_LIVENESS_PROBE = "0";

const { createApp, startServer } = require("../index");
const { db } = require("../db");
const { sessionMatchesSources } = require("../lib/source-filter");

let server;
let BASE;

function get(urlPath) {
  return new Promise((resolve, reject) => {
    http
      .get(new URL(urlPath, BASE), (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
      })
      .on("error", reject);
  });
}

const NOW = new Date().toISOString();
function session(id, { source = "local", machine = null } = {}) {
  db.prepare(
    `INSERT INTO sessions (id, name, status, cwd, started_at, updated_at, source, machine_id)
     VALUES (?, ?, 'completed', ?, ?, ?, ?, ?)`
  ).run(id, id, `/w/${id}`, NOW, NOW, source, machine);
  db.prepare(
    `INSERT INTO agents (id, session_id, name, type, status, started_at, updated_at)
     VALUES (?, ?, 'Main', 'main', 'completed', ?, ?)`
  ).run(`${id}-main`, id, NOW, NOW);
  db.prepare(
    `INSERT INTO events (session_id, agent_id, event_type, summary, created_at)
     VALUES (?, ?, 'PreToolUse', 'x', ?)`
  ).run(id, `${id}-main`, NOW);
}

before(async () => {
  server = await startServer(createApp(), 0);
  BASE = `http://127.0.0.1:${server.address().port}`;
  db.prepare("INSERT INTO machines (id, hostname) VALUES ('m1', 'alpha'), ('m2', 'beta')").run();
  session("host-1");
  session("m1-a", { machine: "m1" });
  session("m1-b", { machine: "m1" });
  session("m2-a", { machine: "m2" });
  session("remote-1", { source: "src_x" });
});

after(() => {
  server?.close();
  db.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

const ids = (res) => res.body.sessions.map((s) => s.id).sort();
const q = (sources) => `sources=${encodeURIComponent(sources)}&providers=claude`;

describe("machine data scope", () => {
  it("lists one machine's sessions, the host's own, or a mix", async () => {
    assert.deepEqual(ids(await get(`/api/sessions?${q("machine:m1")}`)), ["m1-a", "m1-b"]);
    assert.deepEqual(ids(await get(`/api/sessions?${q("local")}`)), ["host-1"]);
    assert.deepEqual(ids(await get(`/api/sessions?${q("machine:m2,src_x")}`)), [
      "m2-a",
      "remote-1",
    ]);
    assert.equal((await get("/api/sessions")).body.sessions.length, 5, "no scope = everything");
  });

  it("offers each machine with sessions as a scope option", async () => {
    const { body } = await get("/api/sessions/facets");
    assert.ok(body.sources.includes("machine:m1"));
    assert.ok(body.sources.includes("machine:m2"));
    assert.ok(body.sources.includes("local"));
  });

  it("hides a session outside the scope from detail and cost", async () => {
    assert.equal((await get(`/api/sessions/m1-a?${q("machine:m1")}`)).status, 200);
    assert.equal((await get(`/api/sessions/m1-a?${q("machine:m2")}`)).status, 404);
    assert.equal((await get(`/api/sessions/m1-a?${q("local")}`)).status, 404);
    assert.equal((await get(`/api/pricing/cost/m1-a?${q("machine:m2")}`)).status, 404);
  });

  it("narrows stats, analytics, agents and events", async () => {
    const stats = await get(`/api/stats?${q("machine:m1")}`);
    assert.equal(stats.body.total_sessions, 2);
    const analytics = await get(`/api/analytics?${q("machine:m1")}`);
    assert.equal(analytics.body.overview.total_sessions, 2);
    const agents = await get(`/api/agents?${q("machine:m2")}`);
    assert.deepEqual(
      agents.body.agents.map((a) => a.session_id),
      ["m2-a"]
    );
    const events = await get(`/api/events?${q("machine:m1")}`);
    assert.deepEqual([...new Set(events.body.events.map((e) => e.session_id))].sort(), [
      "m1-a",
      "m1-b",
    ]);
  });

  it("matches single rows the same way", () => {
    assert.equal(sessionMatchesSources({ source: "local", machine_id: "m1" }, ["local"]), false);
    assert.equal(
      sessionMatchesSources({ source: "local", machine_id: "m1" }, ["machine:m1"]),
      true
    );
    assert.equal(sessionMatchesSources({ source: "local", machine_id: null }, ["local"]), true);
    assert.equal(sessionMatchesSources({ source: "src_x" }, ["src_x"]), true);
    assert.equal(sessionMatchesSources({ source: "src_x" }, null), true);
  });
});
