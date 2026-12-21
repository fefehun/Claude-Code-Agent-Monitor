/**
 * @file OpenAPI fragment for the machines API (`/api/machines`): machines whose
 * CCAM agent (agent/) or remote hooks report to the dashboard. Covers listing,
 * operator settings (label, remote write/run permission, editor link
 * template, revoke), forgetting a machine, and the history sync job.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */

const tags = [
  {
    name: "Machines",
    description:
      "Machines reporting through a CCAM machine agent (outbound WebSocket `<base>/agent-ws`, Bearer DASHBOARD_AGENT_TOKEN) and/or remote hooks. The agent mirrors the machine's Claude Code project files to `<dataDir>/machines/<id>/projects`, reports live `claude` processes, and runs dashboard requests (session backfill, transcript images, Agent Config via `?machine=`, Run via body `machine`). Remote writes and runs need both the dashboard-side toggle documented here and the agent's own opt-in.",
  },
];

const ERROR = { $ref: "#/components/schemas/ErrorResponse" };

const schemas = {
  Machine: {
    type: "object",
    required: ["id", "online", "allow_write", "allow_run", "revoked", "capabilities"],
    properties: {
      id: {
        type: "string",
        description:
          "Stable machine id (`~/.ccam/machines/<hash>.json` on the machine), pinned to the secret it presented first.",
      },
      hostname: { type: "string", nullable: true },
      label: { type: "string", nullable: true, description: "Operator-chosen display name." },
      platform: { type: "string", nullable: true },
      claude_home: { type: "string", nullable: true },
      projects_dir: { type: "string", nullable: true },
      agent_version: {
        type: "string",
        nullable: true,
        description: "Null for machines that only sent hooks and never connected an agent.",
      },
      capabilities: {
        type: "object",
        description: "What the agent itself allows (its local opt-in).",
        properties: {
          write: { type: "boolean" },
          run: { type: "boolean" },
          census: { type: "boolean" },
        },
      },
      allow_write: {
        type: "boolean",
        description: "Dashboard-side Agent Config write permission.",
      },
      allow_run: { type: "boolean", description: "Dashboard-side Run page permission." },
      revoked: { type: "boolean", description: "Revoked machines are refused by the agent hub." },
      editor_url_template: {
        type: "string",
        nullable: true,
        description: "Open in Editor link; `{path}` is replaced with the session cwd.",
      },
      last_hook_at: { type: "string", format: "date-time", nullable: true },
      last_seen_at: { type: "string", format: "date-time", nullable: true },
      created_at: { type: "string", format: "date-time" },
      online: { type: "boolean", description: "Whether the agent is connected right now." },
      connected_at: { type: "string", format: "date-time", nullable: true },
      census_at: { type: "string", format: "date-time", nullable: true },
      live_processes: {
        type: "integer",
        nullable: true,
        description: "Live `claude` processes in the latest census; null when unknown.",
      },
    },
  },
};

const MACHINE_EXAMPLE = {
  id: "3e11555b-00cd-4723-8549-7aa630cfc92d",
  hostname: "build-box",
  label: "Build box",
  platform: "linux",
  claude_home: "/home/dev/.claude",
  projects_dir: "/home/dev/.claude/projects",
  agent_version: "2.5.1",
  capabilities: { write: false, run: true, census: true },
  allow_write: false,
  allow_run: true,
  revoked: false,
  editor_url_template: "vscode://vscode-remote/ssh-remote+build-box{path}",
  last_hook_at: "2026-12-19T13:58:12.004Z",
  last_seen_at: "2026-12-19T13:58:40.920Z",
  created_at: "2026-12-19T09:11:03.512Z",
  online: true,
  connected_at: "2026-12-19T13:40:00.001Z",
  census_at: "2026-12-19T13:58:40.920Z",
  live_processes: 2,
};

const notFound = {
  description: "Unknown machine (code ENOMACHINE).",
  content: { "application/json": { schema: ERROR } },
};

