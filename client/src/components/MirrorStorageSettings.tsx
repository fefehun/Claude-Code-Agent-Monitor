/**
 * @file MirrorStorageSettings.tsx
 * @description Editors for the CCAM machine-mirror storage policy shown in
 * Settings › Machines: the server-wide form (archive, retention, quotas,
 * on-demand re-fetch, file limit, maintenance interval) with a "run now"
 * action, and the per-machine block with usage, optional overrides (empty =
 * inherit the server-wide value), and "free mirror now". The mirror is a cache
 * of the machines' transcripts; these actions never touch the machines' files.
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
 * **Module:** client/src/components/MirrorStorageSettings.tsx
 * **Area:** client component
 * **Responsibility:**
 * Editors for the CCAM machine-mirror storage policy shown in Settings › Machines: the server-wide
 * form (archive, retention, quotas, on-demand re-fetch, file limit, maintenance interval) with a
 * "run now" action, and the per-machine block with usage, optional overrides (empty = inherit the
 * server-wide value), and "free mirror now". The mirror is a cache of the machines' transcripts;
 * these actions never touch the machines' files.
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
 * - `../lib/types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./Checkbox` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./ConfirmModal` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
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
 * - `formatStorageBytes` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `MachineStorageBlock` (function) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 * - `MirrorStoragePolicy` (function) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 * - `STORAGE_FIELDS` (variable) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `Draft` (type) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `FieldInput` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `formatStorageBytes` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `Key` (type) — top-level declaration that helps orient code review and focused test selection.
 * - `MachineStorageBlock` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `MirrorStoragePolicy` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `STORAGE_FIELDS` (variable) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `toDraft` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## React and framework hooks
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/MirrorStorageSettings.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Archive, Cloud, Database, HardDrive, Play, Save, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { MachineStorage, MirrorStorageSettings, MirrorStorageStatus } from "../lib/types";
import { timeAgo } from "../lib/format";
import { Checkbox } from "./Checkbox";
import { ConfirmModal } from "./ConfirmModal";

type Key = keyof MirrorStorageSettings;

/** Field order and kinds shared by the global form and machine overrides. */
export const STORAGE_FIELDS: { key: Key; kind: "bool" | "num" | "action" }[] = [
  { key: "archive_enabled", kind: "bool" },
  { key: "archive_after_hours", kind: "num" },
  { key: "active_idle_hours", kind: "num" },
  { key: "archive_retention_days", kind: "num" },
  { key: "mirror_retention_days", kind: "num" },
  { key: "machine_quota_gb", kind: "num" },
  { key: "total_quota_gb", kind: "num" },
  { key: "quota_action", kind: "action" },
  { key: "refetch_on_demand", kind: "bool" },
  { key: "max_file_mb", kind: "num" },
  { key: "sweep_minutes", kind: "num" },
  { key: "checkpoint_minutes", kind: "num" },
  { key: "min_free_disk_gb", kind: "num" },
  { key: "db_backup_hours", kind: "num" },
  { key: "db_backup_retention_days", kind: "num" },
];

/** Human-readable byte count (B … TB). */
export function formatStorageBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

type Draft = Partial<Record<Key, string | boolean>>;

function toDraft(values: Partial<MirrorStorageSettings>): Draft {
  const out: Draft = {};
  for (const { key, kind } of STORAGE_FIELDS) {
    const v = values[key];
    if (v === undefined) continue;
    out[key] = kind === "bool" ? Boolean(v) : String(v);
  }
  return out;
}

