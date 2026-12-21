/**
 * @file MachinesSettings.tsx
 * @description Settings panel for the machines that report to this dashboard
 * through a CCAM machine agent (and/or remote hooks). Shows each machine's live
 * agent state, process census, and agent-side permissions, and lets the
 * operator rename it, allow remote Agent Config writes and Run launches,
 * set an Open in Editor link template, pull its older history, revoke it, or
 * forget it. Updates live from `machine_updated` / `machine_removed` /
 * `machine_sync` WebSocket messages.
 *
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/MachinesSettings.tsx
 * **Area:** client component
 * **Responsibility:**
 * Settings panel for the machines that report to this dashboard through a CCAM machine agent
 * (and/or remote hooks). Shows each machine's live agent state, process census, and agent-side
 * permissions, and lets the operator rename it, allow remote Agent Config writes and Run launches,
 * set an Open in Editor link template, pull its older history, revoke it, or forget it. Updates
 * live from `machine_updated` / `machine_removed` / `machine_sync` WebSocket messages.
 *
 * ## Architectural boundary
 * - This component should express one reusable UI responsibility through typed props and observable
 *   callbacks.
 * - Network orchestration belongs in pages, hooks, or the typed API client unless this component
 *   explicitly owns the workflow.
 * - Visual state must remain a projection of props and local interaction state rather than a second
 *   server truth.
 *
 * ## Local dependency edges
 * - `../lib/api` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `../lib/eventBus` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../lib/format` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `../lib/types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./Checkbox` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./ConfirmModal` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./MirrorStorageSettings` — repository-local contract consumed by this module; review its
 *   exports before changing assumptions here.
 *
 * ## Package dependency edges
 * - `lucide-react` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `react` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `react-i18next` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Public surface
 * - `MachinesSettings` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `MachinesSettings` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `MachineTextFields` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 *
 * ## React and framework hooks
 * - `useCallback` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 * - `useEffect` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useState` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useTranslation` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 *
 * ## Translation namespaces
 * - `settings` — visible copy resolves through this namespace; key and interpolation parity applies
 *   to every supported locale.
 *
 * ## Area invariants
 * - Keep prop meaning and callback timing stable; parent components often rely on both even when
 *   types still compile.
 * - Render valid semantic controls with accessible names, focus behavior, disabled states, and
 *   keyboard operation.
 * - Keep visible strings in the appropriate i18n namespace rather than embedding English-only
 *   literals.
 * - Use shared design tokens and existing primitives so light/dark styling and compact layouts
 *   remain coherent.
 * - Avoid mutating arrays or objects received through props; derived display data should be
 *   computed immutably.
 * - Make empty and unavailable values explicit instead of rendering misleading zeroes or
 *   placeholder punctuation.
 * - Keep event handlers narrow and prevent accidental bubbling only when the enclosing interaction
 *   requires it.
 * - Do not duplicate server validation or destructive gates as if client-side checks were
 *   authoritative.
 * - Preserve responsive behavior at narrow widths and avoid fixed dimensions that clip translated
 *   copy.
 * - Prefer stable keys derived from entity identity over array indexes for live, filtered, or
 *   reordered collections.
 *
 * ## Change-review checklist
 * - Read the file header and this generated index before changing code; both describe the intended
 *   ownership boundary.
 * - Trace every local import listed here to distinguish data contracts from presentation helpers
 *   and avoid circular dependencies.
 * - Search every exported symbol before changing its signature; callers may live in tests, route
 *   components, desktop code, or MCP wiring.
 * - Keep observable behavior stable unless the task explicitly requests a behavior change and
 *   includes regression coverage.
 * - Prefer the repository's existing helpers and types over parallel abstractions that encode the
 *   same contract twice.
 * - Keep failure behavior explicit: recoverable local failures should degrade visibly without
 *   hiding actionable diagnostics.
 * - Preserve deterministic ordering for lists, maps, serialized values, snapshots, and generated
 *   output where this module participates.
 * - Treat identifiers, API paths, event names, translation keys, and persisted field names as
 *   compatibility surfaces.
 * - Update the truthful file overview when the module's responsibility changes; never let the
 *   header become historical fiction.
 * - Run the narrowest relevant test first, then the area gate, then the full repository
 *   verification before merging.
 *
 * ## Focused validation
 * - Run `npm run typecheck:client` and resolve failures before widening the verification scope.
 * - Run `npm run test:client` and resolve failures before widening the verification scope.
 * - Run `npm run verify` and resolve failures before widening the verification scope.
 *
 * ## Reference maintenance
 * - Regenerate all tracked references with `node scripts/maintain-typescript-docs.ts --write` .
 * - Check this module without writing via
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/MachinesSettings.tsx` .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleSlash, Download, Monitor, RefreshCw, RotateCcw, Save, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { eventBus } from "../lib/eventBus";
import { timeAgo } from "../lib/format";
import type {
  Machine,
  MachineRemovedPayload,
  MachineSyncPayload,
  MirrorStorageResponse,
} from "../lib/types";
import { MachineStorageBlock, MirrorStoragePolicy } from "./MirrorStorageSettings";
import { Checkbox } from "./Checkbox";
import { ConfirmModal } from "./ConfirmModal";

/** Inline editor for one machine's label and editor link template. */
function MachineTextFields({
  machine,
  onSave,
}: {
  machine: Machine;
  onSave: (patch: { label: string | null; editor_url_template: string | null }) => void;
}) {
  const { t } = useTranslation("settings");
  const [label, setLabel] = useState(machine.label || "");
  const [template, setTemplate] = useState(machine.editor_url_template || "");
  const dirty = label !== (machine.label || "") || template !== (machine.editor_url_template || "");
  return (
    <div className="grid grid-cols-1 md:grid-cols-[1fr_2fr_auto] gap-2 items-end">
      <label className="text-[11px] text-gray-500">
        {t("machines.label")}
        <input
          className="input w-full text-xs mt-1"
          value={label}
          placeholder={machine.hostname || machine.id}
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label className="text-[11px] text-gray-500">
        {t("machines.editorTemplate")}
        <input
          className="input w-full text-xs mt-1 font-mono"
          value={template}
          placeholder="vscode://vscode-remote/ssh-remote+host{path}"
          onChange={(e) => setTemplate(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="btn-ghost text-xs disabled:opacity-40"
        disabled={!dirty}
        onClick={() =>
          onSave({
            label: label.trim() || null,
            editor_url_template: template.trim() || null,
          })
        }
      >
        <Save className="w-3.5 h-3.5" /> {t("machines.save")}
      </button>
      <p className="md:col-span-3 text-[10px] text-gray-600 leading-relaxed">
        {t("machines.editorTemplateHint")}
      </p>
    </div>
  );
}

/** Settings section listing every machine that reports to this dashboard. */
export function MachinesSettings() {
  const { t } = useTranslation("settings");
  const [machines, setMachines] = useState<Machine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmForget, setConfirmForget] = useState<Machine | null>(null);
  const [sync, setSync] = useState<Record<string, MachineSyncPayload>>({});
  const [storage, setStorage] = useState<MirrorStorageResponse | null>(null);

  const loadStorage = useCallback(() => {
    Promise.resolve()
      .then(() => api.machines.storage())
      .then(setStorage)
      .catch(() => undefined);
  }, []);

  const load = useCallback(() => {
    Promise.resolve()
      .then(() => api.machines.list())
      .then((res) => {
        setMachines(res.machines);
        setError(null);
      })
      .catch((err: Error) => {
        // Only surface real API failures; a missing client endpoint is "none yet".
        if (api.machines) setError(err.message);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
    loadStorage();
  }, [load, loadStorage]);

  useEffect(
    () =>
      eventBus.subscribe((msg) => {
        if (msg.type === "machine_updated") {
          const machine = msg.data as Machine;
          setMachines((prev) => {
            const next = prev.filter((m) => m.id !== machine.id);
            next.push(machine);
            return next.sort((a, b) =>
              (a.label || a.hostname || a.id).localeCompare(b.label || b.hostname || b.id)
            );
          });
        } else if (msg.type === "machine_removed") {
          const { id } = msg.data as MachineRemovedPayload;
          setMachines((prev) => prev.filter((m) => m.id !== id));
        } else if (msg.type === "machine_sync") {
          const payload = msg.data as MachineSyncPayload;
          setSync((prev) => ({ ...prev, [payload.id]: payload }));
        }
      }),
    []
  );

  /** Apply a patch and merge the server's answer (WS also delivers it). */
  const update = (id: string, patch: Parameters<typeof api.machines.update>[1]) => {
    api.machines
      .update(id, patch)
      .then((res) => setMachines((prev) => prev.map((m) => (m.id === id ? res.machine : m))))
      .catch((err: Error) => setError(err.message));
  };

  const startSync = (id: string) => {
    setSync((prev) => ({ ...prev, [id]: { id, state: "uploading" } }));
    api.machines
      .sync(id)
      .catch((err: Error) =>
        setSync((prev) => ({ ...prev, [id]: { id, state: "error", message: err.message } }))
      );
  };

  const syncLabel = (s: MachineSyncPayload | undefined) => {
    if (!s) return null;
    if (s.state === "done") {
      return t("machines.syncDone", { imported: s.imported ?? 0, tagged: s.tagged ?? 0 });
    }
    if (s.state === "error") return t("machines.syncError", { message: s.message || "" });
    return t(`machines.sync_${s.state}`);
  };

  return (
    <div>
      <h3 className="text-sm font-medium text-gray-300 flex items-center gap-2 mb-1">
        <Monitor className="w-4 h-4 text-gray-500" />
        {t("machines.title")}
      </h3>
      <p className="text-xs text-gray-500 mb-4">{t("machines.description")}</p>

      <div className="card p-4 mb-3 text-[11px] text-gray-400 leading-relaxed">
        <div className="font-medium text-gray-300 mb-1">{t("machines.setupTitle")}</div>
        <ol className="list-decimal pl-4 space-y-0.5">
          <li>{t("machines.setupServer")}</li>
          <li>{t("machines.setupExtension")}</li>
          <li>{t("machines.setupCli")}</li>
        </ol>
      </div>

      {storage && (
        <MirrorStoragePolicy
          settings={storage.settings}
          totalUsage={storage.machines.reduce(
            (sum, m) => ({
              mirror_bytes: sum.mirror_bytes + (m.usage?.mirror_bytes || 0),
              archive_bytes: sum.archive_bytes + (m.usage?.archive_bytes || 0),
            }),
            { mirror_bytes: 0, archive_bytes: 0 }
          )}
          status={storage.status}
          onSaved={loadStorage}
        />
      )}

      {error && <p className="text-xs text-red-400 mb-3">{error}</p>}
      {loading ? (
        <p className="text-xs text-gray-500">{t("machines.loading")}</p>
      ) : machines.length === 0 ? (
        <p className="text-xs text-gray-500">{t("machines.empty")}</p>
      ) : (
        <div className="space-y-3">
          {machines.map((m) => {
            const status = m.revoked
              ? t("machines.revoked")
              : m.online
                ? t("machines.online")
                : m.agent_version
                  ? t("machines.offline")
                  : t("machines.hooksOnly");
            const syncState = sync[m.id];
            const syncing = syncState?.state === "uploading" || syncState?.state === "importing";
            return (
              <div key={m.id} className="card p-4 space-y-3" data-testid={`machine-${m.id}`}>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          m.revoked ? "bg-red-400" : m.online ? "bg-emerald-400" : "bg-gray-600"
                        }`}
                      />
                      <span className="text-sm font-medium text-gray-200 truncate">
                        {m.label || m.hostname || m.id}
                      </span>
                      <span className="text-[10px] text-gray-500">{status}</span>
                    </div>
                    <div className="text-[10px] text-gray-600 font-mono mt-0.5 truncate">
                      {m.id}
                      {m.platform ? ` · ${m.platform}` : ""}
                    </div>
                    <div className="text-[11px] text-gray-500 mt-1 flex flex-wrap gap-x-3">
                      {m.agent_version && (
                        <span>
                          {m.capabilities.client === "vscode"
                            ? t("machines.extensionVersion", { version: m.agent_version })
                            : m.capabilities.client === "cli"
                              ? t("machines.agentVersion", { version: m.agent_version })
                              : t("machines.extensionOld")}
                        </span>
                      )}
                      {m.last_seen_at && !m.online && (
                        <span>{t("machines.lastSeen", { time: timeAgo(m.last_seen_at) })}</span>
                      )}
                      {m.last_hook_at && (
                        <span>{t("machines.lastHook", { time: timeAgo(m.last_hook_at) })}</span>
                      )}
                      {m.online && m.live_processes !== null && (
                        <span>{t("machines.liveProcesses", { count: m.live_processes })}</span>
                      )}
                      {m.projects_dir && <span className="font-mono">{m.projects_dir}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      className="btn-ghost text-xs disabled:opacity-40"
                      disabled={!m.online || syncing}
                      onClick={() => startSync(m.id)}
                      title={t("machines.syncHistoryHint")}
                    >
                      {syncing ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {t("machines.syncHistory")}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      onClick={() => update(m.id, { revoked: !m.revoked })}
                    >
                      {m.revoked ? (
                        <RotateCcw className="w-3.5 h-3.5" />
                      ) : (
                        <CircleSlash className="w-3.5 h-3.5" />
                      )}
                      {m.revoked ? t("machines.restore") : t("machines.revoke")}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs text-red-400 disabled:opacity-40"
                      disabled={m.revoked}
                      onClick={() => setConfirmForget(m)}
                    >
                      <Trash2 className="w-3.5 h-3.5" /> {t("machines.forget")}
                    </button>
                  </div>
                </div>
                {syncState && <p className="text-[11px] text-gray-400">{syncLabel(syncState)}</p>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded-md bg-surface-2 px-3 py-2">
                    <Checkbox
                      checked={m.allow_write}
                      onChange={(v) => update(m.id, { allow_write: v })}
                      label={t("machines.allowWrite")}
                      labelClassName="text-xs text-gray-300"
                    />
                    <p className="text-[10px] text-gray-500 mt-1">
                      {m.capabilities.write
                        ? t("machines.agentWriteOn")
                        : t("machines.agentWriteOff")}
                    </p>
                  </div>
                  <div className="rounded-md bg-surface-2 px-3 py-2">
                    <Checkbox
                      checked={m.allow_run}
                      onChange={(v) => update(m.id, { allow_run: v })}
                      label={t("machines.allowRun")}
                      labelClassName="text-xs text-gray-300"
                    />
                    <p className="text-[10px] text-gray-500 mt-1">
                      {m.capabilities.run ? t("machines.agentRunOn") : t("machines.agentRunOff")}
                    </p>
                  </div>
                </div>
                <MachineTextFields
                  key={`${m.id}:${m.label}:${m.editor_url_template}`}
                  machine={m}
                  onSave={(patch) => update(m.id, patch)}
                />
                {storage && (
                  <MachineStorageBlock
                    machineId={m.id}
                    machineName={m.label || m.hostname || m.id}
                    storage={storage.machines.find((x) => x.id === m.id)}
                    global={storage.settings}
                    machineFields={storage.machine_fields}
                    onChanged={loadStorage}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={!!confirmForget}
        title={t("machines.forgetTitle")}
        message={t("machines.forgetMessage", {
          name: confirmForget?.label || confirmForget?.hostname || confirmForget?.id || "",
        })}
        confirmLabel={t("machines.forget")}
        cancelLabel={t("common:cancel")}
        onCancel={() => setConfirmForget(null)}
        onConfirm={() => {
          const target = confirmForget;
          setConfirmForget(null);
          if (!target) return;
          api.machines
            .remove(target.id)
            .then(() => setMachines((prev) => prev.filter((m) => m.id !== target.id)))
            .catch((err: Error) => setError(err.message));
        }}
      />
    </div>
  );
}
