/**
 * @file Import parsing keeps memory bounded on huge transcripts: main
 * transcript tool inputs are dropped except the Agent fields the subagent
 * import reads, and subagent tool inputs/results are capped while parsing
 * (exactly once). A 1.4 GB history used to exhaust the server heap.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-import-memory-"));
process.env.DASHBOARD_DB_PATH = path.join(TMP, "dashboard.db");
process.env.DASHBOARD_DATA_DIR = path.join(TMP, "data");
process.env.CLAUDE_HOME = path.join(TMP, "claude");
const {
  importFromDirectory,
  parseSessionFile,
  parseSubagentFile,
} = require("../../scripts/import-history");
const dbModule = require("../db");

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const big = "x".repeat(200_000);
const assistant = (content, ts = "2026-12-20T10:00:00.000Z") =>
  JSON.stringify({
    type: "assistant",
    timestamp: ts,
    cwd: "/w",
    message: { model: "claude-opus-5-5", content },
  });

describe("import memory bounds", () => {
  it("keeps only the Agent fields of main-transcript tool inputs", async () => {
    const file = path.join(TMP, "11111111-1111-1111-1111-111111111111.jsonl");
    fs.writeFileSync(
      file,
      [
        assistant([{ type: "tool_use", name: "Write", input: { file_path: "/a", content: big } }]),
        assistant([
          {
            type: "tool_use",
            name: "Agent",
            input: { description: "Review", subagent_type: "reviewer", prompt: big, extra: big },
          },
        ]),
      ].join("\n") + "\n"
    );
    const parsed = await parseSessionFile(file);
    const [write, agent] = parsed.toolUses;
    assert.equal(write.name, "Write");
    assert.equal(write.input, null, "non-Agent inputs are not retained");
    assert.deepEqual(Object.keys(agent.input).sort(), ["description", "prompt", "subagent_type"]);
    assert.equal(agent.input.prompt.length, 500);
    assert.equal(agent.input.subagent_type, "reviewer");
  });

  it("caps subagent tool inputs and results once while parsing", async () => {
    const dir = path.join(TMP, "22222222-2222-2222-2222-222222222222", "subagents");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "agent-abc.jsonl");
    fs.writeFileSync(
      file,
      [
        assistant([{ type: "tool_use", id: "t1", name: "Write", input: { content: big } }]),
        JSON.stringify({
          type: "user",
          timestamp: "2026-12-20T10:00:01.000Z",
          message: { content: [{ type: "tool_result", tool_use_id: "t1", content: big }] },
        }),
      ].join("\n") + "\n"
    );
    const parsed = await parseSubagentFile(file);
    const [event] = parsed.toolEvents;
    assert.equal(event.tool_input._truncated, true);
    assert.ok(typeof event.tool_input.preview === "string", "a single, not nested, truncation");
    assert.ok(event.tool_response.length < big.length);
    assert.match(event.tool_response, /…\[truncated\]$/);
  });

  it("writes subagent tool events after the session import, once", async () => {
    const root = path.join(TMP, "dir-import");
    const project = path.join(root, "-w");
    const sid = "33333333-3333-3333-3333-333333333333";
    const subDir = path.join(project, sid, "subagents");
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(
      path.join(project, `${sid}.jsonl`),
      [
        JSON.stringify({
          type: "user",
          timestamp: "2026-12-20T10:00:00.000Z",
          cwd: "/w",
          message: { content: "hi" },
        }),
        assistant([{ type: "text", text: "ok" }], "2026-12-20T10:00:01.000Z"),
      ].join("\n") + "\n"
    );
    fs.writeFileSync(
      path.join(subDir, "agent-sub1.jsonl"),
      [
        assistant(
          [{ type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "/a" } }],
          "2026-12-20T10:00:02.000Z"
        ),
        JSON.stringify({
          type: "user",
          timestamp: "2026-12-20T10:00:03.000Z",
          message: { content: [{ type: "tool_result", tool_use_id: "tu-1", content: "text" }] },
        }),
      ].join("\n") + "\n"
    );
    const toolEvents = () =>
      dbModule.db
        .prepare(
          `SELECT event_type FROM events WHERE session_id = ? AND event_type IN ('PreToolUse','PostToolUse')
             AND json_extract(data, '$.tool_use_id') = 'tu-1' ORDER BY event_type`
        )
        .all(sid)
        .map((r) => r.event_type);
    await importFromDirectory(dbModule, root, { isExcludedSession: () => false });
    assert.deepEqual(toolEvents(), ["PostToolUse", "PreToolUse"]);
    await importFromDirectory(dbModule, root, { isExcludedSession: () => false });
    assert.deepEqual(toolEvents(), ["PostToolUse", "PreToolUse"], "re-import adds nothing");
  });
});
