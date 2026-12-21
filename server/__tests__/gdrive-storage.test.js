/**
 * @file Tests for the Google Drive storage tier of the machine mirrors against
 * a fake rclone remote-control server (a local folder plays Drive and the
 * Drive mount): a closed session's mirror is freed only after its archive is
 * uploaded and verified, a failed verification keeps every local copy, the
 * Conversation reads the archive through the mount, the free-disk floor
 * pauses uploads instead of filling the disk, and database backups land on
 * Drive with retention.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-gdrive-"));
const DATA = path.join(TMP, "data");
const DRIVE = path.join(TMP, "drive");
fs.mkdirSync(DRIVE, { recursive: true });
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = DATA;
process.env.CLAUDE_HOME = path.join(TMP, "home");
process.env.DASHBOARD_GDRIVE_MOUNT = DRIVE;
process.env.DASHBOARD_GDRIVE_DATA_DIR = DATA;
process.env.DASHBOARD_GDRIVE_RC_PASS = "rc-pass";

let corruptUploads = false;
const calls = [];
/** rclone background jobs. */
const jobs = [];
/** While set, jobs run until the test finishes them. */
let holdJobs = false;
const heldJobs = [];
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const cmd = req.url.slice(1);
    const p = body ? JSON.parse(body) : {};
    calls.push(cmd);
    const ok = (obj) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    const fail = (status, error) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error }));
    };
    if (req.headers.authorization !== `Basic ${Buffer.from("ccam:rc-pass").toString("base64")}`) {
      return fail(401, "unauthorized");
    }
    const remote = (r) =>
      path.join(
        DRIVE,
        ...String(r || "")
          .split("/")
          .filter(Boolean)
      );
    if (p._async) {
      const jobid = jobs.length + 1;
      jobs.push({ id: jobid, group: p._group || `job/${jobid}`, command: cmd, finished: false });
      const finish = () => {
        const job = jobs[jobid - 1];
        try {
          if (cmd === "operations/copyfile") {
            const dest = remote(p.dstRemote);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            const src = fs.readFileSync(path.join(p.srcFs, p.srcRemote));
            fs.writeFileSync(dest, corruptUploads ? Buffer.concat([src, Buffer.from("x")]) : src);
          } else if (/fail/.test(p.srcFs)) throw new Error("upload refused");
          Object.assign(job, { finished: true, success: true });
        } catch (err) {
          Object.assign(job, { finished: true, success: false, error: err.message });
        }
      };
      if (holdJobs) heldJobs.push(finish);
      else setTimeout(finish, 20);
      return ok({ jobid });
    }
    switch (cmd) {
      case "job/list":
        return ok({ jobids: jobs.map((j) => j.id) });
      case "job/status":
        return ok(jobs[p.jobid - 1]);
      case "operations/about":
        return ok({ total: 1 });
      case "vfs/forget":
        return ok({ forgotten: [p.dir] });
      case "operations/mkdir":
        fs.mkdirSync(remote(p.remote), { recursive: true });
        return ok({});
      case "operations/stat": {
        const file = remote(p.remote);
        if (!fs.existsSync(file)) return ok({ item: null });
        const buf = fs.readFileSync(file);
        return ok({
          item: {
            Size: buf.length,
            Hashes: { md5: crypto.createHash("md5").update(buf).digest("hex") },
          },
        });
      }
      case "operations/deletefile":
        fs.rmSync(remote(p.remote), { force: true });
        return ok({});
      case "operations/purge":
        fs.rmSync(remote(p.remote), { recursive: true, force: true });
        return ok({});
      case "operations/list": {
        const dir = remote(p.remote);
        const list = fs.existsSync(dir)
          ? fs.readdirSync(dir, { withFileTypes: true }).map((d) => ({
              Name: d.name,
              IsDir: d.isDirectory(),
            }))
          : [];
        return ok({ list });
      }
      default:
        return fail(404, `unknown ${cmd}`);
    }
  });
});

let db;
let storage;
let mirror;
const MID = "machine-gdrive-0001";
const OLD = new Date(Date.now() - 3 * 86400_000).toISOString();

