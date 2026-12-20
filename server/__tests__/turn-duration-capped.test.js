/**
 * @file TurnDuration ingestion on the capped-parse path (more turns than the
 * transcript cache keeps): new turns are appended, known ones are skipped by
 * turn id or by timestamp + duration, timestamp-less turns are always kept,
 * and replays add nothing. The lookup runs once per sync instead of once per
 * turn (a long machine session used to pin the dashboard's event loop).
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { after, before, describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-turn-capped-"));
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.CLAUDE_HOME = path.join(TMP, "claude");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.TRANSCRIPT_CACHE_MAX_ARRAY_LEN = "3";

const { createApp, startServer } = require("../index");
const { db } = require("../db");

let server;
let baseUrl;

function postHook(body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const url = new URL("/api/hooks/event", baseUrl);
    const req = http.request(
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
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      }
    );
    req.on("error", reject);
    req.end(payload);
  });
}

before(async () => {
  server = await startServer(createApp(), 0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const turn = (n, extra = {}) =>
  JSON.stringify({
    type: "system",
    subtype: "turn_duration",
    uuid: `u-${n}`,
    durationMs: 1000 + n,
    timestamp: `2026-12-20T10:00:0${n}.000Z`,
    ...extra,
  });

function rows(sessionId) {
  return db
    .prepare(
      "SELECT data, created_at FROM events WHERE session_id = ? AND event_type = 'TurnDuration' ORDER BY id"
    )
    .all(sessionId)
    .map((r) => JSON.parse(r.data));
}

describe("TurnDuration capped-parse ingestion", () => {
  it("appends new turns, skips known ones, and stays replay-safe", async () => {
    const sessionId = "capped00-0000-0000-0000-000000000001";
    const file = path.join(TMP, `${sessionId}.jsonl`);
    // Five turns, the cache keeps the newest three: a capped parse.
    fs.writeFileSync(file, [1, 2, 3, 4, 5].map((n) => turn(n)).join("\n") + "\n");
    const hook = {
      hook_type: "Stop",
      data: { session_id: sessionId, cwd: TMP, transcript_path: file },
    };
    assert.equal(await postHook(hook), 200);
    const first = rows(sessionId).map((r) => r.turnId);
    assert.deepEqual(first, ["uuid:u-3", "uuid:u-4", "uuid:u-5"]);

    // Two more turns: only they are added; the overlapping one is skipped.
    fs.appendFileSync(file, [turn(6), turn(7)].join("\n") + "\n");
    assert.equal(await postHook(hook), 200);
    assert.deepEqual(
      rows(sessionId).map((r) => r.turnId),
      ["uuid:u-3", "uuid:u-4", "uuid:u-5", "uuid:u-6", "uuid:u-7"]
    );

    // Replays add nothing.
    assert.equal(await postHook(hook), 200);
    assert.equal(rows(sessionId).length, 5);
  });

  it("keeps timestamp-less turns once each across replays", async () => {
    const sessionId = "capped00-0000-0000-0000-000000000002";
    const file = path.join(TMP, `${sessionId}.jsonl`);
    fs.writeFileSync(
      file,
      [
        turn(1),
        turn(2),
        turn(3, { timestamp: undefined }),
        turn(4, { timestamp: undefined, durationMs: 1500 }),
        turn(5, { timestamp: undefined, durationMs: 1500 }),
      ].join("\n") + "\n"
    );
    const hook = {
      hook_type: "Stop",
      data: { session_id: sessionId, cwd: TMP, transcript_path: file },
    };
    assert.equal(await postHook(hook), 200);
    assert.equal(await postHook(hook), 200);
    const kept = rows(sessionId);
    assert.deepEqual(
      kept.map((r) => r.turnId),
      ["uuid:u-3", "uuid:u-4", "uuid:u-5"],
      "equal-duration timestamp-less turns stay distinct and are not re-added"
    );
  });
});
