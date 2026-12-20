/**
 * @file Tests for CCAM machine-mirror storage management: policy precedence
 * (env < global < machine) and validation, archiving closed sessions into the
 * compressed snapshot store, the evicted-file manifest (no re-upload of
 * unchanged files, restore from the archive when a resumed session grows),
 * retention without the archive, quota eviction, active sessions never
 * touched, and the purge action.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-mirror-storage-"));
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "home");
process.env.DASHBOARD_MIRROR_ARCHIVE_AFTER_HOURS = "12";

const { db } = require("../db");
const mirror = require("../lib/machine-mirror");
const storage = require("../lib/mirror-storage");
const { getTranscriptSnapshotDir } = require("../lib/claude-home");

const MID = "machine-storage-0001";
const OLD = new Date(Date.now() - 3 * 86400_000).toISOString();

after(() => {
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

db.prepare("INSERT INTO machines (id, hostname) VALUES (?, ?)").run(MID, "box");

function session(id, status = "completed", when = OLD) {
  db.prepare(
    `INSERT INTO sessions (id, name, status, cwd, started_at, ended_at, updated_at, machine_id)
     VALUES (?, ?, ?, '/w', ?, ?, ?, ?)`
  ).run(id, id, status, when, status === "active" ? null : when, when, MID);
}

function upload(rel, text) {
  const res = mirror.appendChunk(MID, rel, 0, Buffer.from(text), { truncate: true });
  assert.equal(res.ok, true, JSON.stringify(res));
  const old = new Date(Date.parse(OLD));
  fs.utimesSync(res.abs, old, old);
  return res.abs;
}

describe("storage policy", () => {
  it("layers env defaults, global settings, and machine overrides", () => {
    assert.equal(storage.getGlobalSettings().archive_after_hours, 12);
    assert.equal(storage.getGlobalSettings().archive_enabled, true);
    storage.updateGlobalSettings({ machine_quota_gb: 5, quota_action: "stop" });
    assert.equal(storage.getEffectiveSettings(MID).machine_quota_gb, 5);
    storage.updateMachineOverrides(MID, { machine_quota_gb: 2 });
    assert.equal(storage.getEffectiveSettings(MID).machine_quota_gb, 2);
    storage.updateMachineOverrides(MID, { machine_quota_gb: null });
    assert.equal(storage.getEffectiveSettings(MID).machine_quota_gb, 5);
    storage.updateGlobalSettings({ machine_quota_gb: null, quota_action: null });
    assert.equal(storage.getGlobalSettings().machine_quota_gb, 20);
  });

  it("rejects unknown keys, bad values, and server-wide keys per machine", () => {
    assert.throws(() => storage.updateGlobalSettings({ nope: 1 }), /unknown/);
    assert.throws(() => storage.updateGlobalSettings({ quota_action: "explode" }), /invalid/);
    assert.throws(() => storage.updateGlobalSettings({ machine_quota_gb: -1 }), /invalid/);
    assert.throws(() => storage.updateMachineOverrides(MID, { total_quota_gb: 1 }), /unknown/);
  });
});

describe("archive and eviction", () => {
  it("archives closed sessions compressed and frees their mirror", async () => {
    session("sess-arch-0001");
    const main = upload("-w/sess-arch-0001.jsonl", '{"a":1}\n');
    upload("-w/sess-arch-0001/subagents/agent-x.jsonl", '{"s":1}\n');
    await storage.runSweep();
    assert.equal(fs.existsSync(main), false);
    const snap = getTranscriptSnapshotDir();
    assert.ok(fs.existsSync(path.join(snap, "sess-arch-0001.jsonl.gz")));
    assert.ok(fs.existsSync(path.join(snap, "sess-arch-0001", "subagents", "agent-x.jsonl.gz")));
    assert.equal(storage.evictedSize(MID, "-w/sess-arch-0001.jsonl"), 8);
  });

  it("does not invite a re-upload of an unchanged freed file", () => {
    const res = mirror.appendChunk(MID, "-w/sess-arch-0001.jsonl", 0, Buffer.from('{"a":1}\n'));
    assert.equal(res.ok, false);
    assert.equal(res.code, "OFFSET_MISMATCH");
    assert.equal(res.size, 8);
  });

  it("restores from the archive when a resumed session grows", async () => {
    const rel = "-w/sess-arch-0001.jsonl";
    // The archive is streamed back in the background; the agent waits meanwhile.
    const wait = mirror.appendChunk(MID, rel, 8, Buffer.from('{"b":2}\n'));
    assert.equal(wait.ok, false);
    assert.equal(wait.code, "RESTORING");
    assert.equal(wait.size, 8);
    await storage.waitForRestore(MID, rel);
    const res = mirror.appendChunk(MID, rel, 8, Buffer.from('{"b":2}\n'));
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(res.abs, "utf8"), '{"a":1}\n{"b":2}\n');
    assert.equal(storage.evictedSize(MID, "-w/sess-arch-0001.jsonl"), null);
  });

  it("never touches running sessions that are still writing", async () => {
    session("sess-live-0001", "active");
    const main = upload("-w/sess-live-0001.jsonl", '{"l":1}\n');
    const now = new Date();
    fs.utimesSync(main, now, now);
    await storage.runSweep();
    assert.ok(fs.existsSync(main));
  });

  it("archives an idle running session and restores it when it writes again", async () => {
    session("sess-idle-0001", "active");
    const rel = "-w/sess-idle-0001.jsonl";
    const main = upload(rel, '{"i":1}\n'); // last write long ago
    await storage.runSweep();
    assert.equal(fs.existsSync(main), false, "idle running mirror freed");
    assert.ok(fs.existsSync(path.join(getTranscriptSnapshotDir(), "sess-idle-0001.jsonl.gz")));
    assert.equal(storage.evictedSize(MID, rel), 8);
    // The agent reconnects with an unchanged file: nothing to re-upload.
    const same = mirror.appendChunk(MID, rel, 0, Buffer.from('{"i":1}\n'));
    assert.equal(same.code, "OFFSET_MISMATCH");
    assert.equal(same.size, 8);
    // The session writes again: restored, then appended.
    assert.equal(mirror.appendChunk(MID, rel, 8, Buffer.from('{"i":2}\n')).code, "RESTORING");
    await storage.waitForRestore(MID, rel);
    const res = mirror.appendChunk(MID, rel, 8, Buffer.from('{"i":2}\n'));
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(fs.readFileSync(main, "utf8"), '{"i":1}\n{"i":2}\n');
  });

  it("keeps idle running sessions when their idle limit is off", async () => {
    storage.updateMachineOverrides(MID, { active_idle_hours: 0 });
    try {
      session("sess-idle-0002", "active");
      const main = upload("-w/sess-idle-0002.jsonl", '{"k":1}\n');
      await storage.runSweep();
      assert.ok(fs.existsSync(main));
    } finally {
      storage.updateMachineOverrides(MID, { active_idle_hours: null });
    }
  });

  it("asks for a fresh upload when the archive of a freed file is gone", async () => {
    session("sess-lost-0001");
    const rel = "-w/sess-lost-0001.jsonl";
    upload(rel, '{"z":1}\n');
    await storage.runSweep();
    fs.rmSync(path.join(getTranscriptSnapshotDir(), "sess-lost-0001.jsonl.gz"));
    const res = mirror.appendChunk(MID, rel, 8, Buffer.from('{"z":2}\n'));
    assert.equal(res.ok, false);
    assert.equal(res.code, "OFFSET_MISMATCH");
    assert.equal(res.size, 0);
    assert.equal(storage.evictedSize(MID, rel), null);
  });

  it("without the archive, frees after the retention and asks for a full re-upload", async () => {
    storage.updateMachineOverrides(MID, { archive_enabled: false, mirror_retention_days: 1 });
    session("sess-noarch-01");
    const main = upload("-w/sess-noarch-01.jsonl", '{"n":1}\n');
    await storage.runSweep();
    assert.equal(fs.existsSync(main), false);
    assert.equal(
      fs.existsSync(path.join(getTranscriptSnapshotDir(), "sess-noarch-01.jsonl.gz")),
      false
    );
    const grow = mirror.appendChunk(MID, "-w/sess-noarch-01.jsonl", 8, Buffer.from("x\n"));
    assert.equal(grow.ok, false);
    assert.equal(grow.size, 0);
    storage.updateMachineOverrides(MID, { archive_enabled: null, mirror_retention_days: null });
  });

  it("evicts the oldest closed sessions to stay under the machine quota", async () => {
    storage.updateMachineOverrides(MID, { archive_after_hours: 1000 });
    session("sess-quota-001");
    const main = upload("-w/sess-quota-001.jsonl", "q".repeat(200) + "\n");
    storage.updateMachineOverrides(MID, { machine_quota_gb: 1e-8 });
    // Over quota: the write is refused with a retry hint while space is freed.
    const refused = mirror.appendChunk(MID, "-w/other.jsonl", 0, Buffer.from("z\n"));
    assert.equal(refused.code, "QUOTA_RETRY");
    await storage.runSweep();
    assert.equal(fs.existsSync(main), false, "evicted by quota");
    assert.ok(fs.existsSync(path.join(getTranscriptSnapshotDir(), "sess-quota-001.jsonl.gz")));
    storage.updateMachineOverrides(MID, { archive_after_hours: null, machine_quota_gb: null });
  });

  it("purges every closed session's mirror on request", async () => {
    storage.updateMachineOverrides(MID, { archive_after_hours: 1000 });
    session("sess-purge-001");
    const main = upload("-w/sess-purge-001.jsonl", '{"p":1}\n');
    const res = await storage.purgeMachineMirror(MID);
    assert.ok(res.sessions >= 1);
    assert.equal(fs.existsSync(main), false);
    assert.ok(storage.machineUsage(MID).archive_bytes > 0);
    storage.updateMachineOverrides(MID, { archive_after_hours: null });
  });
});
