#!/usr/bin/env node
/**
 * @file Standalone launcher for the CCAM machine agent, for machines where
 * Claude Code runs without a VS Code window (servers, tmux, CI, background
 * agents). Configuration comes from flags or environment variables; the token
 * is read from a file or the environment, never from argv.
 *
 *   ccam-agent --server https://monitor.example.com --token-file ~/.ccam-agent-token
 *   CCAM_DASHBOARD_URL=… CCAM_AGENT_TOKEN_FILE=… ccam-agent
 *
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const fs = require("node:fs");
const os = require("node:os");
const { startAgent } = require("./index");

const HELP = `CCAM machine agent

Usage: ccam-agent [options]

Options:
  --server <url>         Dashboard URL (env CCAM_DASHBOARD_URL)
  --token-file <path>    File holding DASHBOARD_AGENT_TOKEN (env CCAM_AGENT_TOKEN_FILE;
                         or env CCAM_AGENT_TOKEN)
  --claude-home <path>   Claude Code home (env CLAUDE_HOME, default ~/.claude)
  --allow-write          Allow Agent Config writes from the dashboard (env CCAM_AGENT_ALLOW_WRITE=1)
  --allow-run            Allow the Run page to start claude here (env CCAM_AGENT_ALLOW_RUN=1)
  --backfill-days <n>    Auto-upload sessions changed in the last n days (default 2)
  --project <path>       Only mirror this project (repeatable; cwd path or encoded
                         folder name). Default: every project (env CCAM_AGENT_PROJECTS,
                         comma-separated)
  --max-file-mb <n>      Skip transcripts larger than n MB (default 512)
  --device-name <name>   Name of this machine on the dashboard (env CCAM_DEVICE_NAME;
                         default: hostname)
  -h, --help             Show this help
`;

function flag(name) {
  return ["1", "true", "yes", "on"].includes(String(process.env[name] || "").toLowerCase());
}

function parse(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === "-h" || arg === "--help") out.help = true;
    else if (arg === "--server") out.server = next();
    else if (arg === "--token-file") out.tokenFile = next();
    else if (arg === "--claude-home") out.claudeHome = next();
    else if (arg === "--allow-write") out.allowWrite = true;
    else if (arg === "--allow-run") out.allowRun = true;
    else if (arg === "--backfill-days") out.backfillDays = Number(next());
    else if (arg === "--project") (out.projects = out.projects || []).push(next());
    else if (arg === "--max-file-mb") out.maxFileMb = Number(next());
    else if (arg === "--device-name") out.deviceName = next();
    else throw new Error(`unknown option ${arg}`);
  }
  return out;
}

function expandHome(p) {
  return typeof p === "string" ? p.replace(/^~(?=[\\/]|$)/, os.homedir()) : p;
}

function main() {
  let args;
  try {
    args = parse(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (args.help) {
    process.stdout.write(HELP);
    return;
  }
  const serverUrl = args.server || process.env.CCAM_DASHBOARD_URL;
  const tokenFile = expandHome(args.tokenFile || process.env.CCAM_AGENT_TOKEN_FILE);
  let token = process.env.CCAM_AGENT_TOKEN || "";
  if (tokenFile) {
    try {
      token = fs.readFileSync(tokenFile, "utf8").trim();
    } catch (err) {
      console.error(`cannot read token file: ${err.message}`);
      process.exit(2);
    }
  }
  if (!serverUrl || !token) {
    console.error(`dashboard URL and agent token are required\n\n${HELP}`);
    process.exit(2);
  }
  const agent = startAgent({
    serverUrl,
    token: token.trim(),
    claudeHome: expandHome(args.claudeHome) || undefined,
    allowWrite: !!args.allowWrite || flag("CCAM_AGENT_ALLOW_WRITE"),
    allowRun: !!args.allowRun || flag("CCAM_AGENT_ALLOW_RUN"),
    backfillDays: Number.isFinite(args.backfillDays) ? args.backfillDays : undefined,
    projects:
      args.projects ||
      String(process.env.CCAM_AGENT_PROJECTS || "")
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean),
    maxFileMb: Number.isFinite(args.maxFileMb) ? args.maxFileMb : undefined,
    deviceName: args.deviceName,
  });
  let last = "";
  agent.on("status", (s) => {
    const line = `[ccam-agent] ${s.state}${s.lastError ? ` — ${s.lastError}` : ""}`;
    if (line !== last) console.log(line);
    last = line;
  });
  // Keep the process alive (agent timers are unref'd).
  const keepAlive = setInterval(() => {}, 60_000);
  const shutdown = () => {
    clearInterval(keepAlive);
    agent.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  console.log(
    `[ccam-agent] machine ${agent.identity.id} (${agent.identity.hostname}) → ${serverUrl}`
  );
  agent.log = (line) => console.log(`[ccam-agent] ${line}`);
  agent.uploader.log = agent.log;
}

main();