const paths = {
  "/api/sessions/input": {
    get: {
      tags: ["Sessions"],
      summary: "List running machine sessions that accept messages",
      description:
        "Asks every connected machine for its running sessions that accept dashboard messages. A machine that lists none says why in `reason`: ENOAGENT (offline), EUNSUPPORTED (extension older than 1.10.0). The top-level `reason` is ENOTOKEN when no dashboard token is configured.",
      operationId: "listSessionInputTargets",
      responses: {
        200: {
          description: "Machines with their sessions",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  reason: { type: "string", nullable: true },
                  machines: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        id: { type: "string" },
                        reason: { type: "string", nullable: true },
                        sessions: {
                          type: "array",
                          items: {
                            type: "object",
                            properties: {
                              id: { type: "string" },
                              name: { type: "string" },
                              ready: { type: "boolean" },
                              reason: { type: "string", nullable: true },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  "/api/sessions/{id}/input": {
    get: {
      tags: ["Sessions"],
      summary: "Can a running machine session be messaged",
      description:
        "Asks the session's machine whether it accepts dashboard messages for this running session (extension setting `remoteInput.sessions`) and whether its prompt is free. `reason` explains `ready: false`: EBUSY, EWAITING, ENOTERMINAL, ENOTRUNNING, EAMBIGUOUS, EINPUTDISABLED, ENOAGENT, ENOTOKEN, EUNSUPPORTED.",
      operationId: "getSessionInputState",
      parameters: [{ $ref: "#/components/parameters/SessionIdPath" }],
      responses: {
        200: {
          description: "State",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  allowed: { type: "boolean" },
                  ready: { type: "boolean" },
                  reason: { type: "string", nullable: true },
                },
              },
            },
          },
        },
        404: { description: "Session not found" },
      },
    },
    post: {
      tags: ["Sessions"],
      summary: "Send a message to a running machine session",
      description:
        "The machine's VS Code extension types the text into the session's terminal and submits it. `delivered` is true only once the message appeared in the session transcript; `exact` is false when text already in the terminal input went along. Requires a dashboard token to be configured (403 ENOTOKEN). Refused while the session works (409 EBUSY) or has a dialog open (409 EWAITING).",
      operationId: "sendSessionInput",
      parameters: [{ $ref: "#/components/parameters/SessionIdPath" }],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["text"],
              properties: { text: { type: "string", maxLength: 10000 } },
            },
          },
        },
      },
      responses: {
        200: {
          description: "Typed and submitted",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { delivered: { type: "boolean" }, exact: { type: "boolean" } },
              },
            },
          },
        },
        400: { description: "Empty, oversized, or command-like text; or not a machine session" },
        403: { description: "Not allowed on the machine, or no dashboard token configured" },
        404: { description: "Session not found" },
        409: { description: "Busy, waiting for an answer, or no reachable terminal" },
        503: { description: "The machine is offline" },
      },
    },
  },
  "/api/machines": {
    get: {
      tags: ["Machines"],
      summary: "List machines",
      description:
        "Every machine known from agent connections or remote hooks, with live agent state.",
      operationId: "listMachines",
      responses: {
        200: {
          description: "Machines",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  machines: { type: "array", items: { $ref: "#/components/schemas/Machine" } },
                },
              },
              example: { machines: [MACHINE_EXAMPLE] },
            },
          },
        },
      },
    },
  },
  "/api/machines/{id}": {
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
    get: {
      tags: ["Machines"],
      summary: "Get one machine",
      operationId: "getMachine",
      responses: {
        200: {
          description: "The machine (plus `syncing` while a history sync runs)",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { machine: { $ref: "#/components/schemas/Machine" } },
              },
            },
          },
        },
        404: notFound,
      },
    },
    patch: {
      tags: ["Machines"],
      summary: "Update machine settings",
      description:
        "Changes operator-controlled fields. Revoking closes the agent connection (WebSocket close 4003) and makes remote hooks from the machine stop routing to its mirror.",
      operationId: "updateMachine",
      requestBody: {
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                label: { type: "string", nullable: true },
                allow_write: { type: "boolean" },
                allow_run: { type: "boolean" },
                revoked: { type: "boolean" },
                editor_url_template: {
                  type: "string",
                  nullable: true,
                  description: "http(s) or editor-scheme URL containing `{path}`.",
                },
              },
            },
            example: { label: "Build box", allow_run: true },
          },
        },
      },
      responses: {
        200: {
          description: "Updated machine",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { machine: { $ref: "#/components/schemas/Machine" } },
              },
              example: { machine: MACHINE_EXAMPLE },
            },
          },
        },
        400: {
          description: "Invalid field type or editor link (code EBADREQ).",
          content: { "application/json": { schema: ERROR } },
        },
        404: notFound,
      },
    },
    delete: {
      tags: ["Machines"],
      summary: "Forget a machine",
      description:
        "Disconnects the agent and removes the machine. Its sessions stay; their `machine_id` is cleared.",
      operationId: "deleteMachine",
      responses: {
        200: {
          description: "Removed",
          content: { "application/json": { example: { ok: true } } },
        },
        404: notFound,
      },
    },
  },
  "/api/machines/storage": {
    get: {
      tags: ["Machines"],
      summary: "Mirror storage policy and usage",
      description:
        "Server-wide mirror storage policy (env defaults overlaid with saved settings), field metadata, the per-machine overridable subset, and per-machine overrides, effective policy, and usage (mirror and archive bytes).",
      operationId: "getMirrorStorage",
      responses: { 200: { description: "Policy and usage" } },
    },
    put: {
      tags: ["Machines"],
      summary: "Update the mirror storage policy",
      description:
        "Fields: archive_enabled, archive_after_hours, archive_retention_days, mirror_retention_days, machine_quota_gb, total_quota_gb, quota_action (evict|stop), refetch_on_demand, max_file_mb, sweep_minutes, min_free_disk_gb, db_backup_hours, db_backup_retention_days, checkpoint_minutes, active_idle_hours. `null` resets a field to its environment default.",
      operationId: "updateMirrorStorage",
      requestBody: {
        content: {
          "application/json": { example: { archive_after_hours: 12, machine_quota_gb: 10 } },
        },
      },
      responses: {
        200: { description: "Saved policy" },
        400: {
          description: "Unknown field or invalid value (code EBADREQ).",
          content: { "application/json": { schema: ERROR } },
        },
      },
    },
  },
  "/api/machines/storage/db-backup": {
    post: {
      tags: ["Machines"],
      summary: "Back the database up to Google Drive now",
      description:
        "Writes a consistent SQLite backup, gzips it, uploads it to Drive `db-backups/<date>/dashboard.db.gz`, verifies size and MD5, and prunes backups older than db_backup_retention_days.",
      operationId: "backupDatabaseToDrive",
      responses: {
        200: { description: "{ ok: true }" },
        409: {
          description: "Google Drive storage is not configured (code ENOGDRIVE).",
          content: { "application/json": { schema: ERROR } },
        },
        502: { description: "{ ok: false } — upload or verification failed" },
      },
    },
  },
  "/api/machines/storage/sweep": {
    post: {
      tags: ["Machines"],
      summary: "Run mirror maintenance now",
      description:
        "Archives due closed sessions, applies retention, expires archives, and enforces quotas. Never touches the machines' own files or active sessions.",
      operationId: "sweepMirrorStorage",
      responses: {
        200: { description: "{ ok, archived, released, freedBytes, expiredArchives }" },
      },
    },
  },
  "/api/machines/{id}/purge-mirror": {
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
    post: {
      tags: ["Machines"],
      summary: "Free a machine's mirror now",
      description:
        "Frees the mirror of every closed session of the machine (archived first when the archive is on). Freed, unarchived sessions are re-fetched on demand when refetch_on_demand is on.",
      operationId: "purgeMachineMirror",
      responses: { 200: { description: "{ ok, sessions, freedBytes }" }, 404: notFound },
    },
  },
  "/api/machines/{id}/sync": {
    parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
    post: {
      tags: ["Machines"],
      summary: "Sync a machine's history",
      description:
        "Asks the agent to upload the machine's Claude Code history (optionally only the last `days`), then imports it and links the sessions to the machine. Runs in the background; progress arrives as `machine_sync` WebSocket messages (`uploading`, `importing`, `done`, `error`).",
      operationId: "syncMachineHistory",
      requestBody: {
        content: {
          "application/json": {
            schema: { type: "object", properties: { days: { type: "number", minimum: 1 } } },
            example: { days: 30 },
          },
        },
      },
      responses: {
        202: {
          description: "Sync started",
          content: { "application/json": { example: { ok: true, state: "uploading" } } },
        },
        404: notFound,
        409: {
          description: "A sync is already running (code EBUSY).",
          content: { "application/json": { schema: ERROR } },
        },
        503: {
          description: "The machine's agent is not connected (code ENOAGENT).",
          content: { "application/json": { schema: ERROR } },
        },
      },
    },
  },
};

module.exports = { tags, schemas, paths };
