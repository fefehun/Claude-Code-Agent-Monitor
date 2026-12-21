/**
 * @file Request handlers of the CCAM machine agent: everything the dashboard
 * may ask a machine to do over the agent socket. Reads (session backfill,
 * transcript images, Agent Config) are always available; configuration
 * writes need the agent's local `allowWrite` opt-in and running `claude`
 * needs `allowRun` — the dashboard's own per-machine toggles come on top, so
 * neither side alone can modify files or start processes on a machine.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const SESSION_ID_RE = /^[A-Za-z0-9._-]{8,200}$/;

// Exactly the flags the dashboard's run-spawner builds (buildArgv). Anything
// else — bypassPermissions, --dangerously-skip-permissions, --mcp-config,
// --settings, plugin dirs — is refused even when runs are allowed.
const RUN_FLAG_VALUES = {
  "--output-format": (v) => v === "stream-json",
  "--input-format": (v) => v === "stream-json",
  "--permission-mode": (v) => ["acceptEdits", "default", "plan"].includes(v),
  "--model": (v) => /^[A-Za-z0-9._:[\]-]{1,100}$/.test(v),
  "--effort": (v) => /^[a-z]{1,20}$/.test(v),
  "--resume": (v) => /^[A-Za-z0-9-]{8,}$/.test(v),
  "-p": (v) => typeof v === "string" && !v.startsWith("-"),
};
const RUN_FLAGS_BARE = new Set(["--verbose", "--include-partial-messages"]);

/** Validate a remote run's argv against the run-spawner's flag set. */
function validateRunArgv(argv) {
  if (!Array.isArray(argv)) return "invalid argv";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (typeof arg !== "string") return "invalid argv";
    if (RUN_FLAGS_BARE.has(arg)) continue;
    const check = RUN_FLAG_VALUES[arg];
    if (!check) return `flag not allowed for remote runs: ${arg}`;
    const value = argv[++i];
    if (typeof value !== "string" || !check(value)) return `value not allowed for ${arg}`;
  }
  return null;
}

