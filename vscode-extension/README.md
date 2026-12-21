# Claude Code Agent Monitor for VS Code

> **This fork:** published as **Claude Code Agent Monitor (fefehun)** —
> extension id `fefehun.claude-code-agent-monitor` (the original is
> `hoangsonw.claude-code-agent-monitor`), installed from its VSIX. Its own id
> keeps the original's Marketplace updates from replacing it. The setting keys
> (`claudeCodeAgentMonitor.*`) are unchanged, so every existing setting —
> server URL, tokens, Claude dirs, agent options — carries over; the machine
> identity (`~/.ccam`) and the installed hooks stay too. While the original is
> still installed, this extension stays passive (no commands, views, hooks or
> agent) and offers **Uninstall original**; reload the window afterwards.

**Claude Code Agent Monitor** brings a high-fidelity, real-time dashboard for your Claude Code AI sessions directly into your VS Code workspace. Monitor token usage, track agent health, and view deep analytics without switching windows.

![Extension Screenshot](https://raw.githubusercontent.com/hoangsonww/Claude-Code-Agent-Monitor/refs/heads/master/vscode-extension/vscode.png)

---

## 🚀 Key Features

### 📊 Integrated Dashboard
Open the full agent monitoring dashboard in a dedicated VS Code tab. Supports real-time updates via WebSockets and local-first data storage.

### 🩺 Live Agent Health
Track all 5 agent states in your sidebar with color-coded status indicators:
- **Working**: Active subagents currently processing tasks.
- **Connected**: Agents initialized and ready.
- **Idle**: Standby agents.
- **Completed**: Successfully finished tasks.
- **Error/Failed**: Instantly spot where things went wrong.

### 📈 Usage & Analytics
- **Token Tracking**: Real-time display of Billions (B) or Millions (M) of tokens consumed.
- **Cost Calculation**: Live estimate of total USD cost based on current model pricing.
- **Event Frequency**: High-signal stats on events per session and subagent spawning.

### 🧭 Deep Navigation
Jump directly to specific views from the sidebar:
- **Main Dashboard**: Global overview.
- **Analytics Hub**: Deep dives into model performance.
- **Agent Board**: Kanban-style view of subagent progress.
- **Recent Sessions**: One-click access to your last 10 Claude sessions.

---

## 🛠️ Getting Started

### 1. Requirements
Ensure you have the Claude Code Agent Monitor server running locally:
```bash
npm install
npm run dev
```

When the server uses a subpath, export the same `DASHBOARD_BASE_URL` in the
environment that starts VS Code. The extension host does not read the server's
`.env` file. For example:

```bash
DASHBOARD_BASE_URL=/dashboard code .
```

Fully restart any existing VS Code instance so the extension host inherits the
updated environment.

### 2. Installation
- Search for **"Claude Code Agent Monitor"** in the VS Code Marketplace.
- Click **Install**.

### 3. Usage
- Click the **Radar/Dashboard icon** in the Activity Bar.
- The extension automatically detects your local server on ports **5173** (dev) or **4820** (prod).
- Use the **Refresh** button in the sidebar to manually force an update.

### 4. Remote dashboard (optional)
Everything is configured in **Settings → Claude Code Agent Monitor** (all
machine-scoped: stored only on this machine, never synced). Changes apply
immediately.

| Setting | Default | Meaning |
|---|---|---|
| `claudeCodeAgentMonitor.serverUrl` | `""` | Remote dashboard URL, e.g. `https://agent-monitor.example.com`. Empty = local server on ports 5173 / 4820 |
| `claudeCodeAgentMonitor.dashboardToken` | `""` | The dashboard's `DASHBOARD_TOKEN` (sidebar, status bar, dashboard tab) |
| `claudeCodeAgentMonitor.hookToken` | `""` | The dashboard's `DASHBOARD_HOOK_TOKEN`, used by the installed Claude Code hooks |
| `claudeCodeAgentMonitor.agentToken` | `""` | The dashboard's `DASHBOARD_AGENT_TOKEN`, used by the machine agent |
| `claudeCodeAgentMonitor.deviceName` | `""` | Name of this machine on the dashboard (empty = hostname) |
| `claudeCodeAgentMonitor.claudeDirs` | `[]` | Claude Code config dirs, e.g. `/config/.claude`, `/config/.claude-alter` (empty = `$CLAUDE_CONFIG_DIR` or `~/.claude`) |
| `claudeCodeAgentMonitor.installHooks` | `false` | Install the dashboard hooks into every Claude config dir (off = remove them) |
| `claudeCodeAgentMonitor.agent.enabled` | `true` | Run the machine agent while Server Url and Agent Token are set |
| `claudeCodeAgentMonitor.agent.allowWrite` | `false` | Allow Agent Config edits from the dashboard |
| `claudeCodeAgentMonitor.agent.allowRun` | `false` | Allow the Run page to start `claude` here |
| `claudeCodeAgentMonitor.agent.backfillDays` | `2` | Sessions changed this recently upload automatically |
| `claudeCodeAgentMonitor.agent.projects` | `[]` | Only mirror these project folders (empty = all) |
| `claudeCodeAgentMonitor.agent.maxFileMb` | `512` | Larger transcripts are not mirrored |
| `claudeCodeAgentMonitor.remoteInput.sessions` | `[]` | Running sessions that accept messages from the dashboard, by name (`*` wildcard, e.g. `*workspace-manager`; empty = none) |
| `claudeCodeAgentMonitor.refreshSeconds` | `15` | Control Center and status bar refresh period (5–600 s; a hidden Control Center is not refreshed; offline only after 3 failed refreshes in a row) |

Tokens are plain text in the machine's settings, like other self-hosted
extensions' server tokens; the hook token is also written to
`~/.ccam/hook-token` (mode 600) and only referenced by path from the hooks.

**Install Hooks** copies the hook handler to `~/.ccam/hooks` (stable across
extension updates), backs up each `settings.json` to `settings.json.ccam.bak`,
and adds or replaces only this dashboard's entries; other hooks (e.g.
claude-context-sync) stay. New Claude sessions pick the hooks up. The embedded
dashboard tab receives the dashboard token through a `#token=` URL fragment,
which it saves and removes from the address bar. **Open Dashboard in Browser**
opens the server URL without the token; the dashboard asks for it once. The
server must list its host name in `DASHBOARD_ALLOWED_HOSTS`.

