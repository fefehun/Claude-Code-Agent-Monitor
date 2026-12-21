/**
 * @file Reads whole large transcripts for the transcript cache outside the HTTP
 * thread. One file per message; posts back the parse result with the byte range
 * it covers, so the cache continues incrementally from there.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const fs = require("node:fs");
const { parentPort } = require("node:worker_threads");
const TranscriptCache = require("./transcript-cache");

const cache = new TranscriptCache(1);

parentPort.on("message", (transcriptPath) => {
  try {
    const { size, mtimeMs } = fs.statSync(transcriptPath);
    const result = cache._streamRange(transcriptPath, 0, size);
    parentPort.postMessage({
      path: transcriptPath,
      entry: { mtimeMs, size, bytesRead: size, result },
    });
  } catch (err) {
    parentPort.postMessage({ path: transcriptPath, error: err.message });
  }
});
