# Claude Code Agent Monitor for VS Code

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
To monitor a dashboard that runs elsewhere — for example in a container behind an
HTTPS reverse proxy with `DASHBOARD_TOKEN` set:

1. Set **Settings → Claude Code Agent Monitor → Server Url**
   (`claudeCodeAgentMonitor.serverUrl`), e.g. `https://agent-monitor.example.com`.
2. Run **Claude Code: Set Dashboard Token** from the Command Palette and paste the
   dashboard token. It is stored in VS Code SecretStorage, never in `settings.json`.

The sidebar, status bar, and dashboard tab then use that server instead of the
local ports. The embedded dashboard receives the token through a `#token=` URL
fragment, which it saves and removes from the address bar, so it never reaches
server or proxy logs. **Open Dashboard in Browser** opens the server URL without
the token; the dashboard asks for it once in that browser. Run **Claude Code:
Clear Dashboard Token** to forget it, and clear the setting to return to local
mode. The server must list its host name in `DASHBOARD_ALLOWED_HOSTS`.

### 5. Machine agent (remote dashboard)
With a remote **Server Url**, the extension also runs the **CCAM machine agent**
for this machine. It keeps one outbound WebSocket to `<server>/agent-ws` and
mirrors this machine's Claude Code transcripts to the dashboard, so the
Conversation tab, cost, subagents, workflows, and live session status work there
even though the dashboard runs elsewhere. It also answers the dashboard's
requests: older history, screenshots, Agent Config, and (when allowed) Run.

1. On the dashboard, set `DASHBOARD_AGENT_TOKEN` (or `DASHBOARD_AGENT_TOKEN_FILE`).
2. Run **Claude Code: Set Machine Agent Token** and paste that token (SecretStorage).
3. Install the machine's hooks with
   `node scripts/install-hooks.js --claude --dashboard-url <server> --hook-token-file <file>`
   from a repository checkout so the dashboard links its sessions to this machine.

Settings (all machine-scoped):

| Setting | Default | Meaning |
|---|---|---|
| `claudeCodeAgentMonitor.agent.enabled` | `true` | Run the agent while a Server Url is set |
| `claudeCodeAgentMonitor.agent.allowWrite` | `false` | Allow Agent Config edits from the dashboard |
| `claudeCodeAgentMonitor.agent.allowRun` | `false` | Allow the Run page to start `claude` here |
| `claudeCodeAgentMonitor.agent.backfillDays` | `2` | Sessions changed this recently upload automatically |
| `claudeCodeAgentMonitor.agent.projects` | `[]` | Only mirror these project folders (empty = all) |
| `claudeCodeAgentMonitor.agent.maxFileMb` | `512` | Larger transcripts are not mirrored |

Writes and runs also need the machine's toggle in the dashboard's
**Settings → Machines**. The status bar shows the agent state; **Claude Code: Show
Machine Agent Status** prints details. Only one agent runs per Claude home — other
windows on the same machine stay in standby and take over when it closes. Without
VS Code (servers, tmux, CI) run the same agent as `ccam-agent` from a repository
checkout: `ccam-agent --server <url> --token-file <file>`.

---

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
