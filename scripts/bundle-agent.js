#!/usr/bin/env node
/**
 * @file Copies the CCAM machine agent and the server modules it shares into
 * `vscode-extension/agent-runtime/` (git-ignored), preserving their relative
 * layout so the agent's `require("../server/lib/...")` paths resolve inside the
 * packaged extension. The Claude Code hook handler and installer are bundled
 * too, so the extension can install hooks without a repository checkout. Run
 * automatically by the extension's `vscode:prepublish`.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "vscode-extension", "agent-runtime");

// The agent's complete local dependency closure (node built-ins and `ws`,
// which the extension declares as a dependency, aside).
const FILES = [
  "agent/index.js",
  "agent/uploader.js",
  "agent/handlers.js",
  "agent/live-sessions.js",
  "agent/cli.js",
  "scripts/lib/machine-identity.js",
  "scripts/install-hooks.js",
  "scripts/hook-handler.js",
  "scripts/hook-transport.js",
  "server/lib/session-liveness.js",
  "server/lib/claude-home.js",
  "server/lib/snapshot-store.js",
  "server/lib/cc-config-ops.js",
  "server/lib/cc-discovery.js",
  "server/lib/cc-mutate.js",
  "server/lib/run-local.js",
];

function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const rel of FILES) {
    const src = path.join(ROOT, rel);
    const dest = path.join(OUT, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  const { version } = require(path.join(ROOT, "package.json"));
  fs.writeFileSync(path.join(OUT, "package.json"), JSON.stringify({ version }, null, 2) + "\n");
  console.log(`[bundle-agent] ${FILES.length} files → ${path.relative(ROOT, OUT)}`);
}

main();
