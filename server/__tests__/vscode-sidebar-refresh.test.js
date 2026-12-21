/**
 * @file The VS Code extension sidebar refreshes at the configured period
 * (claudeCodeAgentMonitor.refreshSeconds, clamped to 5–600 s), skips a hidden
 * view, starts as "Connecting", and only reports the dashboard offline after
 * several consecutive failed refreshes (keeping the last data meanwhile).
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const config = new Map();
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "vscode") {
    return {
      workspace: {
        getConfiguration: () => ({ get: (k, d) => (config.has(k) ? config.get(k) : d) }),
      },
      commands: { executeCommand() {} },
      window: {},
    };
  }
  return originalLoad.call(this, request, ...rest);
};
const {
  DashboardWebviewProvider,
  refreshIntervalMs,
  OFFLINE_AFTER_FAILURES,
} = require("../../vscode-extension/sidebar");
after(() => {
  Module._load = originalLoad;
});

const provider = () =>
  new DashboardWebviewProvider({ globalState: { get: () => undefined, update: async () => {} } });

describe("extension sidebar refresh", () => {
  it("reads the refresh period from the settings, clamped to 5–600 s", () => {
    config.clear();
    assert.equal(refreshIntervalMs(), 15_000, "default 15 s");
    config.set("refreshSeconds", 60);
    assert.equal(refreshIntervalMs(), 60_000);
    config.set("refreshSeconds", 1);
    assert.equal(refreshIntervalMs(), 5_000);
    config.set("refreshSeconds", 99_999);
    assert.equal(refreshIntervalMs(), 600_000);
    config.set("refreshSeconds", "nonsense");
    assert.equal(refreshIntervalMs(), 15_000);
    config.clear();
  });

  it("starts as connecting and goes offline only after repeated failures", () => {
    const p = provider();
    assert.equal(p.status, "Connecting");
    p.markReachable();
    p.data.stats = { total_sessions: 3 };
    for (let i = 1; i < OFFLINE_AFTER_FAILURES; i++) {
      p.markUnreachable({ endpoint: "x" });
      assert.equal(p.status, "Online", `still online after ${i} failure(s)`);
      assert.equal(p.data.reconnecting, true);
      assert.deepEqual(p.data.stats, { total_sessions: 3 }, "last data kept");
    }
    p.markUnreachable({ endpoint: "x" });
    assert.equal(p.status, "Offline");
    assert.deepEqual(p.data, { endpoint: "x" });
    p.markReachable();
    assert.equal(p.status, "Online");
    assert.equal(p.failures, 0);
  });

  it("does not refresh a hidden view", async () => {
    config.set("refreshSeconds", 5);
    const p = provider();
    let refreshes = 0;
    p.refresh = () => {
      refreshes++;
      return Promise.resolve();
    };
    p.view = { visible: false };
    p.restartPolling();
    await new Promise((r) => setTimeout(r, 5200));
    assert.equal(refreshes, 0);
    p.view.visible = true;
    await new Promise((r) => setTimeout(r, 5200));
    assert.equal(refreshes, 1);
    clearInterval(p._pollHandle);
    config.clear();
  });
});
