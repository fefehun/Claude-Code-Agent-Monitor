/**
 * @file Machine history sync (POST /api/machines/:id/sync): the agent uploads
 * the machine's whole history, the import creates its sessions and they are
 * tagged to the machine — including on a later sync of sessions an earlier
 * one left untagged — while the dashboard host's own sessions are never
 * adopted and no plain snapshot copy of the mirror is written.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-history-sync-"));
process.env.CCAM_STATE_DIR = path.join(TMP, "ccam-state");
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "server-home");
process.env.DASHBOARD_AGENT_TOKEN = "history-sync-token";
process.env.DASHBOARD_LIVENESS_PROBE = "0";

const { createApp, startServer } = require("../index");
const { db, stmts } = require("../db");
const hub = require("../lib/agent-hub");
const { CcamAgent } = require("../../agent");
const { getTranscriptSnapshotDir } = require("../lib/claude-home");

const MACHINE_HOME = path.join(TMP, "machine-home");
let server;
let BASE;
let agent;

function post(urlPath) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, BASE);
    const r = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname, method: "POST" },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      }
    );
    r.on("error", reject);
    r.end();
  });
}

async function waitFor(check, label, timeoutMs = 20_000) {
  const start = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

function transcript(id, ts) {
  return (
    [
      { type: "user", timestamp: ts, cwd: "/w", sessionId: id, message: { content: "hello" } },
      {
        type: "assistant",
        timestamp: ts,
        cwd: "/w",
        message: { model: "claude-opus-5-5", content: [{ type: "text", text: "hi" }] },
      },
    ]
      .map((e) => JSON.stringify(e))
      .join("\n") + "\n"
  );
}

const OLD_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const HOST_ID = "aaaaaaaa-0000-4000-8000-000000000002";

before(async () => {
  const proj = path.join(MACHINE_HOME, "projects", "-w");
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(
    path.join(proj, `${OLD_ID}.jsonl`),
    transcript(OLD_ID, "2026-01-01T10:00:00.000Z")
  );
  fs.writeFileSync(
    path.join(proj, `${HOST_ID}.jsonl`),
    transcript(HOST_ID, "2026-01-01T11:00:00.000Z")
  );
  const old = new Date("2026-01-02T00:00:00Z");
  for (const f of fs.readdirSync(proj)) fs.utimesSync(path.join(proj, f), old, old);
  server = await startServer(createApp(), 0);
  BASE = `http://127.0.0.1:${server.address().port}`;
  // The dashboard host's own session with a colliding id: never adopted.
  db.prepare(
    `INSERT INTO sessions (id, name, status, cwd, started_at, updated_at, transcript_path)
     VALUES (?, 'host session', 'completed', '/host', ?, ?, '/host/.claude/projects/x.jsonl')`
  ).run(HOST_ID, "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
  agent = new CcamAgent({
    serverUrl: BASE,
    token: process.env.DASHBOARD_AGENT_TOKEN,
    claudeHome: MACHINE_HOME,
    exportClaudeHome: false,
    backfillDays: 0,
  });
  agent.start();
  await waitFor(() => agent.state === "online", "agent online");
});

after(() => {
  agent?.stop();
  hub.closeAgentHub();
  server?.close();
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("machine history sync", () => {
  it("imports old sessions, tags them to the machine, and leaves host sessions alone", async () => {
    const id = agent.identity.id;
    assert.equal(await post(`/api/machines/${id}/sync`), 202);
    const imported = await waitFor(() => {
      const s = stmts.getSession.get(OLD_ID);
      return s && s.machine_id === id ? s : null;
    }, "old session tagged");
    assert.ok(imported.transcript_path.includes(path.join("machines", id)));
    const host = stmts.getSession.get(HOST_ID);
    assert.equal(host.machine_id, null, "host session not adopted");
    assert.equal(host.transcript_path, "/host/.claude/projects/x.jsonl");
    assert.equal(
      fs.existsSync(path.join(getTranscriptSnapshotDir(), `${OLD_ID}.jsonl`)),
      false,
      "no plain snapshot copy of the mirror"
    );
  });

  it("tags sessions an earlier sync imported without a machine", async () => {
    const id = agent.identity.id;
    // As an earlier sync left it: imported, transcript in the mirror, no machine.
    db.prepare("UPDATE sessions SET machine_id = NULL WHERE id = ?").run(OLD_ID);
    assert.equal(stmts.getSession.get(OLD_ID).machine_id, null);
    await waitFor(async () => (await post(`/api/machines/${id}/sync`)) === 202, "sync accepted");
    await waitFor(() => stmts.getSession.get(OLD_ID).machine_id === id, "re-tagged");
    assert.equal(stmts.getSession.get(HOST_ID).machine_id, null);
  });
});
