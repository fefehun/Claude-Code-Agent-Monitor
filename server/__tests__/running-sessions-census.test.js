/**
 * @file Running sessions reported by a machine from Claude Code's registry:
 * they are never closed because their working directory moved or because they
 * are idle, and one that was closed while it ran is reopened.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-running-"));
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "home");

const { db } = require("../db");
const { census } = require("../routes/hooks").agentBridge;
const { runningSessions } = require("../../agent/live-sessions");

const MID = "machine-running-0001";
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

function add(id, status, endedAt, machineId = MID) {
  db.prepare(
    `INSERT INTO sessions (id, name, status, cwd, started_at, ended_at, updated_at, machine_id)
     VALUES (?, ?, ?, '/work/app/sub', ?, ?, ?, ?)`
  ).run(id, id, status, ago(900), endedAt, ago(600), machineId);
  db.prepare(
    `INSERT INTO agents (id, session_id, name, type, status, started_at, ended_at)
     VALUES (?, ?, 'main', 'main', ?, ?, ?)`
  ).run(`${id}-main`, id, status === "active" ? "waiting" : "completed", ago(900), endedAt);
}
const get = (id) => db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
const main = (id) => db.prepare("SELECT * FROM agents WHERE id = ?").get(`${id}-main`);
const report = (running, cwds = ["/work/app"]) =>
  census(MID, {
    at: Date.now(),
    available: true,
    cwds: new Set(cwds),
    count: 1,
    sessions: new Map(Object.entries(running)),
  });

after(() => {
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("running sessions census", () => {
  it("keeps a running session whose folder no process works in, and closes a dead one", () => {
    add("moved", "active", null);
    add("dead", "active", null);
    report({ moved: "idle" });
    assert.equal(get("moved").status, "active");
    assert.equal(get("dead").status, "completed");
  });

  it("reopens sessions that were closed while running, without new activity", () => {
    add("idle-closed", "completed", ago(120));
    add("busy-closed", "abandoned", ago(120));
    add("just-ended", "completed", ago(0));
    add("failed", "error", ago(120));
    add("other-machine", "completed", ago(120), "machine-other-0001");
    const before = get("idle-closed").updated_at;
    report({
      "idle-closed": "idle",
      "busy-closed": "busy",
      "just-ended": "idle",
      failed: "idle",
      "other-machine": "idle",
    });
    const idle = get("idle-closed");
    assert.equal(idle.status, "active");
    assert.equal(idle.ended_at, null);
    assert.equal(idle.updated_at, before);
    assert.equal(idle.awaiting_input_since, before);
    assert.equal(main("idle-closed").status, "waiting");
    assert.equal(get("busy-closed").status, "active");
    assert.equal(get("busy-closed").awaiting_input_since, null);
    assert.equal(main("busy-closed").status, "working");
    assert.equal(get("just-ended").status, "completed");
    assert.equal(get("failed").status, "error");
    assert.equal(get("other-machine").status, "completed");
  });

  it("closes a reopened session once it is no longer reported", () => {
    report({});
    assert.equal(get("idle-closed").status, "completed");
  });

  it("adds a running session the dashboard never saw, and only that one", async () => {
    const mirror = require("../lib/machine-mirror");
    const { importUnknownSessions } = require("../lib/running-session-import");
    const dir = path.join(mirror.mirrorProjectsDir(MID), "-work");
    fs.mkdirSync(dir, { recursive: true });
    const transcript = (id, minutes) => {
      const line = (type, content) =>
        JSON.stringify({
          type,
          sessionId: id,
          uuid: `${id}-${type}`,
          cwd: "/work",
          timestamp: ago(3000),
          message: { role: type, content },
        });
      const file = path.join(dir, `${id}.jsonl`);
      fs.writeFileSync(
        file,
        [
          line("user", "hello"),
          line("assistant", [{ type: "text", text: "hi" }]),
          JSON.stringify({ type: "custom-title", customTitle: `title ${id}`, sessionId: id }),
          "",
        ].join("\n")
      );
      fs.utimesSync(file, new Date(ago(minutes)), new Date(ago(minutes)));
      return file;
    };
    const file = transcript("waiting-manager", 60);
    transcript("not-running", 60);
    transcript("still-uploading", 0);
    const requested = [];
    const run = () =>
      importUnknownSessions(MID, ["waiting-manager", "still-uploading", "not-mirrored", "moved"], {
        requestSync: (_machine, id) => requested.push(id),
      });
    assert.deepEqual(await run(), ["waiting-manager"]);
    assert.deepEqual(requested, ["not-mirrored"]);
    assert.equal(get("not-running"), undefined);
    assert.equal(get("still-uploading"), undefined);
    const session = get("waiting-manager");
    assert.equal(session.machine_id, MID);
    assert.equal(session.name, "title waiting-manager");
    assert.equal(session.transcript_path, file);
    report({ "waiting-manager": "idle" });
    assert.equal(get("waiting-manager").status, "active");
    assert.deepEqual(await run(), [], "already known");
  });

  it(
    "reads only live, identical processes from the registry",
    { skip: process.platform !== "linux" },
    () => {
      const dir = path.join(TMP, "claude");
      fs.mkdirSync(path.join(dir, "sessions"), { recursive: true });
      const write = (pid, entry) =>
        fs.writeFileSync(
          path.join(dir, "sessions", `${pid}.json`),
          JSON.stringify({ pid, ...entry })
        );
      write(101, { sessionId: "live", procStart: "7", status: "idle" });
      write(102, { sessionId: "recycled", procStart: "8", status: "idle" });
      write(103, { sessionId: "gone", procStart: "7", status: "idle" });
      write(104, { sessionId: "unproven", status: "idle" });
      const info = (pid) => (pid === 103 ? null : { ppid: 1, start: "7" });
      assert.deepEqual(runningSessions([dir], info), [{ id: "live", status: "idle" }]);
    }
  );
});
