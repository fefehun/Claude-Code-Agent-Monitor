/**
 * @file Unit tests for the CCAM agent's mirror uploader (agent/uploader.js)
 * against an in-memory fake of the dashboard's file acknowledgements: only
 * complete lines of a freshly written transcript are sent, offsets resume from
 * the server's size, shrunk files are re-sent with truncate, the project filter
 * and size limit are honoured, and old sessions upload only on request.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Uploader } = require("../../agent/uploader");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-uploader-"));
process.env.CCAM_STATE_DIR = path.join(TMP, "ccam-state");
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

/** Fake dashboard: keeps mirror bytes per rel and answers like agent-hub. */
function fakeServer() {
  const files = new Map();
  const messages = [];
  return {
    files,
    messages,
    async sendFile(msg) {
      messages.push(msg);
      const data = Buffer.from(msg.data, "base64");
      if (msg.type === "file.put") {
        files.set(msg.rel, data);
        return { ok: true, size: data.length };
      }
      const current = files.get(msg.rel) || Buffer.alloc(0);
      if (msg.truncate && msg.offset === 0) {
        files.set(msg.rel, data);
        return { ok: true, size: data.length };
      }
      if (msg.offset !== current.length) {
        return { ok: false, code: "OFFSET_MISMATCH", size: current.length };
      }
      const next = Buffer.concat([current, data]);
      files.set(msg.rel, next);
      return { ok: true, size: next.length };
    },
  };
}

function projectsDir(name) {
  const dir = path.join(TMP, name, "projects");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function write(file, content, mtime) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (mtime) fs.utimesSync(file, mtime / 1000, mtime / 1000);
}

describe("agent uploader", () => {
  it("mirrors complete lines, subagent meta files, and resumes after a restart", async () => {
    const dir = projectsDir("a");
    const main = path.join(dir, "-p", "s1.jsonl");
    write(main, '{"a":1}\n{"b":');
    write(path.join(dir, "-p", "s1", "subagents", "agent-x.meta.json"), '{"agentType":"x"}');
    const server = fakeServer();
    const up = new Uploader({ projectsDir: dir, sendFile: (m) => server.sendFile(m) });
    up.discover();
    await up.pump();
    assert.equal(server.files.get("-p/s1.jsonl").toString(), '{"a":1}\n');
    assert.equal(
      server.files.get("-p/s1/subagents/agent-x.meta.json").toString(),
      '{"agentType":"x"}'
    );

    fs.appendFileSync(main, "2}\n");
    await up.pump();
    assert.equal(server.files.get("-p/s1.jsonl").toString(), '{"a":1}\n{"b":2}\n');

    // A new agent instance (restart) learns the server size from the mismatch.
    const again = new Uploader({ projectsDir: dir, sendFile: (m) => server.sendFile(m) });
    fs.appendFileSync(main, '{"c":3}\n');
    again.discover();
    await again.pump();
    await again.pump();
    assert.equal(server.files.get("-p/s1.jsonl").toString(), '{"a":1}\n{"b":2}\n{"c":3}\n');
  });

  it("re-sends a shrunk file from the start with truncate", async () => {
    const dir = projectsDir("b");
    const main = path.join(dir, "-p", "s2.jsonl");
    write(main, '{"long":"aaaaaaaaaa"}\n');
    const server = fakeServer();
    const up = new Uploader({ projectsDir: dir, sendFile: (m) => server.sendFile(m) });
    up.discover();
    await up.pump();
    write(main, '{"x":1}\n');
    await up.pump();
    assert.equal(server.files.get("-p/s2.jsonl").toString(), '{"x":1}\n');
    assert.ok(server.messages.some((m) => m.truncate === true));
  });

  it("honours the project filter and the size limit", async () => {
    const dir = projectsDir("c");
    write(path.join(dir, "-work-keep", "s3.jsonl"), '{"k":1}\n');
    write(path.join(dir, "-work-skip", "s4.jsonl"), '{"s":1}\n');
    write(path.join(dir, "-work-keep", "big.jsonl"), "x".repeat(2 * 1048576) + "\n");
    const server = fakeServer();
    const up = new Uploader({
      projectsDir: dir,
      sendFile: (m) => server.sendFile(m),
      projects: ["/work/keep"],
      maxFileMb: 1,
    });
    up.discover();
    await up.pump();
    assert.deepEqual([...server.files.keys()], ["-work-keep/s3.jsonl"]);
  });

  it("uploads old sessions only when requested", async () => {
    const dir = projectsDir("d");
    const old = Date.now() - 30 * 86400_000;
    write(path.join(dir, "-p", "old.jsonl"), '{"o":1}\n', old);
    const server = fakeServer();
    const up = new Uploader({ projectsDir: dir, sendFile: (m) => server.sendFile(m) });
    up.discover();
    await up.pump();
    assert.equal(server.files.size, 0);
    up.forceSession("old");
    up.discover();
    await up.pump();
    assert.equal(server.files.get("-p/old.jsonl").toString(), '{"o":1}\n');
  });
});
