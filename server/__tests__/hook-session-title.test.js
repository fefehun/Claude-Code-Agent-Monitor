/**
 * @file Tests for naming sessions from the `session_title` field Claude Code
 * sends on hook payloads, for dashboards that cannot read the transcript JSONL
 * (container or remote deployments). Covers: placeholder names are replaced,
 * a changed title (`/rename`) wins over a dashboard-set name, an unchanged
 * title never clobbers a dashboard-set name, and blank / non-string titles are
 * ignored.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");

const STAMP = `hook-title-${Date.now()}-${process.pid}`;
const TMP = path.join(os.tmpdir(), STAMP);
process.env.CCAM_STATE_DIR = path.join(TMP, "ccam-state");
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.CLAUDE_HOME = path.join(TMP, "home");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");

const { createApp, startServer } = require("../index");
const { db, stmts } = require("../db");

let server;
let BASE;

function post(urlPath, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, BASE);
    const payload = JSON.stringify(body);
    const r = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
      },
      (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => resolve({ status: res.statusCode, body: b }));
      }
    );
    r.on("error", reject);
    r.write(payload);
    r.end();
  });
}

// The transcript path points at a file that does not exist, exactly like a
// dashboard that receives hooks from a machine whose disk it cannot see.
function prompt(sessionId, sessionTitle) {
  return post("/api/hooks/event", {
    hook_type: "UserPromptSubmit",
    data: {
      session_id: sessionId,
      cwd: "/work/remote-project",
      transcript_path: `/elsewhere/.claude/projects/x/${sessionId}.jsonl`,
      prompt: "hello",
      ...(sessionTitle === undefined ? {} : { session_title: sessionTitle }),
    },
  });
}

const nameOf = (id) => stmts.getSession.get(id).name;

before(async () => {
  server = await startServer(createApp(), 0);
  BASE = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  if (server) server.close();
  if (db) db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("hook session_title", () => {
  it("names a new session from session_title without a readable transcript", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    const res = await prompt(id, "Monitor rollout");
    assert.equal(res.status, 200);
    assert.equal(nameOf(id), "Monitor rollout");
  });

  it("keeps the placeholder when session_title is blank or not a string", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000002";
    await prompt(id, "   ");
    assert.equal(nameOf(id), `Session ${id.slice(0, 8)}`);
    await prompt(id, 42);
    assert.equal(nameOf(id), `Session ${id.slice(0, 8)}`);
    await prompt(id);
    assert.equal(nameOf(id), `Session ${id.slice(0, 8)}`);
  });

  it("does not overwrite a dashboard rename while the title is unchanged", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000003";
    await prompt(id, "Original title");
    assert.equal(nameOf(id), "Original title");
    db.prepare("UPDATE sessions SET name = ? WHERE id = ?").run("Set in dashboard", id);
    await prompt(id, "Original title");
    assert.equal(nameOf(id), "Set in dashboard");
  });

  it("applies a changed title (/rename) over the current name", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000004";
    await prompt(id, "First title");
    db.prepare("UPDATE sessions SET name = ? WHERE id = ?").run("Set in dashboard", id);
    await prompt(id, "Renamed in Claude");
    assert.equal(nameOf(id), "Renamed in Claude");
  });

  it("caps very long titles at 200 characters", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000005";
    await prompt(id, "x".repeat(500));
    assert.equal(nameOf(id).length, 200);
  });
});
