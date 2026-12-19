/**
 * @file Unit tests for the CCAM agent mirror store and machine-scoped
 * liveness: rel-path validation, origin → mirror path mapping (POSIX and
 * Windows senders), offset-checked appends with resume and truncate, atomic
 * whole-file puts, and the census-driven reap that closes a machine's dead
 * sessions without touching sessions of other machines or of this host.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-mirror-"));
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "home");

const mirror = require("../lib/machine-mirror");
const { db, stmts } = require("../db");
const hooks = require("../routes/hooks");

const MID = "machine-0001-abcd";

after(() => {
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("machine mirror paths", () => {
  it("accepts Claude Code layouts and rejects traversal or foreign files", () => {
    assert.equal(mirror.normalizeRelPath("proj/abc.jsonl"), "proj/abc.jsonl");
    assert.equal(
      mirror.normalizeRelPath("proj/sid/subagents/agent-1.meta.json"),
      "proj/sid/subagents/agent-1.meta.json"
    );
    assert.equal(
      mirror.normalizeRelPath("proj/sid/workflows/scripts/run.js"),
      "proj/sid/workflows/scripts/run.js"
    );
    for (const bad of [
      "abc.jsonl",
      "../x/abc.jsonl",
      "proj/../../x.jsonl",
      "proj/a b.jsonl",
      "proj/x.sh",
      "/abs/x.jsonl",
      "",
    ]) {
      assert.equal(mirror.normalizeRelPath(bad), null, bad);
    }
  });

  it("maps origin transcript paths from POSIX and Windows senders", () => {
    const posix = mirror.mapOriginToMirror(
      MID,
      "/home/u/.claude/projects",
      "/home/u/.claude/projects/p/s.jsonl"
    );
    assert.equal(posix, path.join(mirror.mirrorProjectsDir(MID), "p", "s.jsonl"));
    const win = mirror.mapOriginToMirror(
      MID,
      "C:\\Users\\u\\.claude\\projects",
      "C:\\Users\\u\\.claude\\projects\\p\\s.jsonl"
    );
    assert.equal(win, posix);
    assert.equal(mirror.mapOriginToMirror(MID, "/home/u/.claude/projects", "/etc/passwd"), null);
    assert.equal(mirror.mapOriginToMirror("bad id!", "/a", "/a/p/s.jsonl"), null);
  });
});

describe("machine mirror writes", () => {
  it("appends at the confirmed offset, reports mismatches, and truncates on request", () => {
    const rel = "p/s.jsonl";
    assert.deepEqual({ ok: mirror.appendChunk(MID, rel, 0, Buffer.from("a\n")).ok }, { ok: true });
    const mismatch = mirror.appendChunk(MID, rel, 0, Buffer.from("b\n"));
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.code, "OFFSET_MISMATCH");
    assert.equal(mismatch.size, 2);
    assert.equal(mirror.appendChunk(MID, rel, 2, Buffer.from("b\n")).size, 4);
    assert.equal(mirror.appendChunk(MID, rel, 0, Buffer.from("z\n"), { truncate: true }).size, 2);
    assert.equal(fs.readFileSync(mirror.mirrorPath(MID, rel), "utf8"), "z\n");
    assert.equal(mirror.appendChunk(MID, "../x.jsonl", 0, Buffer.from("x")).code, "BAD_PATH");
  });

  it("replaces whole files atomically", () => {
    const rel = "p/s/subagents/agent-1.meta.json";
    assert.equal(mirror.putFile(MID, rel, Buffer.from('{"agentType":"x"}')).ok, true);
    assert.equal(mirror.putFile(MID, rel, Buffer.from('{"agentType":"y"}')).ok, true);
    assert.equal(fs.readFileSync(mirror.mirrorPath(MID, rel), "utf8"), '{"agentType":"y"}');
  });

  it("classifies main transcripts and session files", () => {
    assert.deepEqual(mirror.classifyRel("p/s.jsonl"), {
      kind: "main",
      project: "p",
      sessionId: "s",
    });
    assert.equal(mirror.classifyRel("p/s/subagents/a.jsonl").sessionId, "s");
  });
});

describe("machine census liveness", () => {
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  function activeSession(id, machineId, cwd) {
    db.prepare(
      `INSERT INTO sessions (id, name, status, cwd, started_at, updated_at, machine_id)
       VALUES (?, ?, 'active', ?, ?, ?, ?)`
    ).run(id, id, cwd, old, old, machineId);
  }

  it("closes only the census machine's dead sessions", () => {
    activeSession("sess-dead-00001", MID, "/work/dead");
    activeSession("sess-live-00001", MID, "/work/live");
    activeSession("sess-other-0001", "machine-0002-other", "/work/dead");
    activeSession("sess-local-0001", null, "/work/dead");
    hooks.agentBridge.census(MID, { available: true, cwds: new Set(["/work/live"]) });
    assert.equal(stmts.getSession.get("sess-dead-00001").status, "completed");
    assert.equal(stmts.getSession.get("sess-live-00001").status, "active");
    assert.equal(stmts.getSession.get("sess-other-0001").status, "active");
    assert.equal(stmts.getSession.get("sess-local-0001").status, "active");
  });

  it("does nothing when the agent's census is unavailable", () => {
    activeSession("sess-dead-00002", MID, "/work/gone");
    hooks.agentBridge.census(MID, { available: false, cwds: new Set() });
    assert.equal(stmts.getSession.get("sess-dead-00002").status, "active");
  });
});
