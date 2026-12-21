/**
 * @file GET/POST /api/sessions/:id/input relay to the session's machine agent:
 * refused without a dashboard token, off for agents that cannot type, and the
 * machine's decision and delivery result are passed through.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-input-route-"));
process.env.CCAM_STATE_DIR = path.join(TMP, "state");
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "server-home");
process.env.DASHBOARD_AGENT_TOKEN = "input-agent-token";
process.env.DASHBOARD_LIVENESS_PROBE = "0";

const { createApp, startServer } = require("../index");
const { db } = require("../db");
const hub = require("../lib/agent-hub");
const { CcamAgent } = require("../../agent");

const TOKEN = "input-dashboard-token";
let server;
let base;
let agent;
const sent = [];
const sessionInput = {
  status: async (id) => ({ allowed: id === "machine-session", ready: true, reason: null }),
  list: async () => [
    { id: "machine-session", name: "manager", allowed: true, ready: false, reason: "EBUSY" },
    { id: "unknown-session", name: "not on the dashboard", allowed: true, ready: true },
  ],
  send: async (id, text) => {
    if (text === "busy") {
      throw Object.assign(new Error("the session is working"), { code: "EBUSY", status: 409 });
    }
    sent.push([id, text]);
    return { delivered: true, exact: true };
  },
};

async function call(method, id, body) {
  const res = await fetch(`${base}/api/sessions/${id}/input`, {
    method,
    headers: { "content-type": "application/json", "x-dashboard-token": TOKEN },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function online(a) {
  for (let i = 0; i < 100 && a.state !== "online"; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(a.state, "online");
}

function newAgent(input) {
  return new CcamAgent({
    serverUrl: base,
    token: process.env.DASHBOARD_AGENT_TOKEN,
    claudeHome: path.join(TMP, "machine-home"),
    exportClaudeHome: false,
    sessionInput: input,
  });
}

before(async () => {
  fs.mkdirSync(path.join(TMP, "machine-home", "projects"), { recursive: true });
  server = await startServer(createApp(), 0);
  base = `http://127.0.0.1:${server.address().port}`;
  agent = newAgent(sessionInput);
  agent.start();
  await online(agent);
  const add = db.prepare(
    "INSERT INTO sessions (id, name, status, cwd, machine_id) VALUES (?, ?, 'active', '/w', ?)"
  );
  add.run("machine-session", "manager", agent.identity.id);
  add.run("host-session", "host", null);
});

after(() => {
  agent.stop();
  hub.closeAgentHub();
  server.close();
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("session input routes", () => {
  it("are refused while the dashboard has no token", async () => {
    delete process.env.DASHBOARD_TOKEN;
    assert.deepEqual((await call("GET", "machine-session")).body, {
      allowed: false,
      ready: false,
      reason: "ENOTOKEN",
    });
    const post = await call("POST", "machine-session", { text: "hi" });
    assert.equal(post.status, 403);
    assert.equal(post.body.error.code, "ENOTOKEN");
    assert.deepEqual(sent, []);
  });

  it("relay the machine's state, result, and refusal", async () => {
    process.env.DASHBOARD_TOKEN = TOKEN;
    assert.equal((await call("GET", "machine-session")).body.ready, true);
    const ok = await call("POST", "machine-session", { text: "több\nsor" });
    assert.deepEqual(ok, { status: 200, body: { delivered: true, exact: true } });
    assert.deepEqual(sent, [["machine-session", "több\nsor"]]);
    const busy = await call("POST", "machine-session", { text: "busy" });
    assert.equal(busy.status, 409);
    assert.equal(busy.body.error.code, "EBUSY");
    assert.equal((await call("POST", "machine-session", { text: " " })).status, 400);
    assert.equal((await call("GET", "missing")).status, 404);
  });

  it("list the messageable running sessions of every machine, and why there are none", async () => {
    const targets = async () => {
      const res = await fetch(`${base}/api/sessions/input`, {
        headers: { "x-dashboard-token": TOKEN },
      });
      return res.json();
    };
    delete process.env.DASHBOARD_TOKEN;
    assert.deepEqual(await targets(), { reason: "ENOTOKEN", machines: [] });
    process.env.DASHBOARD_TOKEN = TOKEN;
    const id = agent.identity.id;
    const sessions = [{ id: "machine-session", name: "manager", ready: false, reason: "EBUSY" }];
    assert.deepEqual(await targets(), { reason: null, machines: [{ id, reason: null, sessions }] });
    agent.stop();
    for (let i = 0; i < 50 && hub.isOnline(id); i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual((await targets()).machines, [{ id, reason: "ENOAGENT", sessions: [] }]);
    agent = newAgent(sessionInput);
    agent.start();
    await online(agent);
  });

  it("are off for host sessions, agents that cannot type, and offline machines", async () => {
    process.env.DASHBOARD_TOKEN = TOKEN;
    assert.equal((await call("GET", "host-session")).body.reason, "EUNSUPPORTED");
    assert.equal((await call("POST", "host-session", { text: "x" })).status, 400);
    agent.stop();
    agent = newAgent(null);
    agent.start();
    await online(agent);
    assert.equal((await call("GET", "machine-session")).body.allowed, false);
    assert.equal((await call("POST", "machine-session", { text: "x" })).status, 403);
    agent.stop();
    for (let i = 0; i < 50 && hub.isOnline(agent.identity.id); i++)
      await new Promise((r) => setTimeout(r, 50));
    assert.equal((await call("GET", "machine-session")).body.reason, "ENOAGENT");
    assert.equal((await call("POST", "machine-session", { text: "x" })).status, 503);
  });
});
