/**
 * @file Checks the VS Code extension's remote dashboard connection helpers:
 * server URL normalization, the `#token=` dashboard URL hand-off, and that
 * requests to a configured server carry the dashboard token header.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { it } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const {
  dashboardUrl,
  getJson,
  isReachable,
  normalizeServerUrl,
  resolveTarget,
} = require("../../vscode-extension/connection");

function fakeVscode(serverUrl, settings = {}) {
  const values = { serverUrl, ...settings };
  return {
    workspace: {
      getConfiguration: () => ({ get: (key, fallback) => values[key] ?? fallback }),
    },
  };
}

function fakeContext(token) {
  return { secrets: { get: async () => token } };
}

it("normalizes configured server URLs and rejects non-http values", () => {
  assert.equal(normalizeServerUrl(""), null);
  assert.equal(normalizeServerUrl("   "), null);
  assert.equal(normalizeServerUrl("not a url"), null);
  assert.equal(normalizeServerUrl("ftp://example.com"), null);
  assert.equal(normalizeServerUrl(42), null);
  assert.equal(normalizeServerUrl(" https://monitor.example.com/ "), "https://monitor.example.com");
  assert.equal(
    normalizeServerUrl("https://monitor.example.com/dash/?x=1#y"),
    "https://monitor.example.com/dash"
  );
});

it("keeps local mode when no server URL is configured", async () => {
  const target = await resolveTarget(fakeVscode(""), fakeContext("ignored"));
  assert.equal(target.remote, false);
  assert.equal(target.token, null);
  assert.match(target.baseUrl, /^http:\/\/localhost:4820/);
  assert.equal(dashboardUrl(target, "/sessions"), `${target.baseUrl}/sessions`);
});

it("hands the token to the embedded dashboard only through the URL fragment", async () => {
  const target = await resolveTarget(
    fakeVscode("https://monitor.example.com/"),
    fakeContext("a b&c")
  );
  assert.equal(target.remote, true);
  assert.equal(target.label, "monitor.example.com");
  assert.equal(
    dashboardUrl(target, "/sessions/x"),
    "https://monitor.example.com/sessions/x#token=a%20b%26c"
  );
  const noToken = await resolveTarget(fakeVscode("https://monitor.example.com"), fakeContext(null));
  assert.equal(dashboardUrl(noToken, "/"), "https://monitor.example.com/");
});

it("sends the dashboard token header to the configured server", async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ path: req.url, token: req.headers["x-dashboard-token"] || null });
    if (req.url === "/api/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
      return;
    }
    if (req.headers["x-dashboard-token"] !== "secret") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end('{"error":{"code":"EUNAUTHORIZED"}}');
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"total_sessions":3}');
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const good = await resolveTarget(fakeVscode(url), fakeContext("secret"));
    assert.equal(await isReachable(good), true);
    assert.deepEqual(await getJson(good, "/api/stats"), { total_sessions: 3 });

    const bad = await resolveTarget(fakeVscode(url), fakeContext("wrong"));
    await assert.rejects(getJson(bad, "/api/stats"), (e) => e.status === 401);
    assert.deepEqual(
      seen.filter((s) => s.path === "/api/stats").map((s) => s.token),
      ["secret", "wrong"]
    );
  } finally {
    server.close();
  }
});

it("prefers the Dashboard Token setting over the legacy SecretStorage token", async () => {
  const target = await resolveTarget(
    fakeVscode("https://monitor.example.com", { dashboardToken: " from-settings " }),
    fakeContext("from-secret-storage")
  );
  assert.equal(target.token, "from-settings");
  const legacy = await resolveTarget(
    fakeVscode("https://monitor.example.com", { dashboardToken: "" }),
    fakeContext("from-secret-storage")
  );
  assert.equal(legacy.token, "from-secret-storage");
});

it("reports an unreachable server as offline", async () => {
  const target = await resolveTarget(fakeVscode("http://127.0.0.1:1"), fakeContext(null));
  assert.equal(await isReachable(target), false);
});