### 5. Machine agent (remote dashboard)
With a remote **Server Url** and an **Agent Token**, the extension runs the
**CCAM machine agent**: one outbound WebSocket to `<server>/agent-ws` that
mirrors this machine's Claude Code transcripts to the dashboard, so the
Conversation tab, cost, subagents, workflows, and live session status work there
even though the dashboard runs elsewhere. It also answers the dashboard's
requests: older history, screenshots, Agent Config, and (when allowed) Run.
Writes and runs also need the machine's toggle in the dashboard's
**Settings → Machines**. One agent runs per Claude `projects/` folder (Claude
dirs that share one are one machine); other windows on the same machine stay in
standby and take over when it closes. The status bar shows the agent state;
**Claude Code: Show Machine Agent Status** prints details and the last hook
install result. Without VS Code (servers, tmux, CI) run the same agent as
`ccam-agent` from a repository checkout: `ccam-agent --server <url> --token-file <file>`.

The agent reconnects on its own: after a dashboard restart (also when a reverse
proxy keeps the old socket open — the agent drops a connection the dashboard
has not pinged for 75 s), with a backoff of at most 30 s. Only one agent per
Claude `projects/` folder is active; its lock is refreshed every 10 s even while
reconnecting, so other windows stay in standby instead of taking the machine over.
An agent whose browser tab was closed cannot open a new connection (VS Code waits
for the closed window); after 30 s it gives the machine up to a window that is
still open. With no window open, the machine is offline after a dashboard restart
until you open one.

After an update, reload one window: the newest extension version takes the machine
over from older ones by itself, also from one stuck in the background. Between
equal versions a window takes over only when the other has been offline for 90 s.
**Settings → Machines** on the dashboard shows the version each machine runs.

**Messages from the dashboard.** Sessions listed in
`remoteInput.sessions` get a message field in the dashboard's Conversation tab; the Run Agent page lists
them for all machines and links there. The terminal counts as open until VS Code reports it
closed; whether its window still answers is checked once, when a message is sent.
The extension finds the VS Code terminal the session runs in (in any window of
this machine) and types the text there. It never types while Claude works or
asks something, and removes control characters; a message cannot start with `/`
or `!`. A half-typed draft in the terminal is set aside and put back — but text
you stashed earlier yourself (Ctrl+S) is sent along, and the dashboard says so.
Not available on Windows hosts (WSL and containers work) or inside tmux.
Anyone who can use the dashboard can instruct these sessions: list only the ones
you need, especially if they run with `--dangerously-skip-permissions`.

When the dashboard has machines, the **Monitor Control Center** shows a
**Machine** picker (This machine — the default, the machines of this
extension's own agents — All machines, Dashboard host, or one machine; a choice
is remembered per VS Code profile) that scopes its stats and recent sessions, and each recent
session shows the machine it ran on.

## 📦 Publishing & Development

To generate a `.vsix` file for manual installation or marketplace upload:

1. Install `vsce` globally:
   ```bash
   npm install -g @vscode/vsce
   ```
2. Navigate to the extension folder:
   ```bash
   cd vscode-extension
   ```
3. Run the package command:
   ```bash
   vsce package
   ```
   *This will generate `claude-code-agent-monitor-1.0.0.vsix`.*

---

## 📜 License
This extension is licensed under the [MIT License](LICENSE).

Developed with ❤️ for the AI Engineer community.
