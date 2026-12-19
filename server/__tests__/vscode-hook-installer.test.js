/**
 * @file Tests for the VS Code extension's settings-driven hook installer and
 * the shared machine identity: hooks are installed into every configured
 * Claude home (other hooks kept, settings backed up, token referenced by file),
 * removed again when the setting is turned off, refused without a hook token,
 * and two homes sharing one `projects/` folder resolve to one machine.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-ext-hooks-"));
const realHome = os.homedir;
os.homedir = () => TMP;
process.env.CCAM_STATE_DIR = path.join(TMP, "state");

const { applyHookSettings, hookTokenFile } = require("../../vscode-extension/hook-installer");
const { getMachineIdentity } = require("../../scripts/lib/machine-identity");

const HOME_A = path.join(TMP, ".claude");
const HOME_B = path.join(TMP, ".claude-alter");

before(() => {
  fs.mkdirSync(path.join(HOME_A, "projects"), { recursive: true });
  fs.mkdirSync(HOME_B, { recursive: true });
  fs.symlinkSync(path.join(HOME_A, "projects"), path.join(HOME_B, "projects"));
  fs.writeFileSync(
    path.join(HOME_A, "settings.json"),
    JSON.stringify({
      theme: "dark",
      hooks: { SessionEnd: [{ hooks: [{ type: "command", command: "claude-sync sync-push" }] }] },
    })
  );
});

after(() => {
  os.homedir = realHome;
  fs.rmSync(TMP, { recursive: true, force: true });
});

const read = (home) => JSON.parse(fs.readFileSync(path.join(home, "settings.json"), "utf8"));

describe("settings-driven hook installer", () => {
  it("refuses to install without a hook token", () => {
    const report = applyHookSettings({
      enabled: true,
      serverUrl: "https://monitor.example.com",
      hookToken: "",
      claudeDirs: [HOME_A],
    });
    assert.equal(report[0].action, "error");
    assert.match(report[0].detail, /Hook Token/);
  });

  it("installs into every Claude home and keeps other hooks", () => {
    const report = applyHookSettings({
      enabled: true,
      serverUrl: "https://monitor.example.com",
      hookToken: "hook-secret",
      deviceName: "build-box",
      claudeDirs: [HOME_A, HOME_B],
    });
    assert.deepEqual(
      report.map((r) => r.action),
      ["installed", "installed"]
    );
    const a = read(HOME_A);
    assert.equal(a.theme, "dark");
    assert.equal(a.hooks.SessionEnd.length, 2, "claude-sync hook kept");
    const command = a.hooks.UserPromptSubmit[0].hooks[0].command;
    assert.match(command, /CCAM_DASHBOARD_URL='https:\/\/monitor\.example\.com'/);
    assert.match(command, /CCAM_DEVICE_NAME='build-box'/);
    assert.ok(command.includes(path.join(TMP, ".ccam", "hooks")));
    assert.ok(!command.includes("hook-secret"), "token is referenced by file only");
    assert.equal(fs.readFileSync(hookTokenFile(), "utf8").trim(), "hook-secret");
    assert.ok(fs.existsSync(path.join(HOME_A, "settings.json.ccam.bak")));
    assert.ok(read(HOME_B).hooks.Stop);
    assert.ok(fs.existsSync(path.join(TMP, ".ccam", "hooks", "scripts", "hook-handler.js")));
  });

  it("removes only its own hooks when turned off", () => {
    const report = applyHookSettings({ enabled: false, claudeDirs: [HOME_A, HOME_B] });
    assert.deepEqual(
      report.map((r) => r.action),
      ["removed", "removed"]
    );
    const a = read(HOME_A);
    assert.deepEqual(Object.keys(a.hooks), ["SessionEnd"]);
    assert.equal(a.hooks.SessionEnd.length, 1);
    assert.equal(read(HOME_B).hooks, undefined);
  });
});

describe("machine identity", () => {
  it("treats Claude homes that share projects/ as one machine", () => {
    const a = getMachineIdentity(HOME_A);
    const b = getMachineIdentity(HOME_B, { deviceName: "alias" });
    assert.equal(a.id, b.id);
    assert.equal(a.secret, b.secret);
    assert.equal(b.hostname, "alias");
    assert.equal(b.projectsDir, path.join(HOME_B, "projects"));
  });
});
