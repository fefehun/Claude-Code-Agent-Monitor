/**
 * @file Security regression tests for CCAM machine agents: a machine id is
 * pinned to its first secret (spoofed agents and hooks are refused), remote
 * hooks never adopt an existing dashboard-host session, a revoked machine
 * cannot be forgotten (tombstone), a reconnect fails the old socket's
 * in-flight requests immediately, credentials are never readable through
 * Agent Config, and remote run argv is restricted to the run-spawner's flags.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-agent-sec-"));
process.env.CCAM_STATE_DIR = path.join(TMP, "ccam-state");
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "server-home");
process.env.DASHBOARD_AGENT_TOKEN = "agent-sec-token-789";
process.env.DASHBOARD_LIVENESS_PROBE = "0";

const { createApp, startServer } = require("../index");
const { db, stmts } = require("../db");
const hub = require("../lib/agent-hub");
const { CcamAgent } = require("../../agent");
const { validateRunArgv } = require("../../agent/handlers");

const MACHINE_HOME = path.join(TMP, "machine-home");
let server;
let BASE;
let agent;

function request(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, BASE);
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: payload
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
          : {},
      },
      (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(b || "{}") }));
      }
    );
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });
}

async function waitFor(check, label, timeoutMs = 10_000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

function newAgent(overrides = {}) {
  const a = new CcamAgent({
    serverUrl: BASE,
    token: process.env.DASHBOARD_AGENT_TOKEN,
    claudeHome: MACHINE_HOME,
    exportClaudeHome: false,
  });
  if (overrides.identity) a.identity = { ...a.identity, ...overrides.identity };
  return a;
}

before(async () => {
  fs.mkdirSync(path.join(MACHINE_HOME, "projects"), { recursive: true });
  server = await startServer(createApp(), 0);
  BASE = `http://127.0.0.1:${server.address().port}`;
  agent = newAgent();
  agent.start();
  await waitFor(() => agent.state === "online", "agent online");
});

after(() => {
  if (agent) agent.stop();
  hub.closeAgentHub();
  if (server) server.close();
  if (db) db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("machine identity pinning", () => {
  it("refuses an agent that claims a pinned machine id with another secret", async () => {
    const spoof = newAgent({ identity: { secret: "x".repeat(43) } });
    spoof.start();
    try {
      await waitFor(() => spoof.state === "error", "spoof refused");
      assert.match(spoof.lastError, /different credential/);
      assert.equal(agent.state, "online");
    } finally {
      spoof.stop();
    }
  });

  it("refuses hooks that claim the machine without its secret", async () => {
    const res = await request("POST", "/api/hooks/event", {
      hook_type: "SessionStart",
      data: { session_id: "11111111-aaaa-4bbb-8ccc-000000000001", cwd: "/x" },
      machine: { id: agent.identity.id, secret: "y".repeat(43) },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "EMACHINE");
    assert.equal(stmts.getSession.get("11111111-aaaa-4bbb-8ccc-000000000001"), undefined);
  });
});

describe("session ownership", () => {
  it("never adopts an existing dashboard-host session", async () => {
    const sid = "22222222-aaaa-4bbb-8ccc-000000000002";
    const localPath = path.join(TMP, "local", `${sid}.jsonl`);
    await request("POST", "/api/hooks/event", {
      hook_type: "SessionStart",
      data: { session_id: sid, cwd: "/local", transcript_path: localPath },
    });
    const res = await request("POST", "/api/hooks/event", {
      hook_type: "UserPromptSubmit",
      data: {
        session_id: sid,
        cwd: "/local",
        transcript_path: path.join(MACHINE_HOME, "projects", "-p", `${sid}.jsonl`),
      },
      machine: {
        id: agent.identity.id,
        secret: agent.identity.secret,
        projects_dir: path.join(MACHINE_HOME, "projects"),
      },
    });
    assert.equal(res.status, 200);
    const row = stmts.getSession.get(sid);
    assert.equal(row.machine_id, null);
    assert.equal(row.transcript_path, localPath);
  });
});

describe("in-flight requests on reconnect", () => {
  it("fails the replaced socket's pending requests immediately", async () => {
    agent.handlers["sync.all"] = () => new Promise(() => {});
    const pending = hub.rpc(agent.identity.id, "sync.all", {}, { timeoutMs: 60_000 });
    const replacement = newAgent();
    const started = Date.now();
    replacement.start();
    await assert.rejects(pending, (err) => err.code === "ENOAGENT");
    assert.ok(Date.now() - started < 10_000);
    await waitFor(() => replacement.state === "online", "replacement online");
    agent.stop();
    agent = replacement;
  });
});

describe("revocation", () => {
  it("keeps a revoked machine as a tombstone", async () => {
    const id = agent.identity.id;
    await request("PATCH", `/api/machines/${id}`, { revoked: true });
    const del = await request("DELETE", `/api/machines/${id}`);
    assert.equal(del.status, 409);
    assert.equal(del.body.error.code, "EREVOKED");
    const hook = await request("POST", "/api/hooks/event", {
      hook_type: "SessionStart",
      data: { session_id: "33333333-aaaa-4bbb-8ccc-000000000003", cwd: "/x" },
      machine: { id, secret: agent.identity.secret },
    });
    assert.equal(hook.status, 403);
  });
});

describe("agent-side guards", () => {
  it("never serves the Claude credentials file", () => {
    const home = path.join(TMP, "cred-home");
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, ".credentials.json"), '{"token":"secret"}');
    const previous = process.env.CLAUDE_HOME;
    process.env.CLAUDE_HOME = home;
    try {
      const { runCcConfigOp } = require("../lib/cc-config-ops");
      const res = runCcConfigOp("file.read", {
        query: { path: path.join(home, ".credentials.json") },
      });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, "READ_DENIED");
    } finally {
      process.env.CLAUDE_HOME = previous;
    }
  });

  it("restricts remote run argv to the run-spawner's flags", () => {
    assert.equal(
      validateRunArgv([
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-mode",
        "plan",
        "-p",
        "hello",
      ]),
      null
    );
    assert.match(validateRunArgv(["--permission-mode", "bypassPermissions"]), /not allowed/);
    assert.match(validateRunArgv(["--dangerously-skip-permissions"]), /not allowed/);
    assert.match(validateRunArgv(["--mcp-config", "x.json"]), /not allowed/);
    assert.match(validateRunArgv(["-p", "--settings"]), /not allowed/);
  });
});
