/**
 * @file Large transcripts are read in a worker instead of blocking the server,
 * continue incrementally afterwards, and are not evicted by many small files.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const TranscriptCache = require("../lib/transcript-cache");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-cache-bg-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const LARGE = 50_000;
const line = (i) =>
  JSON.stringify({
    type: "assistant",
    uuid: `u${i}`,
    timestamp: new Date(1.7e12 + i * 1000).toISOString(),
    message: {
      id: `m${i}`,
      model: "claude-x",
      usage: { input_tokens: 1, output_tokens: 2 },
      content: [{ type: "text", text: "x".repeat(200) }],
    },
  }) + "\n";
function transcript(name, count) {
  const file = path.join(TMP, name);
  fs.writeFileSync(file, Array.from({ length: count }, (_, i) => line(i)).join(""));
  return file;
}
async function until(check) {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check());
}

describe("transcript cache with background reads", () => {
  it("reads a large file in the worker and gives the same result as a direct read", async () => {
    const file = transcript("large.jsonl", 400);
    const ready = [];
    const cache = new TranscriptCache(10, {
      background: true,
      largeFileBytes: LARGE,
      onReady: (p) => ready.push(p),
    });
    assert.equal(cache.extract(file, { periodic: true }), null);
    assert.equal(cache.isPending(file), true);
    assert.equal(cache.extract(file), null, "a hook asks while it is being read");
    await until(() => !cache.isPending(file));
    assert.deepEqual(ready, [file]);
    assert.deepEqual(cache.extract(file), new TranscriptCache().extract(file));

    fs.appendFileSync(file, line(400));
    const grown = cache.extract(file);
    assert.equal(cache.isPending(file), false, "growth is read incrementally");
    assert.deepEqual(grown.tokensByModel, new TranscriptCache().extract(file).tokensByModel);
  });

  it("does not follow up a read only a periodic scan asked for", async () => {
    const file = transcript("scan.jsonl", 400);
    let ready = 0;
    const cache = new TranscriptCache(10, {
      background: true,
      largeFileBytes: LARGE,
      onReady: () => ready++,
    });
    cache.extract(file, { periodic: true });
    await until(() => !cache.isPending(file));
    assert.equal(ready, 0);
    assert.ok(cache.extract(file, { periodic: true }));
  });

  it("evicts small files before large ones", () => {
    const large = transcript("main.jsonl", 400);
    const cache = new TranscriptCache(3, { largeFileBytes: LARGE });
    cache.extract(large);
    for (let i = 0; i < 8; i++) cache.extract(transcript(`sub${i}.jsonl`, 2));
    assert.equal(cache.size, 3);
    assert.ok(cache.getCachedEntry(large));
    assert.ok(cache.getCachedEntry(path.join(TMP, "sub7.jsonl")), "the newest stays");
  });
});