/** One labelled input for a storage field; `placeholder` shows the inherited value. */
function FieldInput({
  field,
  value,
  placeholder,
  onChange,
  inheritable,
}: {
  field: (typeof STORAGE_FIELDS)[number];
  value: string | boolean | undefined;
  placeholder?: string;
  onChange: (v: string | boolean | undefined) => void;
  inheritable?: boolean;
}) {
  const { t } = useTranslation("settings");
  const label = t(`machines.storage.fields.${field.key}`);
  if (field.kind === "bool") {
    if (inheritable) {
      return (
        <label className="text-[11px] text-gray-500">
          {label}
          <select
            className="input w-full text-xs mt-1"
            value={value === undefined ? "" : value ? "on" : "off"}
            onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value === "on")}
          >
            <option value="">{t("machines.storage.inherit", { value: placeholder })}</option>
            <option value="on">{t("machines.storage.on")}</option>
            <option value="off">{t("machines.storage.off")}</option>
          </select>
        </label>
      );
    }
    return (
      <div className="pt-4">
        <Checkbox
          checked={value === true}
          onChange={(v) => onChange(v)}
          label={label}
          labelClassName="text-xs text-gray-300"
        />
      </div>
    );
  }
  if (field.kind === "action") {
    return (
      <label className="text-[11px] text-gray-500">
        {label}
        <select
          className="input w-full text-xs mt-1"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          {inheritable && (
            <option value="">{t("machines.storage.inherit", { value: placeholder })}</option>
          )}
          <option value="evict">{t("machines.storage.action_evict")}</option>
          <option value="stop">{t("machines.storage.action_stop")}</option>
        </select>
      </label>
    );
  }
  return (
    <label className="text-[11px] text-gray-500">
      {label}
      <input
        className="input w-full text-xs mt-1"
        type="number"
        min={0}
        step="any"
        value={typeof value === "string" ? value : ""}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
      />
    </label>
  );
}

/** Google Drive, disk, and database-backup status lines. */
function StorageStatusPanel({
  status,
  onBackup,
  busy,
}: {
  status: MirrorStorageStatus;
  onBackup: () => void;
  busy: boolean;
}) {
  const { t } = useTranslation("settings");
  const g = status.gdrive;
  const driveState = !g.enabled
    ? t("machines.storage.driveOff")
    : g.connected && g.mounted
      ? t("machines.storage.driveOk")
      : g.connected
        ? t("machines.storage.driveNotMounted")
        : t("machines.storage.driveDown", { error: g.error || "" });
  const driveTone = !g.enabled
    ? "text-gray-500"
    : g.connected && g.mounted
      ? "text-emerald-400"
      : "text-red-400";
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]" data-testid="storage-status">
      <div className="rounded-md bg-surface-2 px-3 py-2">
        <div className="flex items-center gap-1.5 text-gray-300">
          <Cloud className="w-3.5 h-3.5 text-gray-500" /> {t("machines.storage.drive")}
        </div>
        <div className={`mt-1 ${driveTone}`}>{driveState}</div>
        {g.enabled && (
          <div className="text-gray-500 mt-0.5">
            {t("machines.storage.pendingUpload", {
              size: formatStorageBytes(status.pending_upload_bytes),
            })}
            {g.last_upload_at
              ? ` · ${t("machines.storage.lastUpload", { time: timeAgo(g.last_upload_at) })}`
              : ""}
          </div>
        )}
        {g.enabled && (
          <div className="text-gray-500 mt-0.5" data-testid="storage-checkpoint">
            {status.last_checkpoint_at
              ? t("machines.storage.lastCheckpoint", { time: timeAgo(status.last_checkpoint_at) })
              : t("machines.storage.noCheckpoint")}
          </div>
        )}
        {g.enabled && g.last_error && (
          <div className="text-amber-400 mt-0.5 truncate" title={g.last_error}>
            {t("machines.storage.lastError", { error: g.last_error })}
          </div>
        )}
      </div>
      <div className="rounded-md bg-surface-2 px-3 py-2">
        <div className="flex items-center gap-1.5 text-gray-300">
          <HardDrive className="w-3.5 h-3.5 text-gray-500" /> {t("machines.storage.disk")}
        </div>
        <div className={`mt-1 ${status.disk_pressure ? "text-red-400" : "text-gray-400"}`}>
          {status.disk
            ? t("machines.storage.diskFree", {
                free: formatStorageBytes(status.disk.free_bytes),
                total: formatStorageBytes(status.disk.total_bytes),
              })
            : "—"}
        </div>
        <div className="text-gray-500 mt-0.5">
          {status.disk_pressure
            ? t("machines.storage.diskPressure", { floor: status.min_free_disk_gb })
            : t("machines.storage.diskFloor", { floor: status.min_free_disk_gb })}
        </div>
      </div>
      <div className="rounded-md bg-surface-2 px-3 py-2">
        <div className="flex items-center justify-between gap-2 text-gray-300">
          <span className="flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-gray-500" /> {t("machines.storage.dbBackup")}
          </span>
          {g.enabled && (
            <button
              type="button"
              className="btn-ghost text-[11px]"
              disabled={busy}
              onClick={onBackup}
            >
              {t("machines.storage.backupNow")}
            </button>
          )}
        </div>
        <div className="mt-1 text-gray-400">
          {!g.enabled
            ? t("machines.storage.dbBackupNeedsDrive")
            : status.last_db_backup_at
              ? t("machines.storage.lastDbBackup", { time: timeAgo(status.last_db_backup_at) })
              : t("machines.storage.noDbBackup")}
        </div>
      </div>
    </div>
  );
}

