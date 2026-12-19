/**
 * @file End-to-end tests for operations the dashboard runs on a machine
 * through its CCAM agent: a remote Run (the agent spawns a stub `claude` that
 * emits stream-json, relayed back through run-spawner) and serving a
 * transcript-referenced screenshot from the machine's disk, including the
 * agent's refusal of paths the session never referenced.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-agent-ops-"));
process.env.CCAM_STATE_DIR = path.join(TMP, "ccam-state");
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "server-claude-home");
process.env.DASHBOARD_AGENT_TOKEN = "agent-ops-token-456";
process.env.DASHBOARD_LIVENESS_PROBE = "0";

// Stub `claude` on PATH for the agent's spawn.
const BIN = path.join(TMP, "bin");
fs.mkdirSync(BIN, { recursive: true });
fs.writeFileSync(
  path.join(BIN, "claude"),
  `#!/usr/bin/env node
process.stdout.write(JSON.stringify({type:"system",subtype:"init",session_id:"5a5a5a5a-1111-4222-8333-944444444444"})+"\\n");
process.stdout.write(JSON.stringify({type:"result",subtype:"success",result:"ok:"+process.cwd()})+"\\n");
process.exit(0);
`,
  { mode: 0o755 }
);
process.env.PATH = `${BIN}${path.delimiter}${process.env.PATH}`;

const { createApp, startServer } = require("../index");
const { db } = require("../db");
const { CcamAgent } = require("../../agent");

const MACHINE_HOME = path.join(TMP, "machine-home");
const WORKDIR = path.join(TMP, "workdir");
const PROJECT = "-work-shots";
const SID = "6b6b6b6b-2222-4333-8444-955555555555";
const IMAGE = path.join(TMP, "shot.png");
const SECRET_IMAGE = path.join(TMP, "secret.png");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==",
  "base64"
);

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
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          let parsed = raw;
          if (String(res.headers["content-type"] || "").includes("json")) {
            parsed = JSON.parse(raw.toString("utf8") || "{}");
          }
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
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

before(async () => {
  fs.mkdirSync(WORKDIR, { recursive: true });
  fs.writeFileSync(IMAGE, PNG);
  fs.writeFileSync(SECRET_IMAGE, PNG);
  const transcript = path.join(MACHINE_HOME, "projects", PROJECT, `${SID}.jsonl`);
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.writeFileSync(
    transcript,
    JSON.stringify({
      type: "user",
      sessionId: SID,
      timestamp: new Date().toISOString(),
      message: { role: "user", content: `look <image path="${IMAGE}">` },
    }) + "\n"
  );
  server = await startServer(createApp(), 0);
  BASE = `http://127.0.0.1:${server.address().port}`;
  agent = new CcamAgent({
    serverUrl: BASE,
    token: process.env.DASHBOARD_AGENT_TOKEN,
    claudeHome: MACHINE_HOME,
    allowRun: true,
    exportClaudeHome: false,
  });
  agent.start();
  await waitFor(() => agent.state === "online", "agent online");
  await request("POST", "/api/hooks/event", {
    hook_type: "UserPromptSubmit",
    data: { session_id: SID, cwd: "/work/shots", transcript_path: transcript, prompt: "look" },
    machine: {
      id: agent.identity.id,
      secret: agent.identity.secret,
      projects_dir: path.join(MACHINE_HOME, "projects"),
    },
  });
});

after(() => {
  if (agent) agent.stop();
  require("../lib/agent-hub").closeAgentHub();
  if (server) server.close();
  if (db) db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("remote operations through the agent", () => {
  it("runs claude on the machine once both sides allow it", async () => {
    const id = agent.identity.id;
    const denied = await request("POST", "/api/run", {
      prompt: "hi",
      mode: "headless",
      cwd: WORKDIR,
      machine: id,
    });
    assert.equal(denied.status, 403);
    await request("PATCH", `/api/machines/${id}`, { allow_run: true });
    const started = await request("POST", "/api/run", {
      prompt: "hi",
      mode: "headless",
      cwd: WORKDIR,
      machine: id,
    });
    assert.equal(started.status, 201);
    assert.equal(started.body.machineId, id);
    const done = await waitFor(async () => {
      const r = await request("GET", `/api/run/${started.body.id}?envelopes=1`);
      return r.body.status === "completed" ? r.body : null;
    }, "remote run completion");
    assert.equal(done.exitCode, 0);
    assert.equal(done.sessionId, "5a5a5a5a-1111-4222-8333-944444444444");
    const result = done.envelopes.find((e) => e.type === "result");
    assert.equal(result.result, `ok:${fs.realpathSync(WORKDIR)}`);
  });

  it("lists cwds and files of the machine", async () => {
    const id = agent.identity.id;
    const cwds = await request("GET", `/api/run/cwds?machine=${id}`);
    assert.ok(cwds.body.items.some((c) => c.path === "/work/shots"));
    fs.writeFileSync(path.join(WORKDIR, "notes.md"), "x");
    const files = await request(
      "GET",
      `/api/run/files?machine=${id}&cwd=${encodeURIComponent(WORKDIR)}&q=notes`
    );
    assert.deepEqual(files.body.items, ["notes.md"]);
  });

  it("serves a referenced screenshot from the machine and refuses others", async () => {
    const ok = await request("GET", `/api/sessions/${SID}/transcript-image?line=1&index=0`);
    // The image exists on this host too (same test machine), so serve the
    // remote path explicitly through the agent RPC as well.
    assert.equal(ok.status, 200);
    const hub = require("../lib/agent-hub");
    const viaAgent = await hub.rpc(agent.identity.id, "image.read", {
      session_id: SID,
      path: IMAGE,
    });
    assert.equal(Buffer.from(viaAgent.data, "base64").length, PNG.length);
    await assert.rejects(
      hub.rpc(agent.identity.id, "image.read", { session_id: SID, path: SECRET_IMAGE }),
      (err) => err.code === "ENOTFOUND"
    );
  });
});
