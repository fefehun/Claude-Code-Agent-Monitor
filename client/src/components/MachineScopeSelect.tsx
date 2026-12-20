/**
 * @file MachineScopeSelect.tsx
 * @description Sidebar picker that narrows every scoped page (Dashboard,
 * Sessions, Kanban, Activity, Analytics, Workflows) to one CCAM machine, the
 * dashboard host's own sessions, or everything. It drives the global data
 * scope (`dataScope.ts`, persisted per browser) with `machine:<id>` tokens;
 * a multi-source selection made in Settings shows as "Custom selection".
 * Renders nothing until at least one machine exists.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/MachineScopeSelect.tsx
 * **Area:** client component
 * **Responsibility:**
 * Sidebar picker that narrows every scoped page (Dashboard, Sessions, Kanban, Activity, Analytics,
 * Workflows) to one CCAM machine, the dashboard host's own sessions, or everything. It drives the
 * global data scope (`dataScope.ts`, persisted per browser) with `machine:<id>` tokens; a
 * multi-source selection made in Settings shows as "Custom selection". Renders nothing until at
 * least one machine exists.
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
 * - `../lib/dataScope` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../lib/machineNames` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../lib/machines` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `./Select` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Package dependency edges
 * - `react-i18next` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Public surface
 * - `MachineScopeSelect` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `ALL` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `CUSTOM` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `HOST` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `MachineScopeSelect` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 *
 * ## React and framework hooks
 * - `useDataScope` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 * - `useMachines` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 * - `useTranslation` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 *
 * ## Translation namespaces
 * - `common` — visible copy resolves through this namespace; key and interpolation parity applies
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/MachineScopeSelect.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useTranslation } from "react-i18next";
import { useDataScope } from "../lib/dataScope";
import { useMachines } from "../lib/machines";
import { MACHINE_SCOPE_PREFIX, machineName } from "../lib/machineNames";
import { Select } from "./Select";

const ALL = "__all__";
const HOST = "local";
const CUSTOM = "__custom__";

/** Machine scope picker; see the file overview. */
export function MachineScopeSelect() {
  const { t } = useTranslation("common");
  const machines = useMachines();
  const [scope, setScope] = useDataScope();
  const visible = machines.filter((m) => !m.revoked);
  if (visible.length === 0) return null;

  const only = scope.selected.length === 1 ? scope.selected[0] : undefined;
  const value: string =
    scope.mode === "all"
      ? ALL
      : scope.mode === "local" || scope.selected.length === 0
        ? HOST
        : only !== undefined && (only === HOST || only.startsWith(MACHINE_SCOPE_PREFIX))
          ? only
          : CUSTOM;

  const options = [
    { value: ALL, label: t("machineScope.all") },
    { value: HOST, label: t("machineScope.host") },
    ...[...visible]
      .sort((a, b) => machineName(a).localeCompare(machineName(b)))
      .map((m) => ({
        value: `${MACHINE_SCOPE_PREFIX}${m.id}`,
        label: machineName(m),
        hint: m.online ? t("machineSelect.online") : t("machineSelect.offline"),
      })),
    ...(value === CUSTOM ? [{ value: CUSTOM, label: t("machineScope.custom") }] : []),
  ];
  // A selected machine that was removed meanwhile stays selectable by id.
  if (!options.some((o) => o.value === value)) {
    options.push({ value, label: value.slice(MACHINE_SCOPE_PREFIX.length).slice(0, 8) });
  }

  const onChange = (next: string) => {
    if (next === CUSTOM) return;
    if (next === ALL) setScope({ mode: "all", selected: scope.selected });
    else if (next === HOST) setScope({ mode: "local", selected: scope.selected });
    else setScope({ mode: "selected", selected: [next] });
  };

  return (
    <div className="rounded-lg border border-border bg-surface-2 p-2" data-testid="machine-scope">
      <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-gray-500">
        {t("machineScope.label")}
      </p>
      <div className="mt-2">
        <Select value={value} onChange={onChange} options={options} />
      </div>
    </div>
  );
}