/** Server-wide storage policy form. */
export function MirrorStoragePolicy({
  settings,
  totalUsage,
  status,
  onSaved,
}: {
  settings: MirrorStorageSettings;
  totalUsage: { mirror_bytes: number; archive_bytes: number };
  status?: MirrorStorageStatus;
  onSaved: () => void;
}) {
  const { t } = useTranslation("settings");
  const [draft, setDraft] = useState<Draft>(() => toDraft(settings));
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setDraft(toDraft(settings)), [settings]);

  const save = () => {
    setBusy(true);
    const patch: Partial<Record<Key, unknown>> = {};
    for (const { key } of STORAGE_FIELDS) {
      if (draft[key] !== undefined) patch[key] = draft[key];
    }
    api.machines
      .updateStorage(patch)
      .then(() => {
        setMessage(t("machines.storage.saved"));
        onSaved();
      })
      .catch((err: Error) => setMessage(err.message))
      .finally(() => setBusy(false));
  };

  const runNow = () => {
    setBusy(true);
    api.machines
      .sweep()
      .then((r) =>
        setMessage(
          t("machines.storage.sweepDone", {
            archived: r.archived,
            released: r.released,
            freed: formatStorageBytes(r.freedBytes),
          })
        )
      )
      .then(onSaved)
      .catch((err: Error) => setMessage(err.message))
      .finally(() => setBusy(false));
  };

  return (
    <div className="card p-4 mb-3 space-y-3" data-testid="mirror-storage-policy">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="text-xs font-medium text-gray-300 flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-gray-500" />
            {t("machines.storage.title")}
          </div>
          <p className="text-[11px] text-gray-500 mt-0.5 max-w-2xl leading-relaxed">
            {t("machines.storage.description")}
          </p>
          <p className="text-[11px] text-gray-400 mt-1">
            {t("machines.storage.usage", {
              mirror: formatStorageBytes(totalUsage.mirror_bytes),
              archive: formatStorageBytes(totalUsage.archive_bytes),
            })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={runNow}>
            <Play className="w-3.5 h-3.5" /> {t("machines.storage.runNow")}
          </button>
          <button type="button" className="btn-primary text-xs" disabled={busy} onClick={save}>
            <Save className="w-3.5 h-3.5" /> {t("machines.save")}
          </button>
        </div>
      </div>
      {status && (
        <StorageStatusPanel
          status={status}
          busy={busy}
          onBackup={() => {
            setBusy(true);
            api.machines
              .dbBackup()
              .then((r) =>
                setMessage(
                  r.ok ? t("machines.storage.backupDone") : t("machines.storage.backupFailed")
                )
              )
              .then(onSaved)
              .catch((err: Error) => setMessage(err.message))
              .finally(() => setBusy(false));
          }}
        />
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {STORAGE_FIELDS.map((field) => (
          <div key={field.key}>
            <FieldInput
              field={field}
              value={draft[field.key]}
              onChange={(v) => setDraft((d) => ({ ...d, [field.key]: v }))}
            />
            <p className="text-[10px] text-gray-600 mt-1 leading-snug">
              {t(`machines.storage.hints.${field.key}`)}
            </p>
          </div>
        ))}
      </div>
      {message && <p className="text-[11px] text-gray-400">{message}</p>}
    </div>
  );
}

/** Per-machine usage, overrides, and "free mirror now". */
export function MachineStorageBlock({
  machineId,
  machineName,
  storage,
  global,
  machineFields,
  onChanged,
}: {
  machineId: string;
  machineName: string;
  storage: MachineStorage | undefined;
  global: MirrorStorageSettings;
  machineFields: Key[];
  onChanged: () => void;
}) {
  const { t } = useTranslation("settings");
  const [draft, setDraft] = useState<Draft>(() => toDraft(storage?.overrides || {}));
  const [message, setMessage] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const fields = STORAGE_FIELDS.filter((f) => machineFields.includes(f.key));

  useEffect(() => setDraft(toDraft(storage?.overrides || {})), [storage]);

  const show = (key: Key) => {
    const v = global[key];
    if (typeof v === "boolean") return v ? t("machines.storage.on") : t("machines.storage.off");
    if (key === "quota_action") return t(`machines.storage.action_${v}`);
    return String(v);
  };

  const save = () => {
    const patch: Partial<Record<Key, unknown>> = {};
    for (const { key } of fields) patch[key] = draft[key] === undefined ? null : draft[key];
    api.machines
      .update(machineId, { storage: patch })
      .then(() => {
        setMessage(t("machines.storage.saved"));
        onChanged();
      })
      .catch((err: Error) => setMessage(err.message));
  };

  return (
    <details className="rounded-md bg-surface-2 px-3 py-2">
      <summary className="text-xs text-gray-300 cursor-pointer flex items-center gap-2 flex-wrap">
        <Archive className="w-3.5 h-3.5 text-gray-500" />
        {t("machines.storage.machineTitle")}
        {storage?.usage && (
          <span className="text-[11px] text-gray-500">
            {t("machines.storage.usage", {
              mirror: formatStorageBytes(storage.usage.mirror_bytes),
              archive: formatStorageBytes(storage.usage.archive_bytes),
            })}
          </span>
        )}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-[10px] text-gray-600">{t("machines.storage.overrideHint")}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {fields.map((field) => (
            <FieldInput
              key={field.key}
              field={field}
              inheritable
              value={draft[field.key]}
              placeholder={show(field.key)}
              onChange={(v) => setDraft((d) => ({ ...d, [field.key]: v }))}
            />
          ))}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" className="btn-ghost text-xs" onClick={save}>
            <Save className="w-3.5 h-3.5" /> {t("machines.save")}
          </button>
          <button
            type="button"
            className="btn-ghost text-xs text-amber-400"
            onClick={() => setConfirmPurge(true)}
          >
            <Trash2 className="w-3.5 h-3.5" /> {t("machines.storage.purge")}
          </button>
          {message && <span className="text-[11px] text-gray-400">{message}</span>}
        </div>
      </div>
      <ConfirmModal
        open={confirmPurge}
        destructive={false}
        title={t("machines.storage.purgeTitle")}
        message={t("machines.storage.purgeMessage", { name: machineName })}
        confirmLabel={t("machines.storage.purge")}
        cancelLabel={t("common:cancel")}
        onCancel={() => setConfirmPurge(false)}
        onConfirm={() => {
          setConfirmPurge(false);
          api.machines
            .purgeMirror(machineId)
            .then((r) => {
              setMessage(
                t("machines.storage.purgeDone", {
                  sessions: r.sessions,
                  freed: formatStorageBytes(r.freedBytes),
                })
              );
              onChanged();
            })
            .catch((err: Error) => setMessage(err.message));
        }}
      />
    </details>
  );
}
