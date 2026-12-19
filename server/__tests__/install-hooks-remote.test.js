/**
 * @file Tests for installing Claude Code hooks that report to a remote
 * dashboard (`--dashboard-url` / `--hook-token-file`): the generated command
 * embeds both settings, the container guard does not block such an install,
 * and unsafe values are refused before anything is written.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ccam-hooks-remote-"));
process.env.CLAUDE_HOME = TMP;
process.env.CCAM_FORCE_CONTAINER = "1";

const { installHooks, normalizeRemoteHookTarget } = require("../../scripts/install-hooks");

after(() => {
  delete process.env.CCAM_FORCE_CONTAINER;
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("remote hook install", () => {
  it("embeds the dashboard URL and token file and bypasses the container guard", () => {
    assert.equal(
      installHooks(true, {
        remote: { url: "https://monitor.example.com/", tokenFile: "/secrets/hook-token" },
      }),
      true
    );
    const settings = JSON.parse(fs.readFileSync(path.join(TMP, "settings.json"), "utf8"));
    const command = settings.hooks.UserPromptSubmit[0].hooks[0].command;
    assert.match(command, /process\.env\.CCAM_DASHBOARD_URL='https:\/\/monitor\.example\.com'/);
    assert.match(command, /process\.env\.CCAM_HOOK_TOKEN_FILE='\/secrets\/hook-token'/);
  });

  it("refuses a local install inside a container", () => {
    assert.equal(installHooks(true, {}), false);
  });

  it("validates the remote target", () => {
    assert.equal(normalizeRemoteHookTarget({}), null);
    assert.deepEqual(
      normalizeRemoteHookTarget({ url: "https://m.example", tokenFile: "C:\\keys\\hook" }),
      { url: "https://m.example", tokenFile: "C:/keys/hook" }
    );
    for (const bad of [
      { url: "http://m.example", tokenFile: "/t" },
      { url: "https://m.example", tokenFile: "relative/t" },
      { url: "https://m.example", tokenFile: "/t'$(x)" },
      { url: "https://m.example" },
    ]) {
      assert.throws(() => normalizeRemoteHookTarget(bad), undefined, JSON.stringify(bad));
    }
  });
});
