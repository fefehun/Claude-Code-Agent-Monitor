/**
 * @file The extension's session input: which sessions a machine lets the
 * dashboard write to, finding the right terminal by process ancestry, typing a
 * multi-line message as one prompt, refusing while Claude works or a dialog is
 * open, ignoring windows without a client, reaching another window's terminal,
 * and reporting "delivered" only from the transcript.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-in-"));
process.env.CCAM_STATE_DIR = path.join(ROOT, "s");
const {
  SessionInput,
  cleanText,
  keystrokes,
  nameAllowed,
} = require("../../vscode-extension/session-input");

const ID = "11111111-2222-4333-8444-555555555555";
const CLAUDE = path.join(ROOT, "claude");
const FILE = path.join(CLAUDE, "projects", "-w", `${ID}.jsonl`);
const children = [];
/** A stand-in for the terminal's shell; its pid is a real, live process. */
function process_() {
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
  children.push(child);
  return child.pid;
}
const claudePid = process_();
const otherPid = process_();

after(() => {
  for (const c of children) c.kill("SIGKILL");
  fs.rmSync(ROOT, { recursive: true, force: true });
});

function register(over = {}) {
  fs.mkdirSync(path.join(CLAUDE, "sessions"), { recursive: true });
  const pid = over.pid || claudePid;
  fs.writeFileSync(
    path.join(CLAUDE, "sessions", `${pid}.json`),
    JSON.stringify({
      pid,
      sessionId: ID,
      name: "proxmox-workspace-manager",
      status: "idle",
      ...over,
    })
  );
}

/** A terminal that behaves like Claude Code's prompt: Enter appends to the transcript. */
function terminal(pid, { swallow = false, draft = "", onKeys = () => {} } = {}) {
  let box = draft;
  const sent = [];
  return {
    processId: Promise.resolve(pid),
    sent,
    sendText(keys, execute) {
      assert.equal(execute, false);
      sent.push(keys);
      onKeys(keys);
      if (swallow) return;
      if (keys === "\x13") return;
      if (keys === "\x1b\r") box += "\n";
      else if (keys === "\r") {
        fs.appendFileSync(FILE, `${JSON.stringify({ type: "user", message: { content: box } })}\n`);
        box = "";
      } else box += keys;
    },
  };
}

function input(terminals, { live = true, patterns = ["*workspace-manager"] } = {}) {
  return new SessionInput(
    {
      window: { terminals },
      commands: { getCommands: () => (live ? Promise.resolve([]) : new Promise(() => {})) },
    },
    { claudeDirs: () => [CLAUDE], patterns: () => patterns, confirmMs: 800, liveMs: 150 }
  );
}

const prompts = () =>
  fs
    .readFileSync(FILE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l).message.content);

let opened = [];
beforeEach(() => {
  fs.rmSync(CLAUDE, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, "");
  register();
});
afterEach(() => {
  for (const i of opened) i.dispose();
  opened = [];
});

describe("allowed session names", () => {
  it("matches names and wildcards; an empty list allows nothing", () => {
    assert.ok(nameAllowed("win-wsl2-workspace-manager", ["*workspace-manager"]));
    assert.ok(nameAllowed("abc-projekt-manager", ["x", "*-projekt-manager"]));
    assert.ok(nameAllowed("Leader", ["leader"]));
    assert.equal(nameAllowed("workspace-manager-2", ["*workspace-manager"]), false);
    assert.equal(nameAllowed("aXb", ["a.b"]), false, "only * is special");
    for (const none of [[], [""], ["  "], undefined]) assert.equal(nameAllowed("a", none), false);
    assert.equal(nameAllowed(undefined, ["*"]), false);
  });
});

describe("message text", () => {
  it("removes control characters and refuses terminal commands", () => {
    assert.equal(cleanText(" a\x03\x1b[Bb\r\nc\x9b "), "a[Bb\nc");
    for (const bad of ["", " \n ", "/exit", "!rm -rf x", "x".repeat(10_001), 5]) {
      assert.throws(() => cleanText(bad), { code: "EBADTEXT" });
    }
  });

  it("types newlines as keys and closes an open @file suggestion", () => {
    assert.deepEqual(keystrokes("a\n\nlook at @src/x"), [
      "a",
      "\x1b\r",
      "\x1b\r",
      "look at @src/x ",
    ]);
    assert.equal(keystrokes("🙂".repeat(900)).join(""), "🙂".repeat(900));
  });
});

