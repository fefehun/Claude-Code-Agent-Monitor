/**
 * @file The agent's history drain must never spin: when the socket is gone
 * (even before its `close` event ran) it stops at once, and when the
 * dashboard accepts nothing it backs off, so an agent embedded in the VS Code
 * extension host never pins that thread at 100% CPU.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const WebSocket = require("ws");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-agent-drain-"));
process.env.CCAM_STATE_DIR = path.join(ROOT, "state");
const { CcamAgent } = require("../../agent");

after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

function agentWithPending(files = 50) {
  const home = path.join(ROOT, `home-${Math.random().toString(36).slice(2)}`);
  const proj = path.join(home, "projects", "-w");
  fs.mkdirSync(proj, { recursive: true });
  for (let i = 0; i < files; i++) {
    fs.writeFileSync(path.join(proj, `s${i}.jsonl`), '{"a":1}\n');
  }
  const agent = new CcamAgent({
    serverUrl: "https://dashboard.invalid",
    token: "t",
    claudeHome: home,
    exportClaudeHome: false,
  });
  agent.uploader.backfillMs = Infinity;
  agent.uploader.since = 0;
  agent.uploader.discover();
  return agent;
}

describe("agent history drain", () => {
  it("stops at once when the socket closed but its close event has not run", async () => {
    const agent = agentWithPending();
    let sends = 0;
    // A socket that went CLOSED synchronously: `close` was never delivered.
    agent.ws = { readyState: WebSocket.CLOSED, send: () => sends++ };
    const started = Date.now();
    await assert.rejects(agent._drain(), { code: "ENOAGENT" });
    assert.ok(Date.now() - started < 1000);
    assert.equal(sends, 0);
  });

  it("gives up a pass at the first missing ack instead of trying every file", async () => {
    const agent = agentWithPending();
    let calls = 0;
    agent._sendFile = async () => {
      calls++;
      agent.ws.readyState = WebSocket.CLOSED; // the socket dies mid-pass
      return null;
    };
    agent.ws = { readyState: WebSocket.OPEN, send() {} };
    await assert.rejects(agent._drain(), { code: "ENOAGENT" });
    assert.equal(calls, 1, "one failed send, not one per pending file");
  });

  it("backs off while the dashboard accepts nothing, keeping the event loop free", async () => {
    const agent = agentWithPending(3);
    agent.ws = { readyState: WebSocket.OPEN, send() {} };
    agent._sendFile = async () => ({ ok: false, code: "DISK_LOW", size: 0 });
    let timerFired = false;
    setTimeout(() => (timerFired = true), 20);
    const drain = agent._drain().catch((err) => err);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(timerFired, "other timers still run during the drain");
    agent.ws.readyState = WebSocket.CLOSED;
    const err = await drain;
    assert.equal(err.code, "ENOAGENT");
  });
});
