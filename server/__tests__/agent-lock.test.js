/**
 * @file The agent's machine lock is kept fresh on its own timer (also while
 * offline or reconnecting), and an agent that finds another live agent
 * holding the lock steps aside instead of fighting it for the dashboard
 * connection (two windows on one machine used to replace each other).
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const WebSocket = require("ws");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-agent-lock-"));
process.env.CCAM_STATE_DIR = path.join(ROOT, "state");
const { CcamAgent } = require("../../agent");

after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

function agent() {
  const home = path.join(ROOT, `home-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(path.join(home, "projects"), { recursive: true });
  const a = new CcamAgent({
    serverUrl: "https://dashboard.invalid",
    token: "t",
    claudeHome: home,
    exportClaudeHome: false,
  });
  a.stopped = false;
  return a;
}

/** The lock of another live, connected agent of the same kind. */
const holder = (over = {}) => ({
  pid: process.ppid,
  at: Date.now(),
  client: "cli",
  version: "1.9.0",
  offlineSince: null,
  ...over,
});
const tick = (a) => a.lockTimer._onTimeout();
const readLock = (a) => JSON.parse(fs.readFileSync(a.lock.file, "utf8"));

describe("agent machine lock", () => {
  it("keeps its lock fresh while not connected", () => {
    const a = agent();
    assert.equal(a.lock.tryAcquire(), true);
    fs.writeFileSync(a.lock.file, JSON.stringify({ pid: process.pid, at: Date.now() - 25_000 }));
    a.ws = null; // offline / reconnecting: the upload loop is not running
    a._startLockHeartbeat();
    tick(a);
    assert.ok(Date.now() - readLock(a).at < 2000, "heartbeat refreshed the lock");
    a.stop();
  });

  it("steps aside when another live agent holds a fresh lock", () => {
    const a = agent();
    assert.equal(a.lock.tryAcquire(), true);
    // Another window's agent (a live process) took the lock over.
    fs.writeFileSync(a.lock.file, JSON.stringify(holder({ version: a.version })));
    let closed = null;
    a.ws = { readyState: WebSocket.OPEN, close: (code, reason) => (closed = [code, reason]) };
    a._startLockHeartbeat();
    tick(a);
    assert.equal(a.state, "standby");
    assert.deepEqual(closed, [1000, "standby"]);
    assert.equal(readLock(a).pid, process.ppid, "the other agent keeps its lock");
    a.ws = null;
    a.stop();
  });

  it("replaces an older build or a holder stuck offline, never a healthy equal or newer one", () => {
    const a = agent();
    a.lock.version = "1.9.0";
    const minutesAgo = (n) => Date.now() - n * 60_000;
    for (const [other, takes] of [
      [{ pid: process.ppid, at: Date.now() }, true], // before 1.9.0: no version
      [holder({ version: "1.8.10" }), true],
      [holder(), false],
      [holder({ version: "1.10.0" }), false],
      [holder({ offlineSince: minutesAgo(1) }), false],
      [holder({ offlineSince: minutesAgo(2) }), true],
      [holder({ version: "1.10.0", offlineSince: minutesAgo(2) }), true],
      // The extension's and the CLI's version numbers are unrelated.
      [holder({ client: "vscode", version: "1.0.0" }), false],
    ]) {
      fs.mkdirSync(path.dirname(a.lock.file), { recursive: true });
      fs.writeFileSync(a.lock.file, JSON.stringify(other));
      assert.equal(a.lock.tryAcquire(), takes, JSON.stringify(other));
      assert.equal(readLock(a).pid, takes ? process.pid : process.ppid);
    }
    a.stop();
  });

  it("tells others in the lock since when it has been offline", () => {
    const a = agent();
    a.lock.offlineSince = Date.now() - 600_000;
    assert.equal(a.lock.tryAcquire(), true);
    const since = readLock(a).offlineSince;
    assert.ok(Date.now() - since < 2000, "a new holder gets the full time to connect");
    a._setState("connecting");
    a.lock.tryAcquire();
    assert.equal(readLock(a).offlineSince, since, "retries do not restart the clock");
    a._setState("online");
    a.lock.tryAcquire();
    assert.equal(readLock(a).offlineSince, null);
    a.stop();
  });

  it("stops the heartbeat with the agent", () => {
    const a = agent();
    a._startLockHeartbeat();
    assert.ok(a.lockTimer);
    a.stop();
    assert.equal(a.lockTimer, null);
  });

  it("drops a connection the dashboard has been silent on and reconnects", () => {
    const a = agent();
    let terminated = false;
    a.ws = { readyState: WebSocket.OPEN, terminate: () => (terminated = true) };
    a.lastHeard = Date.now();
    assert.equal(a._checkServerSilence(), false, "recent ping: keep the connection");
    assert.equal(terminated, false);
    a.lastHeard = Date.now() - 120_000;
    assert.equal(a._checkServerSilence(), true);
    assert.equal(terminated, true, "silent socket terminated so the close handler reconnects");
    a.ws = null;
    a.stop();
  });

  it("abandons an attempt that never completes and frees the machine", async () => {
    // Accepts connections but never answers the dashboard hello.
    const { WebSocketServer } = WebSocket;
    const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    let attempts = 0;
    wss.on("connection", () => attempts++);
    await new Promise((r) => wss.on("listening", r));
    const home = path.join(ROOT, "home-hang");
    fs.mkdirSync(path.join(home, "projects"), { recursive: true });
    const a = new CcamAgent({
      serverUrl: `http://127.0.0.1:${wss.address().port}`,
      token: "t",
      claudeHome: home,
      exportClaudeHome: false,
      connectTimeoutMs: 200,
    });
    a.start();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(a.state, "connecting");
    assert.equal(fs.existsSync(a.lock.file), true);
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(attempts, 1);
    assert.equal(a.state, "offline");
    assert.equal(fs.existsSync(a.lock.file), false, "another window may take over");
    a.stop();
    wss.close();
  });
});
