/**
 * @file Hosts the CCAM machine agent and the remote Claude Code hooks inside
 * the VS Code extension, configured entirely from the Settings UI
 * (`claudeCodeAgentMonitor.*`, machine scope). While a remote **Server Url**
 * and **Agent Token** are set and `agent.enabled` is on, one agent runs per
 * distinct Claude `projects/` folder of the configured `claudeDirs` (homes that
 * share a `projects/` are one machine). `installHooks` installs or removes the
 * hooks in every Claude home (hook-installer.js). Every settings change is
 * applied immediately; agent state is shown in a status bar item. The
 * extension host runs where the workspace runs (local, Remote-SSH, WSL, Dev
 * Container, code-server) — exactly where Claude Code runs.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("fs");
const path = require("path");
const { SETTINGS_SECTION, configuredServerUrl } = require("./connection");
const { applyHookSettings, resolveClaudeDirs } = require("./hook-installer");

const EXTENSION_VERSION = require("./package.json").version;

/** SecretStorage key used by 1.4.x; still read as a fallback. */
const AGENT_TOKEN_SECRET_KEY = "claudeCodeAgentMonitor.agentToken";

function loadAgentModule() {
  const bundled = path.join(__dirname, "agent-runtime", "agent", "index.js");
  if (fs.existsSync(bundled)) return require(bundled);
  return require(path.join(__dirname, "..", "agent", "index.js"));
}

function realProjectsDir(home) {
  try {
    return fs.realpathSync(path.join(home, "projects"));
  } catch {
    return path.join(home, "projects");
  }
}

const STATE_RANK = {
  error: 0,
  unauthorized: 1,
  revoked: 2,
  offline: 3,
  connecting: 4,
  standby: 5,
  online: 6,
};

const STATE_ICON = {
  online: "$(radio-tower)",
  connecting: "$(sync~spin)",
  offline: "$(debug-disconnect)",
  standby: "$(debug-pause)",
  unauthorized: "$(lock)",
  revoked: "$(circle-slash)",
  error: "$(warning)",
};

class AgentHost {
  constructor(vscode, context, output, sessionInput = null) {
    this.vscode = vscode;
    this.sessionInput = sessionInput;
    this.context = context;
    this.output = output;
    this.agents = [];
    this.lastHookReport = [];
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
    const str = (key) => {
      const v = cfg.get(key, "");
      return typeof v === "string" ? v.trim() : "";
    };
    let agentToken = str("agentToken");
    if (!agentToken) {
      try {
        agentToken = (await this.context.secrets.get(AGENT_TOKEN_SECRET_KEY)) || "";
      } catch {
        agentToken = "";
      }
    }
    return {
      serverUrl: configuredServerUrl(this.vscode),
      agentToken,
      hookToken: str("hookToken"),
      deviceName: str("deviceName"),
      claudeDirs: cfg.get("claudeDirs", []),
      installHooks: cfg.get("installHooks", false) === true,
      enabled: cfg.get("agent.enabled", true) !== false,
      allowWrite: cfg.get("agent.allowWrite", false) === true,
      allowRun: cfg.get("agent.allowRun", false) === true,
      backfillDays: Number(cfg.get("agent.backfillDays", 2)),
      projects: cfg.get("agent.projects", []),
      maxFileMb: Number(cfg.get("agent.maxFileMb", 512)),
    };
  }

  /** Apply the hook setting to every Claude home and log the outcome. */
  applyHooks(s) {
    let report;
    try {
      report = applyHookSettings({
        enabled: !!(s.installHooks && s.serverUrl),
        serverUrl: s.serverUrl,
        hookToken: s.hookToken,
        deviceName: s.deviceName,
        claudeDirs: s.claudeDirs,
      });
    } catch (err) {
      report = [{ dir: "*", action: "error", detail: err.message }];
    }
    this.lastHookReport = report;
    for (const r of report) {
      if (r.action !== "unchanged") {
        this.log(`hooks ${r.action} in ${r.dir}${r.detail ? ` — ${r.detail}` : ""}`);
      }
    }
    const failed = report.filter((r) => r.action === "error");
    if (s.installHooks && failed.length) {
      this.vscode.window.showWarningMessage(
        `Claude Code Agent Monitor: hooks not installed (${failed[0].detail}).`
      );
    }
  }

  /** (Re)start or stop agents and hooks to match the current settings. */
  async reconcile() {
    const s = await this.settings();
    this.stop();
    this.applyHooks(s);
    if (!s.serverUrl || !s.enabled) {
      this.item.hide();
      return;
    }
    if (!s.agentToken) {
      this.item.text = "$(key) CCAM agent";
      this.item.tooltip = "Set Claude Code Agent Monitor › Agent Token in Settings";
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
    // One agent per real projects/ folder: homes sharing it are one machine.
    const seen = new Set();
    for (const home of resolveClaudeDirs(s.claudeDirs)) {
      const key = realProjectsDir(home);
      if (seen.has(key)) continue;
      seen.add(key);
      const agent = new mod.CcamAgent({
        serverUrl: s.serverUrl,
        token: s.agentToken,
        claudeHome: home,
        deviceName: s.deviceName || undefined,
        allowWrite: s.allowWrite,
        allowRun: s.allowRun,
        backfillDays: Number.isFinite(s.backfillDays) ? s.backfillDays : 2,
        projects: Array.isArray(s.projects) ? s.projects : [],
        maxFileMb: Number.isFinite(s.maxFileMb) ? s.maxFileMb : 512,
        exportClaudeHome: seen.size === 1,
        client: "vscode",
        version: EXTENSION_VERSION,
        sessionInput: this.sessionInput,
        log: (line) => this.log(`${home}: ${line}`),
      });
      let last = "";
      agent.on("status", (st) => {
        const line = `${home}: ${st.state}${st.lastError ? ` — ${st.lastError}` : ""}`;
        if (line !== last) this.log(line);
        last = line;
        this.renderStatus();
      });
      this.agents.push(agent);
      agent.start();
    }
    this.renderStatus();
  }

  renderStatus() {
    if (!this.agents.length) return;
    const states = this.agents.map((a) => a.status());
    const worst = states.reduce((a, b) => (STATE_RANK[b.state] < STATE_RANK[a.state] ? b : a));
    this.item.text = `${STATE_ICON[worst.state] || "$(radio-tower)"} CCAM agent`;
    this.item.tooltip = states
      .map(
        (st) =>
          `${st.claudeHome}: ${st.state}${st.lastError ? ` — ${st.lastError}` : ""}\n` +
          `Machine: ${st.hostname} (${st.machineId}) · writes ${st.capabilities.write ? "on" : "off"} · runs ${st.capabilities.run ? "on" : "off"}`
      )
      .join("\n\n");
    this.item.show();
  }

  status() {
    return this.agents.length ? this.agents.map((a) => a.status()) : null;
  }

  /** This machine's dashboard identities: one per agent (per Claude projects folder). */
  machines() {
    return this.agents.map((a) => ({ id: a.identity.id, hostname: a.identity.hostname }));
  }

  hookReport() {
    return this.lastHookReport;
  }

  stop() {
    for (const agent of this.agents) {
      try {
        agent.stop();
      } catch {
        /* ignore */
      }
    }
    this.agents = [];
  }

  dispose() {
    this.stop();
    this.item.dispose();
  }
}

module.exports = { AgentHost, AGENT_TOKEN_SECRET_KEY };
