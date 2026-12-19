/**
 * @file End-to-end tests for CCAM machine agents: a real dashboard server and
 * a real agent (agent/index.js) talk over the `/agent-ws` WebSocket. Covers
 * token rejection, registration, transcript mirroring, hook routing to the
 * mirror (session machine tag, mirror transcript path), re-extraction after
 * uploads (title, model, tokens), the Conversation endpoint reading the
 * mirror, the machines API, remote Agent Config reads, and write gating.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-agent-hub-"));
process.env.CCAM_STATE_DIR = path.join(TMP, "ccam-state");
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "server-claude-home");
process.env.DASHBOARD_AGENT_TOKEN = "agent-secret-token-123";
process.env.DASHBOARD_LIVENESS_PROBE = "0";

const { createApp, startServer } = require("../index");
const { db, stmts } = require("../db");
const { CcamAgent } = require("../../agent");

const MACHINE_HOME = path.join(TMP, "machine-claude-home");
const PROJECT = "-work-remote-app";
const SID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d";
const ORIGIN_TRANSCRIPT = path.join(MACHINE_HOME, "projects", PROJECT, `${SID}.jsonl`);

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
        res.on("end", () => {
          let parsed = b;
          try {
            parsed = JSON.parse(b || "{}");
          } catch {
            /* raw */
          }
          resolve({ status: res.statusCode, body: parsed });
        });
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

function line(obj) {
  return JSON.stringify(obj) + "\n";
}

before(async () => {
  fs.mkdirSync(path.dirname(ORIGIN_TRANSCRIPT), { recursive: true });
  fs.writeFileSync(
    ORIGIN_TRANSCRIPT,
    line({
      type: "user",
      sessionId: SID,
      timestamp: new Date().toISOString(),
      message: { role: "user", content: "hello from the remote machine" },
    })
  );
  server = await startServer(createApp(), 0);
  BASE = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  if (agent) agent.stop();
  require("../lib/agent-hub").closeAgentHub();
  if (server) server.close();
  if (db) db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("CCAM agent hub", () => {
  it("rejects an agent with the wrong token", async () => {
    const bad = new CcamAgent({
      serverUrl: BASE,
      token: "wrong",
      claudeHome: path.join(TMP, "other-home"),
      exportClaudeHome: false,
    });
    bad.start();
    try {
      await waitFor(() => bad.state === "unauthorized", "unauthorized state");
    } finally {
      bad.stop();
    }
  });

  it("registers the machine and mirrors recent transcripts", async () => {
    agent = new CcamAgent({
      serverUrl: BASE,
      token: process.env.DASHBOARD_AGENT_TOKEN,
      claudeHome: MACHINE_HOME,
      exportClaudeHome: false,
    });
    agent.start();
    await waitFor(() => agent.state === "online", "agent online");
    const res = await request("GET", "/api/machines");
    const machine = res.body.machines.find((m) => m.id === agent.identity.id);
    assert.ok(machine, "machine listed");
    assert.equal(machine.online, true);
    assert.equal(machine.allow_write, false);
    const mirrored = path.join(
      process.env.DASHBOARD_DATA_DIR,
      "machines",
      agent.identity.id,
      "projects",
      PROJECT,
      `${SID}.jsonl`
    );
    await waitFor(() => fs.existsSync(mirrored), "mirrored transcript");
  });

  it("routes a remote hook to the mirror and re-extracts after uploads", async () => {
    const res = await request("POST", "/api/hooks/event", {
      hook_type: "UserPromptSubmit",
      data: {
        session_id: SID,
        cwd: "/work/remote/app",
        transcript_path: ORIGIN_TRANSCRIPT,
        prompt: "hello",
      },
      machine: {
        id: agent.identity.id,
        secret: agent.identity.secret,
        hostname: "remote-box",
        projects_dir: path.join(MACHINE_HOME, "projects"),
        platform: "linux",
      },
    });
    assert.equal(res.status, 200);
    const session = stmts.getSession.get(SID);
    assert.equal(session.machine_id, agent.identity.id);
    assert.ok(session.transcript_path.includes(path.join("machines", agent.identity.id)));

    fs.appendFileSync(
      ORIGIN_TRANSCRIPT,
      line({
        type: "assistant",
        sessionId: SID,
        timestamp: new Date().toISOString(),
        message: {
          id: "msg_remote_1",
          role: "assistant",
          model: "claude-opus-5-5",
          content: [{ type: "text", text: "hi there" }],
          usage: { input_tokens: 120, output_tokens: 30 },
        },
      }) + line({ type: "custom-title", customTitle: "Remote rollout", sessionId: SID })
    );
    await waitFor(() => stmts.getSession.get(SID).name === "Remote rollout", "title resync");
    await waitFor(
      () =>
        db.prepare("SELECT SUM(output_tokens) AS o FROM token_usage WHERE session_id = ?").get(SID)
          .o === 30,
      "token usage"
    );
    assert.equal(stmts.getSession.get(SID).model, "claude-opus-5-5");
  });

  it("serves the Conversation tab from the mirror", async () => {
    const res = await request("GET", `/api/sessions/${SID}/transcript`);
    assert.equal(res.status, 200);
    assert.ok(res.body.messages.length >= 2, "messages present");
  });

  it("runs Agent Config reads remotely and gates writes", async () => {
    const id = agent.identity.id;
    const read = await request("GET", `/api/cc-config/skills?machine=${id}`);
    assert.equal(read.status, 200);
    assert.ok(Array.isArray(read.body.items));
    const write = await request("PUT", `/api/cc-config/file?machine=${id}`, {
      scope: "user",
      type: "command",
      name: "x",
      content: "y",
    });
    assert.equal(write.status, 403);
    assert.equal(write.body.error.code, "EWRITEDISABLED");
  });

  it("refuses remote runs until both sides allow them", async () => {
    const res = await request("POST", "/api/run", {
      prompt: "hi",
      mode: "headless",
      cwd: "/work/remote/app",
      machine: agent.identity.id,
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "ERUNDISABLED");
  });

  it("updates and revokes a machine", async () => {
    const id = agent.identity.id;
    const patched = await request("PATCH", `/api/machines/${id}`, {
      label: "Build box",
      allow_write: true,
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.machine.label, "Build box");
    assert.equal(patched.body.machine.allow_write, true);
    const bad = await request("PATCH", `/api/machines/${id}`, { allow_run: "yes" });
    assert.equal(bad.status, 400);
    await request("PATCH", `/api/machines/${id}`, { revoked: true });
    await waitFor(() => agent.state === "revoked", "agent revoked");
  });
});