function session(id) {
  db.prepare(
    `INSERT INTO sessions (id, name, status, cwd, started_at, ended_at, updated_at, machine_id, transcript_path)
     VALUES (?, ?, 'completed', '/w', ?, ?, ?, ?, ?)`
  ).run(
    id,
    id,
    OLD,
    OLD,
    OLD,
    MID,
    path.join(DATA, "machines", MID, "projects", "-w", `${id}.jsonl`)
  );
}

function upload(rel, text) {
  const res = mirror.appendChunk(MID, rel, 0, Buffer.from(text), { truncate: true });
  assert.equal(res.ok, true, JSON.stringify(res));
  fs.utimesSync(res.abs, new Date(Date.parse(OLD)), new Date(Date.parse(OLD)));
  return res.abs;
}

before(async () => {
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  process.env.DASHBOARD_GDRIVE_RC_URL = `http://127.0.0.1:${fake.address().port}`;
  ({ db } = require("../db"));
  storage = require("../lib/mirror-storage");
  mirror = require("../lib/machine-mirror");
  db.prepare("INSERT INTO machines (id, hostname) VALUES (?, 'box')").run(MID);
  await require("../lib/gdrive").ensureLayout();
});

after(() => {
  fake.close();
  db.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("Google Drive storage tier", () => {
  it("frees the mirror only after the archive is verified on Drive", async () => {
    session("sess-drive-0001");
    const main = upload("-w/sess-drive-0001.jsonl", '{"a":1}\n');
    upload("-w/sess-drive-0001/subagents/agent-x.jsonl", '{"s":1}\n');
    upload("-w/sess-drive-0001/subagents/agent-x.meta.json", '{"agentType":"x"}');
    await storage.runSweep();
    assert.equal(fs.existsSync(main), false, "mirror freed");
    const remoteMain = path.join(DRIVE, "archive", MID, "sess-drive-0001.jsonl.gz");
    assert.ok(fs.existsSync(remoteMain), "archive on Drive");
    assert.ok(
      fs.existsSync(
        path.join(DRIVE, "archive", MID, "sess-drive-0001", "subagents", "agent-x.meta.json")
      )
    );
    assert.equal(storage.mountedArchiveFile(MID, "sess-drive-0001.jsonl"), remoteMain);
    const local = path.join(DATA, "transcripts", "sess-drive-0001.jsonl.gz");
    assert.equal(fs.existsSync(local), false, "local archive removed after verification");
    assert.ok(calls.includes("vfs/forget"), "mount directory cache refreshed after upload");
  });

  it("restores a resumed session from the Drive archive", async () => {
    const rel = "-w/sess-drive-0001.jsonl";
    assert.equal(mirror.appendChunk(MID, rel, 8, Buffer.from('{"b":2}\n')).code, "RESTORING");
    await storage.waitForRestore(MID, rel);
    const res = mirror.appendChunk(MID, rel, 8, Buffer.from('{"b":2}\n'));
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(res.abs, "utf8"), '{"a":1}\n{"b":2}\n');
  });

  it("keeps a verified local archive when the upload cannot be verified", async () => {
    corruptUploads = true;
    try {
      session("sess-drive-0002");
      upload("-w/sess-drive-0002.jsonl", '{"c":3}\n');
      await storage.runSweep();
      // The transcript was compressed (and verified) into the local archive,
      // which stays until Drive verifiably holds it.
      assert.ok(fs.existsSync(path.join(DATA, "transcripts", "sess-drive-0002.jsonl.gz")));
      assert.ok(storage.storageStatus && (await storage.storageStatus()).pending_upload_bytes > 0);
    } finally {
      corruptUploads = false;
    }
    await storage.runSweep();
    assert.ok(fs.existsSync(path.join(DRIVE, "archive", MID, "sess-drive-0002.jsonl.gz")));
  });

  it("checkpoints running sessions to Drive and archives them when idle", async () => {
    const zlib = require("node:zlib");
    const id = "sess-run-0001";
    const rel = `-w/${id}.jsonl`;
    session(id);
    db.prepare("UPDATE sessions SET status = 'active', ended_at = NULL WHERE id = ?").run(id);
    const partsDir = path.join(DRIVE, "archive", MID, "parts", `${id}.jsonl`);
    const main = mirror.appendChunk(MID, rel, 0, Buffer.from('{"r":1}\n'), { truncate: true }).abs;
    const recent = new Date();
    fs.utimesSync(main, recent, recent);

    // First checkpoint: everything so far; second: only the new bytes.
    assert.equal((await storage.runCheckpoints()).bytes, 8);
    assert.equal(mirror.appendChunk(MID, rel, 8, Buffer.from('{"r":2}\n')).ok, true);
    assert.equal((await storage.runCheckpoints()).bytes, 8);
    assert.equal((await storage.runCheckpoints()).bytes, 0, "nothing new, nothing uploaded");
    const parts = fs.readdirSync(partsDir).sort();
    assert.deepEqual(parts, ["000000000000000.jsonl.gz", "000000000000008.jsonl.gz"]);
    // The parts concatenate into one valid gzip of the whole transcript.
    const joined = Buffer.concat(parts.map((n) => fs.readFileSync(path.join(partsDir, n))));
    assert.equal(zlib.gunzipSync(joined).toString(), '{"r":1}\n{"r":2}\n');

    // Idle for longer than active_idle_hours: archived to Drive, parts
    // replaced by the full archive, mirror freed.
    const old = new Date(Date.parse(OLD));
    fs.utimesSync(main, old, old);
    await storage.runSweep();
    assert.equal(fs.existsSync(main), false, "idle running mirror freed");
    const archived = path.join(DRIVE, "archive", MID, `${id}.jsonl.gz`);
    assert.equal(zlib.gunzipSync(fs.readFileSync(archived)).toString(), '{"r":1}\n{"r":2}\n');
    assert.equal(fs.existsSync(partsDir), false, "parts superseded by the archive");
    assert.equal(fs.existsSync(path.join(DATA, "transcripts", `${id}.jsonl.gz`)), false);

    // It writes again: streamed back from Drive, then the next checkpoint
    // continues after the archived bytes.
    assert.equal(mirror.appendChunk(MID, rel, 16, Buffer.from('{"r":3}\n')).code, "RESTORING");
    await storage.waitForRestore(MID, rel);
    assert.equal(mirror.appendChunk(MID, rel, 16, Buffer.from('{"r":3}\n')).ok, true);
    assert.equal((await storage.runCheckpoints()).bytes, 8);
    assert.deepEqual(fs.readdirSync(partsDir), ["000000000000016.jsonl.gz"]);
  });

  it("pauses uploads below the free-disk floor instead of filling the disk", () => {
    storage.updateGlobalSettings({ min_free_disk_gb: 1e9 });
    try {
      const res = mirror.appendChunk(MID, "-w/new.jsonl", 0, Buffer.from("x\n"));
      assert.equal(res.ok, false);
      assert.equal(res.code, "DISK_LOW");
    } finally {
      storage.updateGlobalSettings({ min_free_disk_gb: null });
    }
  });

  it("backs the database up to Drive and prunes old backups", async () => {
    fs.mkdirSync(path.join(DRIVE, "db-backups", "2000-01-01-00-00"), { recursive: true });
    const ok = await storage.runDbBackup({ force: true });
    assert.equal(ok, true);
    const dirs = fs.readdirSync(path.join(DRIVE, "db-backups"));
    assert.ok(!dirs.includes("2000-01-01-00-00"), "expired backup pruned");
    assert.equal(dirs.length, 1);
    assert.ok(fs.existsSync(path.join(DRIVE, "db-backups", dirs[0], "dashboard.db.gz")));
  });

  it("copies a folder as a background job and joins one that is still running", async () => {
    const { copyDir } = require("../lib/gdrive");
    const copies = () => jobs.filter((j) => j.command === "sync/copy").length;
    await copyDir("/envbackups", "backups");
    assert.equal(copies(), 1);
    holdJobs = true;
    const first = copyDir("/envbackups", "backups");
    while (copies() < 2) await new Promise((r) => setTimeout(r, 5));
    const listed = calls.filter((c) => c === "job/list").length;
    const second = copyDir("/envbackups", "backups");
    while (calls.filter((c) => c === "job/list").length === listed)
      await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 100));
    holdJobs = false;
    heldJobs.forEach((finish) => finish());
    await Promise.all([first, second]);
    assert.equal(copies(), 2, "the second caller waited for the running copy");
    await assert.rejects(copyDir("/fail", "backups"), /upload refused/);
  });
});
