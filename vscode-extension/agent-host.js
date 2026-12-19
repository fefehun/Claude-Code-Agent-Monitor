/**
 * @file Hosts the CCAM machine agent inside the VS Code extension. While a
 * remote dashboard (`claudeCodeAgentMonitor.serverUrl`) and an agent token
 * (SecretStorage) are configured and `claudeCodeAgentMonitor.agent.enabled`
 * is on, it runs the agent from the bundled `agent-runtime/` copy (or the
 * repository's `agent/` when developing), restarts it when settings or the
 * token change, and surfaces its state in a status bar item. The extension
 * host runs on the machine that owns the workspace (local, Remote-SSH, WSL,
 * Dev Container, code-server), which is exactly where Claude Code runs.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("fs");
const path = require("path");
const { SETTINGS_SECTION, configuredServerUrl } = require("./connection");

const AGENT_TOKEN_SECRET_KEY = "claudeCodeAgentMonitor.agentToken";

function loadAgentModule() {
  const bundled = path.join(__dirname, "agent-runtime", "agent", "index.js");
  if (fs.existsSync(bundled)) return require(bundled);
  return require(path.join(__dirname, "..", "agent", "index.js"));
}

const STATE_LABEL = {
  online: "$(radio-tower) CCAM agent",
  connecting: "$(sync~spin) CCAM agent",
  offline: "$(debug-disconnect) CCAM agent",
  standby: "$(debug-pause) CCAM agent",
  unauthorized: "$(lock) CCAM agent",
  revoked: "$(circle-slash) CCAM agent",
  error: "$(warning) CCAM agent",
};

class AgentHost {
  constructor(vscode, context, output) {
    this.vscode = vscode;
    this.context = context;
    this.output = output;
    this.agent = null;
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
    this.item.command = "claude-code-agent-monitor.showAgentStatus";
    context.subscriptions.push(this.item);
  }

  log(line) {
    try {
      this.output.appendLine(`[agent] ${line}`);
    } catch {
      /* ignore */
    }
  }

  async settings() {
    const cfg = this.vscode.workspace.getConfiguration(SETTINGS_SECTION);
    const serverUrl = configuredServerUrl(this.vscode);
    let token = null;
    try {
      token = (await this.context.secrets.get(AGENT_TOKEN_SECRET_KEY)) || null;
    } catch {
      token = null;
    }
    return {
      serverUrl,
      token,
      enabled: cfg.get("agent.enabled", true) !== false,
      allowWrite: cfg.get("agent.allowWrite", false) === true,
      allowRun: cfg.get("agent.allowRun", false) === true,
      backfillDays: Number(cfg.get("agent.backfillDays", 2)),
      projects: cfg.get("agent.projects", []),
      maxFileMb: Number(cfg.get("agent.maxFileMb", 512)),
    };
  }

  /** (Re)start or stop the agent to match the current settings. */
  async reconcile() {
    const s = await this.settings();
    this.stop();
    if (!s.serverUrl || !s.enabled) {
      this.item.hide();
      return;
    }
    if (!s.token) {
      this.item.text = "$(key) CCAM agent";
      this.item.tooltip = "Set the machine agent token (Claude Code: Set Machine Agent Token)";
      this.item.show();
      return;
    }
    let mod;
    try {
      mod = loadAgentModule();
    } catch (err) {
      this.log(`cannot load agent: ${err.message}`);
      this.item.text = "$(warning) CCAM agent";
      this.item.tooltip = `Agent unavailable: ${err.message}`;
      this.item.show();
      return;
    }
    this.agent = new mod.CcamAgent({
      serverUrl: s.serverUrl,
      token: s.token,
      allowWrite: s.allowWrite,
      allowRun: s.allowRun,
      backfillDays: Number.isFinite(s.backfillDays) ? s.backfillDays : 2,
      projects: Array.isArray(s.projects) ? s.projects : [],
      maxFileMb: Number.isFinite(s.maxFileMb) ? s.maxFileMb : 512,
      log: (line) => this.log(line),
    });
    let last = "";
    this.agent.on("status", (st) => {
      this.item.text = STATE_LABEL[st.state] || "$(radio-tower) CCAM agent";
      this.item.tooltip =
        `CCAM machine agent: ${st.state}` +
        (st.lastError ? `\n${st.lastError}` : "") +
        `\nMachine: ${st.hostname} (${st.machineId})` +
        `\nWrites: ${st.capabilities.write ? "allowed" : "off"} · Runs: ${st.capabilities.run ? "allowed" : "off"}`;
      this.item.show();
      const line = `${st.state}${st.lastError ? ` — ${st.lastError}` : ""}`;
      if (line !== last) this.log(line);
      last = line;
    });
    this.agent.start();
  }

  status() {
    return this.agent ? this.agent.status() : null;
  }

  stop() {
    if (this.agent) {
      try {
        this.agent.stop();
      } catch {
        /* ignore */
      }
      this.agent = null;
    }
  }

  dispose() {
    this.stop();
    this.item.dispose();
  }
}

module.exports = { AgentHost, AGENT_TOKEN_SECRET_KEY };
