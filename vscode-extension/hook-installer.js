/**
 * @file Installs or removes the Claude Code hooks that report to the remote
 * dashboard, driven entirely by the extension's settings
 * (`claudeCodeAgentMonitor.installHooks`, `serverUrl`, `hookToken`,
 * `deviceName`, `claudeDirs`). The hook handler is copied from the bundled
 * `agent-runtime/` to a version-independent folder (`~/.ccam/hooks`) so hook
 * commands keep working across extension updates; the hook token is written
 * to `~/.ccam/hook-token` (0600) and referenced by path, never embedded. Each
 * Claude home's `settings.json` is backed up (`settings.json.ccam.bak`) and
 * only this dashboard's entries are added, replaced, or removed.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const RUNTIME_FILES = [
  "scripts/hook-handler.js",
  "scripts/hook-transport.js",
  "scripts/install-hooks.js",
  "scripts/lib/machine-identity.js",
  "server/lib/claude-home.js",
  "server/lib/snapshot-store.js",
];

function ccamDir() {
  return path.join(os.homedir(), ".ccam");
}

function hooksRuntimeDir() {
  return path.join(ccamDir(), "hooks");
}

function hookTokenFile() {
  return path.join(ccamDir(), "hook-token");
}

/** Bundled runtime (packaged extension) or the repository (development). */
function sourceRoot() {
  const bundled = path.join(__dirname, "agent-runtime");
  return fs.existsSync(path.join(bundled, "scripts", "hook-handler.js"))
    ? bundled
    : path.join(__dirname, "..");
}

/** Copy the hook handler and its installer into ~/.ccam/hooks. */
function syncRuntime() {
  const from = sourceRoot();
  const to = hooksRuntimeDir();
  for (const rel of RUNTIME_FILES) {
    const dest = path.join(to, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(from, rel), dest);
  }
  return to;
}

function loadInstaller() {
  const file = path.join(hooksRuntimeDir(), "scripts", "install-hooks.js");
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(hooksRuntimeDir())) delete require.cache[key];
  }
  return require(file);
}

/** Expand `~` and fall back to $CLAUDE_CONFIG_DIR / ~/.claude. */
function resolveClaudeDirs(configured) {
  const list = (Array.isArray(configured) ? configured : [])
    .filter((d) => typeof d === "string" && d.trim())
    .map((d) => path.resolve(d.trim().replace(/^~(?=[\\/]|$)/, os.homedir())));
  if (list.length) return [...new Set(list)];
  const env = process.env.CLAUDE_CONFIG_DIR || process.env.CLAUDE_HOME;
  return [
    path.resolve(
      env ? env.replace(/^~(?=[\\/]|$)/, os.homedir()) : path.join(os.homedir(), ".claude")
    ),
  ];
}

/**
 * Bring every Claude home in line with the settings. Returns a per-directory
 * report `{ dir, action: "installed"|"removed"|"unchanged"|"error", detail }`.
 */
function applyHookSettings({ enabled, serverUrl, hookToken, deviceName, claudeDirs }) {
  const dirs = resolveClaudeDirs(claudeDirs);
  const report = [];
  if (!enabled) {
    if (!fs.existsSync(path.join(hooksRuntimeDir(), "scripts", "install-hooks.js"))) {
      return dirs.map((dir) => ({ dir, action: "unchanged" }));
    }
    const installer = loadInstaller();
    for (const dir of dirs) {
      const settingsPath = path.join(dir, "settings.json");
      try {
        // Only remove what this extension installed (handler in ~/.ccam/hooks).
        const raw = fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, "utf8") : "";
        if (!raw.includes(hooksRuntimeDir().replace(/\\/g, "/"))) {
          report.push({ dir, action: "unchanged" });
          continue;
        }
        const removed = installer.uninstallHooks({ settingsPath });
        report.push({ dir, action: removed ? "removed" : "unchanged" });
      } catch (err) {
        report.push({ dir, action: "error", detail: err.message });
      }
    }
    return report;
  }
  if (!serverUrl)
    return dirs.map((dir) => ({ dir, action: "error", detail: "Server Url is not set" }));
  if (!hookToken)
    return dirs.map((dir) => ({ dir, action: "error", detail: "Hook Token is not set" }));
  fs.mkdirSync(ccamDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(hookTokenFile(), `${hookToken}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(hookTokenFile(), 0o600);
  } catch {
    /* non-POSIX */
  }
  syncRuntime();
  const installer = loadInstaller();
  for (const dir of dirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const ok = installer.installHooks(true, {
        remote: { url: serverUrl, tokenFile: hookTokenFile(), deviceName: deviceName || undefined },
        settingsPath: path.join(dir, "settings.json"),
      });
      report.push({
        dir,
        action: ok ? "installed" : "error",
        detail: ok ? undefined : "install refused",
      });
    } catch (err) {
      report.push({ dir, action: "error", detail: err.message });
    }
  }
  return report;
}

module.exports = {
  applyHookSettings,
  hookTokenFile,
  hooksRuntimeDir,
  resolveClaudeDirs,
  syncRuntime,
};
