/**
 * @file The VS Code extension sidebar's machine filter: API paths carry the
 * dashboard's `sources` scope, the choice is validated and remembered, and
 * the webview renders the picker and each session's machine name.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "vscode") {
    return {
      workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
      commands: { executeCommand() {} },
      window: {},
    };
  }
  return originalLoad.call(this, request, ...rest);
};
const { DashboardWebviewProvider } = require("../../vscode-extension/sidebar");
after(() => {
  Module._load = originalLoad;
});

function provider(initial = "") {
  const store = new Map([["ccam.machineFilter", initial]]);
  const p = new DashboardWebviewProvider(
    {
      globalState: {
        get: (k, d) => (store.has(k) ? store.get(k) : d),
        update: async (k, v) => store.set(k, v),
      },
    },
    null
  );
  p.refresh = () => {};
  return { p, store };
}

describe("extension sidebar machine filter", () => {
  it("scopes API paths and remembers a valid choice", async () => {
    const { p, store } = provider();
    assert.equal(p.scoped("/api/stats"), "/api/stats");
    await p.setMachineFilter("machine:m1");
    assert.equal(store.get("ccam.machineFilter"), "machine:m1");
    assert.equal(p.scoped("/api/sessions?limit=12"), "/api/sessions?limit=12&sources=machine%3Am1");
    await p.setMachineFilter("evil'); drop");
    assert.equal(p.machineFilter, "machine:m1", "invalid values are ignored");
    await p.setMachineFilter("");
    assert.equal(p.scoped("/api/stats"), "/api/stats");
  });

  it("renders the picker and machine names in the webview", () => {
    const { p } = provider("machine:m1");
    let posted = null;
    p.view = { webview: { postMessage: (m) => (posted = m) } };
    p.status = "Online";
    p.data = {
      stats: { total_sessions: 1 },
      analytics: {},
      sessions: [{ id: "s1", name: "S1", status: "active", machine_id: "m1" }],
      machines: [{ id: "m1", hostname: "proxmox-minipc" }],
    };
    p.pushSnapshot();
    assert.equal(posted.payload.sessions[0].machine, "proxmox-minipc");
    assert.deepEqual(posted.payload.machines, [{ value: "machine:m1", label: "proxmox-minipc" }]);

    const js = p.getHtml().match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    const els = {};
    const el = (id) =>
      (els[id] ||= {
        innerHTML: "",
        textContent: "",
        value: "",
        style: {},
        addEventListener() {},
        querySelectorAll: () => [],
        querySelector: () => null,
        setAttribute() {},
        classList: { add() {}, remove() {}, toggle() {} },
      });
    let onMessage = null;
    const sandbox = {
      document: {
        getElementById: el,
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener() {},
        body: el("body"),
      },
      window: { addEventListener: (t, h) => t === "message" && (onMessage = h) },
      acquireVsCodeApi: () => ({ postMessage() {} }),
    };
    new Function("document", "window", "acquireVsCodeApi", js)(
      sandbox.document,
      sandbox.window,
      sandbox.acquireVsCodeApi
    );
    onMessage({ data: posted });
    const html = els.content.innerHTML;
    assert.match(html, /id="machineFilter"/);
    assert.match(html, /value="machine:m1" selected/);
    assert.match(html, /badge machine[^>]*>proxmox-minipc</);
  });
});
