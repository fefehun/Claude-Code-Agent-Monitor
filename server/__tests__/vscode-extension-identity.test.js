/**
 * @file The fork's VS Code extension identity (fefehun.claude-code-agent-monitor)
 * keeps every setting key of the original, so existing settings carry over,
 * and it stays passive while the original extension is still installed (the
 * two share command, view and setting ids).
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const pkg = require("../../vscode-extension/package.json");

/** Setting keys of the last release under the original identity (1.6.4). */
const PREVIOUS_SETTING_KEYS = [
  "claudeCodeAgentMonitor.serverUrl",
  "claudeCodeAgentMonitor.dashboardToken",
  "claudeCodeAgentMonitor.hookToken",
  "claudeCodeAgentMonitor.agentToken",
  "claudeCodeAgentMonitor.deviceName",
  "claudeCodeAgentMonitor.claudeDirs",
  "claudeCodeAgentMonitor.installHooks",
  "claudeCodeAgentMonitor.agent.enabled",
  "claudeCodeAgentMonitor.agent.allowWrite",
  "claudeCodeAgentMonitor.agent.allowRun",
  "claudeCodeAgentMonitor.agent.backfillDays",
  "claudeCodeAgentMonitor.agent.projects",
  "claudeCodeAgentMonitor.agent.maxFileMb",
  "claudeCodeAgentMonitor.refreshSeconds",
];

let installed = new Set();
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "vscode") {
    return {
      extensions: { getExtension: (id) => (installed.has(id) ? { id } : undefined) },
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      window: {},
      commands: {},
    };
  }
  return originalLoad.call(this, request, ...rest);
};
const { LEGACY_EXTENSION_ID, legacyExtensionActive } = require("../../vscode-extension/extension");
after(() => {
  Module._load = originalLoad;
});

function settingKeys() {
  const c = pkg.contributes.configuration;
  return Object.keys(Object.assign({}, ...(Array.isArray(c) ? c : [c]).map((x) => x.properties)));
}

describe("extension identity", () => {
  it("publishes under the fork's own id and name", () => {
    assert.equal(`${pkg.publisher}.${pkg.name}`, "fefehun.claude-code-agent-monitor");
    assert.equal(pkg.displayName, "Claude Code Agent Monitor (fefehun)");
    assert.match(pkg.repository.url, /github\.com\/fefehun\//);
  });

  it("keeps every existing setting key, so current values carry over", () => {
    const keys = new Set(settingKeys());
    for (const key of PREVIOUS_SETTING_KEYS) assert.ok(keys.has(key), `missing ${key}`);
  });

  it("stays passive while the original extension is installed", () => {
    const self = { extension: { id: "fefehun.claude-code-agent-monitor" } };
    installed = new Set();
    assert.equal(legacyExtensionActive(self), false);
    installed = new Set([LEGACY_EXTENSION_ID]);
    assert.equal(legacyExtensionActive(self), true);
    // The original itself never treats its own id as a legacy copy.
    assert.equal(legacyExtensionActive({ extension: { id: LEGACY_EXTENSION_ID } }), false);
  });
});
