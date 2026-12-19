/**
 * @file Resolves which dashboard server the extension talks to and performs
 * authenticated HTTP(S) requests against it. With the
 * `claudeCodeAgentMonitor.serverUrl` setting empty the extension keeps its
 * original local behaviour (probe localhost ports 5173 / 4820). With a URL set
 * (e.g. an HTTPS reverse proxy in front of a containerised dashboard) every
 * request goes to that server and carries the dashboard token
 * (`claudeCodeAgentMonitor.dashboardToken`; a token saved by earlier versions
 * in SecretStorage is still honoured) as the `x-dashboard-token` header.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const http = require("http");
const https = require("https");
const { basePath } = require("./base-url");

const SETTINGS_SECTION = "claudeCodeAgentMonitor";
const TOKEN_SECRET_KEY = "claudeCodeAgentMonitor.dashboardToken";
const LOCAL_PROD_PORT = 4820;
const LOCAL_DEV_PORT = 5173;

/**
 * Normalize a configured server URL: trims, requires http(s), drops query,
 * fragment and trailing slashes. Returns null for an empty or invalid value.
 * @param {unknown} raw
 * @returns {string|null}
 */
function normalizeServerUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/, "");
}

/** Read the configured remote server URL (null = local mode). */
function configuredServerUrl(vscode) {
  const value = vscode.workspace.getConfiguration(SETTINGS_SECTION).get("serverUrl", "");
  return normalizeServerUrl(value);
}

/**
 * Build the connection target for this moment: remote when a server URL is
 * configured, otherwise the local server on the given port.
 * @returns {Promise<{remote: boolean, baseUrl: string, label: string, token: string|null}>}
 */
async function resolveTarget(vscode, context, localPort = LOCAL_PROD_PORT) {
  const remote = configuredServerUrl(vscode);
  if (remote) {
    const configured = vscode.workspace
      .getConfiguration(SETTINGS_SECTION)
      .get("dashboardToken", "");
    let token = typeof configured === "string" && configured.trim() ? configured.trim() : null;
    if (!token) {
      try {
        token = (await context.secrets.get(TOKEN_SECRET_KEY)) || null;
      } catch {
        token = null;
      }
    }
    return { remote: true, baseUrl: remote, label: new URL(remote).host, token };
  }
  return {
    remote: false,
    baseUrl: `http://localhost:${localPort}${basePath()}`,
    label: `localhost:${localPort}`,
    token: null,
  };
}

/**
 * Perform one request against `target.baseUrl + path`. Resolves with
 * `{ status, body }` (body parsed as JSON when possible); rejects on network
 * errors and timeouts.
 */
function requestTarget(target, path, { method = "GET", timeout = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(`${target.baseUrl}${path}`);
    } catch (e) {
      reject(e);
      return;
    }
    const transport = url.protocol === "https:" ? https : http;
    const headers = {};
    if (target.token) headers["x-dashboard-token"] = target.token;
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      fn(value);
    };
    const req = transport.request(url, { method, headers, timeout }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        let body = data;
        try {
          body = data ? JSON.parse(data) : null;
        } catch {
          /* keep raw text */
        }
        finish(resolve, { status: res.statusCode || 0, body });
      });
    });
    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    req.on("error", (e) => finish(reject, e));
    req.end();
  });
}

/** GET JSON; rejects unless the status is 2xx. Error carries `.status`. */
async function getJson(target, path, timeout) {
  const res = await requestTarget(target, path, { timeout });
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.body;
}

/** True when the target answers its health endpoint (any HTTP response for local dev). */
async function isReachable(target) {
  try {
    const res = await requestTarget(target, "/api/health", { timeout: 2500 });
    return res.status > 0 && res.status < 500;
  } catch {
    return false;
  }
}

/**
 * URL to embed for a dashboard route. In remote mode the token travels in the
 * URL fragment (`#token=`), which the dashboard saves and strips on load; the
 * fragment is never sent to the server or written to proxy logs.
 */
function dashboardUrl(target, suffix = "/") {
  const route = suffix && suffix.startsWith("/") ? suffix : `/${suffix || ""}`;
  const fragment =
    target.remote && target.token ? `#token=${encodeURIComponent(target.token)}` : "";
  return `${target.baseUrl}${route}${fragment}`;
}

module.exports = {
  LOCAL_DEV_PORT,
  LOCAL_PROD_PORT,
  SETTINGS_SECTION,
  TOKEN_SECRET_KEY,
  configuredServerUrl,
  dashboardUrl,
  getJson,
  isReachable,
  normalizeServerUrl,
  requestTarget,
  resolveTarget,
};
