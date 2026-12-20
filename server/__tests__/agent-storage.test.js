/**
 * @file End-to-end test of on-demand re-fetching: a real CCAM agent mirrors a
 * session, the session ends, its server copy is freed without an archive, and
 * opening the Conversation asks the agent to upload it again. Also covers the
 * storage API (policy read/update, per-machine overrides, purge).
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-agent-storage-"));
process.env.CCAM_STATE_DIR = path.join(TMP, "ccam-state");
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "server-home");
process.env.DASHBOARD_AGENT_TOKEN = "agent-storage-token-321";
process.env.DASHBOARD_LIVENESS_PROBE = "0";

const { createApp, startServer } = require("../index");
const { db, stmts } = require("../db");
const hub = require("../lib/agent-hub");
const { CcamAgent } = require("../../agent");

const MACHINE_HOME = path.join(TMP, "machine-home");
const SID = "7c7c7c7c-3333-4444-8555-966666666666";
const ORIGIN = path.join(MACHINE_HOME, "projects", "-work-store", `${SID}.jsonl`);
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

before(async () => {
  fs.mkdirSync(path.dirname(ORIGIN), { recursive: true });
  fs.writeFileSync(
    ORIGIN,
    JSON.stringify({
      type: "user",
      sessionId: SID,
      timestamp: new Date().toISOString(),
      message: { role: "user", content: "keep me" },
    }) + "\n"
  );
  server = await startServer(createApp(), 0);
  BASE = `http://127.0.0.1:${server.address().port}`;
  agent = new CcamAgent({
    serverUrl: BASE,
    token: process.env.DASHBOARD_AGENT_TOKEN,
    claudeHome: MACHINE_HOME,
    exportClaudeHome: false,
  });
  agent.start();
  await waitFor(() => agent.state === "online", "agent online");
  const machine = {
    id: agent.identity.id,
    secret: agent.identity.secret,
    projects_dir: path.join(MACHINE_HOME, "projects"),
  };
  for (const hook_type of ["UserPromptSubmit", "SessionEnd"]) {
    await request("POST", "/api/hooks/event", {
      hook_type,
      data: { session_id: SID, cwd: "/work/store", transcript_path: ORIGIN },
      machine,
    });
  }
});

after(() => {
  if (agent) agent.stop();
  hub.closeAgentHub();
  if (server) server.close();
  if (db) db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("mirror storage end to end", () => {
  it("exposes and updates the storage policy", async () => {
    const res = await request("GET", "/api/machines/storage");
    assert.equal(res.status, 200);
    assert.equal(res.body.settings.archive_enabled, true);
    assert.ok(res.body.machines.some((m) => m.id === agent.identity.id));
    const bad = await request("PUT", "/api/machines/storage", { quota_action: "panic" });
    assert.equal(bad.status, 400);
    const ok = await request("PUT", "/api/machines/storage", { archive_after_hours: 6 });
    assert.equal(ok.body.settings.archive_after_hours, 6);
  });

  it("re-fetches a freed, unarchived session from the agent when it is opened", async () => {
    const id = agent.identity.id;
    assert.equal(stmts.getSession.get(SID).status, "completed");
    await waitFor(() => fs.existsSync(stmts.getSession.get(SID).transcript_path), "mirrored");
    const patched = await request("PATCH", `/api/machines/${id}`, {
      storage: { archive_enabled: false },
    });
    assert.equal(patched.body.storage.effective.archive_enabled, false);
    const purge = await request("POST", `/api/machines/${id}/purge-mirror`);
    assert.equal(purge.body.sessions, 1);
    assert.equal(fs.existsSync(stmts.getSession.get(SID).transcript_path), false);

    const res = await request("GET", `/api/sessions/${SID}/transcript`);
    assert.equal(res.status, 200);
    assert.ok(res.body.messages.length >= 1, "re-fetched from the agent");
    assert.ok(fs.existsSync(stmts.getSession.get(SID).transcript_path));
  });
});
