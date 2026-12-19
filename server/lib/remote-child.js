/**
 * @file ChildProcess-shaped adapter for a `claude` process that a CCAM machine
 * agent runs on another machine (Run page, remote mode). It exposes the subset
 * run-spawner.js uses — `stdout`/`stderr` streams, a writable `stdin`,
 * `kill()`, `pid`, `killed`, and `exit`/`error` events — backed by an
 * agent-hub stream, so the spawner's parsing, broadcasting, and persistence
 * stay identical for local and remote runs.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { EventEmitter } = require("node:events");
const { PassThrough, Writable } = require("node:stream");

class RemoteChild extends EventEmitter {
  /**
   * @param {object} hub agent-hub module (injected for tests)
   * @param {string} machineId
   * @param {{argv: string[], cwd: string}} spec
   */
  constructor(hub, machineId, spec) {
    super();
    this.machineId = machineId;
    this.pid = null;
    this.killed = false;
    this.exitCode = null;
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this._ended = false;
    const self = this;
    this.stdin = new Writable({
      write(chunk, _enc, cb) {
        self._stream?.send("stdin", Buffer.from(chunk).toString("utf8"));
        cb();
      },
      final(cb) {
        self._stream?.send("stdin.end", null);
        cb();
      },
    });
    this._stream = hub.openStream(machineId, "run.spawn", spec, (event, data) =>
      this._onEvent(event, data)
    );
  }

  _finish(code, signal) {
    if (this._ended) return;
    this._ended = true;
    this.exitCode = code;
    this.stdout.end();
    this.stderr.end();
    this.emit("exit", code, signal);
    this._stream?.close();
  }

  _onEvent(event, data) {
    switch (event) {
      case "spawn":
        this.pid = data && Number.isInteger(data.pid) ? data.pid : null;
        this.emit("spawn");
        break;
      case "stdout":
        if (typeof data === "string") this.stdout.write(data);
        break;
      case "stderr":
        if (typeof data === "string") this.stderr.write(data);
        break;
      case "exit":
        this._finish(data && Number.isInteger(data.code) ? data.code : null, data?.signal || null);
        break;
      case "error": {
        const message = (data && data.message) || "remote run failed";
        if (!this._ended) {
          this.emit("error", new Error(message));
          this._finish(null, null);
        }
        break;
      }
      default:
        break;
    }
  }

  kill(signal = "SIGTERM") {
    if (this._ended) return false;
    this.killed = true;
    return this._stream ? this._stream.send("kill", { signal }) : false;
  }
}

module.exports = { RemoteChild };