describe("sending", () => {
  const text = "első sor: árvíztűrő\n\nmásodik 🙂";

  it("types into the session's own terminal and confirms from the transcript", async () => {
    const [other, mine] = [terminal(otherPid), terminal(claudePid)];
    const i = input([other, mine]);
    assert.deepEqual(await i.status(ID), { allowed: true, ready: true, reason: null });
    const listed = await i.list();
    assert.deepEqual(
      listed.map(({ id, ready }) => ({ id, ready })),
      [{ id: ID, ready: true }]
    );
    assert.deepEqual(await i.send(ID, text), { delivered: true, exact: true });
    assert.deepEqual(prompts(), [text]);
    assert.deepEqual(other.sent, []);
  });

  it("reports extra text and an undelivered message honestly", async () => {
    const draft = input([terminal(claudePid, { draft: "old " })]);
    assert.deepEqual(await draft.send(ID, "new"), { delivered: true, exact: false });
    const lost = input([terminal(claudePid, { swallow: true })]);
    assert.deepEqual(await lost.send(ID, "new"), { delivered: false, exact: false });
  });

  it("never types while working, while a dialog is open, or without permission", async () => {
    const t = terminal(claudePid);
    for (const [status, code] of [
      ["busy", "EBUSY"],
      ["waiting", "EWAITING"],
      [undefined, "EBUSY"],
    ]) {
      register({ status });
      assert.deepEqual(await input([t]).status(ID), { allowed: true, ready: false, reason: code });
      await assert.rejects(input([t]).send(ID, "x"), { code });
    }
    register();
    const denied = input([t], { patterns: ["other"] });
    assert.equal((await denied.status(ID)).allowed, false);
    assert.deepEqual(await denied.list(), []);
    await assert.rejects(denied.send(ID, "x"), { code: "EINPUTDISABLED", status: 403 });
    await assert.rejects(denied.sendHere(ID, "x"), { code: "EINPUTDISABLED" });
    assert.deepEqual(t.sent, []);
  });

  it("does not submit when a dialog opens in the middle of the message", async () => {
    const t = terminal(claudePid, {
      onKeys: (k) => k === "first" && register({ status: "waiting" }),
    });
    await assert.rejects(input([t]).send(ID, "first\nsecond"), { code: "EINTERRUPTED" });
    assert.ok(!t.sent.includes("\r") && !t.sent.includes("second"));
  });

  it("ignores dead registry entries and refuses a session running twice", async () => {
    register({ pid: 2 ** 22 - 3 });
    assert.equal((await input([terminal(claudePid)]).status(ID)).ready, true);
    register({ pid: otherPid });
    assert.equal((await input([terminal(claudePid)]).status(ID)).reason, "EAMBIGUOUS");
  });
});

describe("terminal state", () => {
  it("follows VS Code's list of open terminals, however slow the window is", async () => {
    const terminals = [];
    const i = input(terminals, { live: false });
    assert.equal((await i.status(ID)).reason, "ENOTERMINAL");
    terminals.push(terminal(claudePid));
    for (let k = 0; k < 3; k++) assert.equal((await i.status(ID)).ready, true);
    terminals.pop();
    assert.equal((await i.status(ID)).reason, "ENOTERMINAL");
  });
});

describe("several windows", { skip: process.platform === "win32" }, () => {
  it("skips a window that lost its client and uses the live one", async () => {
    const stale = terminal(claudePid, { swallow: true });
    const alone = input([stale], { live: false });
    assert.equal((await alone.status(ID)).ready, true, "no window is asked for the state");
    await assert.rejects(alone.send(ID, "x"), { code: "EWINDOW" });
    assert.deepEqual(stale.sent, []);

    // The live window runs in another process on a real machine; here it only
    // needs its own socket name.
    const mine = terminal(claudePid);
    const live = input([mine]);
    live.listen();
    opened.push(live);
    const renamed = path.join(path.dirname(live.socketPath), `${otherPid}.sock`);
    fs.renameSync(live.socketPath, renamed);
    live.socketPath = renamed;

    assert.equal((await alone.status(ID)).ready, true);
    assert.deepEqual(await alone.send(ID, "hello"), { delivered: true, exact: true });
    assert.deepEqual(stale.sent, []);
    // The other window applies the same rules to its own terminals.
    register({ status: "waiting" });
    await assert.rejects(alone.send(ID, "x"), { code: "EWAITING" });
    assert.equal(fs.statSync(path.dirname(renamed)).mode & 0o777, 0o700);
  });
});