function fail(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

/** Locate a session's main transcript under the machine's projects dir. */
function findSessionTranscript(projectsDir, sessionId, allowProject = null) {
  if (!SESSION_ID_RE.test(sessionId || "")) return null;
  let projects = [];
  try {
    projects = fs.readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    if (allowProject && !allowProject(project.name)) continue;
    const candidate = path.join(projectsDir, project.name, `${sessionId}.jsonl`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** True when `needle` occurs in the file (streamed, overlap-safe). */
function fileContains(file, needles) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(1024 * 1024);
    const keep = Math.max(...needles.map((n) => Buffer.byteLength(n))) + 8;
    let carry = "";
    let pos = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) return false;
      pos += n;
      const text = carry + buf.toString("utf8", 0, n);
      if (needles.some((needle) => text.includes(needle))) return true;
      carry = text.slice(-keep);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Build the handler table.
 * @param {object} ctx
 * @param {string} ctx.projectsDir
 * @param {import('./uploader').Uploader} ctx.uploader
 * @param {() => Promise<void>} ctx.drain Upload until nothing is pending.
 * @param {{write: boolean, run: boolean}} ctx.capabilities
 * @param {{status: Function, send: Function}|null} [ctx.sessionInput] Types
 *   messages into running sessions; only the VS Code extension provides it.
 */
function createHandlers(ctx) {
  const requireRun = () => {
    if (!ctx.capabilities.run) {
      throw fail("ERUNDISABLED", "remote runs are not enabled on this machine's agent", 403);
    }
  };

  return {
    async "sync.session"({ session_id: sessionId }) {
      if (!SESSION_ID_RE.test(sessionId || "")) throw fail("EBADSESSION", "invalid session id");
      ctx.uploader.forceSession(sessionId);
      ctx.uploader.discover();
      await ctx.drain();
      return { files: ctx.uploader.sessionFileCount(sessionId) };
    },

    async "sync.all"({ days } = {}) {
      ctx.uploader.forceAll(Number(days));
      ctx.uploader.discover();
      await ctx.drain();
      return { files: ctx.uploader.files.size };
    },

    async "image.read"({ session_id: sessionId, path: imagePath }) {
      if (typeof imagePath !== "string" || !path.isAbsolute(imagePath)) {
        throw fail("EBADPATH", "image path must be absolute");
      }
      if (!IMAGE_EXT.has(path.extname(imagePath).toLowerCase())) {
        throw fail("EBADPATH", "not an image", 404);
      }
      const transcript = findSessionTranscript(ctx.projectsDir, sessionId, (name) =>
        ctx.uploader.includesProject(name)
      );
      if (!transcript) throw fail("ENOTFOUND", "session transcript not found", 404);
      // Only paths the session itself references (raw or JSON-escaped).
      const escaped = JSON.stringify(imagePath).slice(1, -1);
      if (!fileContains(transcript, [imagePath, escaped])) {
        throw fail("ENOTFOUND", "image is not referenced by this session", 404);
      }
      const real = fs.realpathSync(imagePath);
      // No symlinks: the file served must be exactly the referenced path.
      if (real !== path.resolve(imagePath)) throw fail("ENOTFOUND", "image unavailable", 404);
      const st = fs.statSync(real);
      if (!st.isFile() || st.size > MAX_IMAGE_BYTES)
        throw fail("ENOTFOUND", "image unavailable", 404);
      return { data: fs.readFileSync(real).toString("base64"), size: st.size };
    },

    async ccconfig({ op, query, body }) {
      const { WRITE_OPS, runCcConfigOp } = require("../server/lib/cc-config-ops");
      if (WRITE_OPS.has(op) && !ctx.capabilities.write) {
        return {
          status: 403,
          body: {
            error: {
              code: "EWRITEDISABLED",
              message: "configuration writes are not enabled on this machine's agent",
            },
          },
        };
      }
      return runCcConfigOp(op, { query: query || {}, body: body || {} });
    },

    // Which sessions accept messages is decided on this machine (extension
    // setting remoteInput.sessions); the dashboard cannot widen it.
    async "session.input.status"({ session_id: sessionId }) {
      if (!ctx.sessionInput) return { allowed: false, ready: false, reason: "EUNSUPPORTED" };
      return ctx.sessionInput.status(sessionId);
    },

    async "session.input.list"() {
      return { sessions: ctx.sessionInput ? await ctx.sessionInput.list() : [] };
    },

    async "session.input.send"({ session_id: sessionId, text }) {
      if (!ctx.sessionInput) {
        throw fail("EINPUTDISABLED", "this machine does not accept session messages", 403);
      }
      return ctx.sessionInput.send(sessionId, text);
    },

    async "run.binary"() {
      requireRun();
      return require("../server/lib/run-local").findBinary("claude");
    },

    async "run.files"({ cwd, q }) {
      requireRun();
      const runLocal = require("../server/lib/run-local");
      let dir;
      try {
        dir = runLocal.sanitiseCwd(cwd, require("node:os").homedir());
      } catch (err) {
        throw fail(err.code || "EBADCWD", err.message);
      }
      return { items: runLocal.listFiles(dir, q) };
    },
  };
}

/**
 * Stream handlers (long-lived, bidirectional). `run.spawn` starts `claude`
 * with the argv the dashboard's run-spawner built, relays stdout/stderr and
 * exit, and accepts stdin writes and kill.
 */
function createStreamHandlers(ctx) {
  return {
    "run.spawn"(params, emit) {
      if (!ctx.capabilities.run) {
        emit("error", { message: "remote runs are not enabled on this machine's agent" });
        emit("end", null);
        return null;
      }
      const argv = Array.isArray(params?.argv) ? params.argv : null;
      const argvError = validateRunArgv(argv);
      if (argvError) {
        emit("error", { message: argvError });
        emit("end", null);
        return null;
      }
      let cwd;
      try {
        cwd = require("../server/lib/run-local").sanitiseCwd(
          params.cwd,
          require("node:os").homedir()
        );
      } catch (err) {
        emit("error", { message: err.message });
        emit("end", null);
        return null;
      }
      let spawn;
      try {
        spawn = require("cross-spawn");
      } catch {
        spawn = require("node:child_process").spawn;
      }
      const env = { ...process.env };
      delete env.CLAUDECODE;
      delete env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST;
      let child;
      try {
        child = spawn("claude", argv, {
          cwd,
          env,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (err) {
        emit("error", { message: err.message });
        emit("end", null);
        return null;
      }
      emit("spawn", { pid: child.pid || null });
      child.stdout.on("data", (c) => emit("stdout", c.toString("utf8")));
      child.stderr.on("data", (c) => emit("stderr", c.toString("utf8")));
      child.on("error", (err) => emit("error", { message: err.message }));
      child.on("exit", (code, signal) => {
        emit("exit", { code, signal });
        emit("end", null);
      });
      return {
        input(event, data) {
          if (event === "stdin" && typeof data === "string") {
            if (child.stdin.writable) child.stdin.write(data);
          } else if (event === "stdin.end") {
            try {
              child.stdin.end();
            } catch {
              /* ignore */
            }
          } else if (event === "kill") {
            const signal = data && typeof data.signal === "string" ? data.signal : "SIGTERM";
            try {
              child.kill(signal === "SIGKILL" ? "SIGKILL" : "SIGTERM");
            } catch {
              /* ignore */
            }
          }
        },
        close() {
          if (child.exitCode === null && !child.killed) {
            try {
              child.kill("SIGTERM");
            } catch {
              /* ignore */
            }
          }
        },
      };
    },
  };
}

module.exports = { createHandlers, createStreamHandlers, findSessionTranscript, validateRunArgv };
