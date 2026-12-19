/**
 * @file MachineSelect.tsx
 * @description Picker for the machine a page operates on: the dashboard host
 * itself, or a machine whose CCAM agent is connected (Agent Config explorer,
 * Run page). Renders nothing until at least one machine with an agent exists,
 * so single-host installs see no change. Offline machines stay listed (marked)
 * so a selection survives a brief agent reconnect.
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
 * **Module:** client/src/components/MachineSelect.tsx
 * **Area:** client component
 * **Responsibility:**
 * Picker for the machine a page operates on: the dashboard host itself, or a machine whose CCAM
 * agent is connected (Agent Config explorer, Run page). Renders nothing until at least one machine
 * with an agent exists, so single-host installs see no change. Offline machines stay listed
 * (marked) so a selection survives a brief agent reconnect.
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
 * - `../lib/types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./Select` — repository-local contract consumed by this module; review its exports before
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
 * - `MachineSelect` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `MachineSelectProps` (interface) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `HOST` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `MachineSelect` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `MachineSelectProps` (interface) — top-level declaration that helps orient code review and
 *   focused test selection.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/MachineSelect.tsx` .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Monitor } from "lucide-react";
import { api } from "../lib/api";
import { eventBus } from "../lib/eventBus";
import type { Machine, MachineRemovedPayload } from "../lib/types";
import { Select } from "./Select";

/** Props for {@link MachineSelect}. */
export interface MachineSelectProps {
  /** Selected machine id, or null for the dashboard host. */
  value: string | null;
  /** Called with the new machine id (null = dashboard host). */
  onChange: (machineId: string | null) => void;
  /** Show only machines whose agent allows this capability. */
  capability?: "write" | "run";
}

const HOST = "__host__";

/** Machine picker; see the file overview. */
export function MachineSelect({ value, onChange, capability }: MachineSelectProps) {
  const { t } = useTranslation("common");
  const [machines, setMachines] = useState<Machine[]>([]);

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => api.machines.list())
      .then((res) => {
        if (alive) setMachines(res.machines);
      })
      .catch(() => undefined);
    const off = eventBus.subscribe((msg) => {
      if (msg.type === "machine_updated") {
        const machine = msg.data as Machine;
        setMachines((prev) => [...prev.filter((m) => m.id !== machine.id), machine]);
      } else if (msg.type === "machine_removed") {
        const { id } = msg.data as MachineRemovedPayload;
        setMachines((prev) => prev.filter((m) => m.id !== id));
      }
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  const eligible = machines.filter(
    (m) => !m.revoked && m.agent_version && (!capability || m.capabilities[capability])
  );
  if (eligible.length === 0 && !value) return null;

  const options = [
    { value: HOST, label: t("machineSelect.host") },
    ...eligible.map((m) => ({
      value: m.id,
      label: m.label || m.hostname || m.id,
      hint: m.online ? t("machineSelect.online") : t("machineSelect.offline"),
    })),
  ];

  return (
    <div className="inline-flex items-center gap-1.5" aria-label={t("machineSelect.label")}>
      <Monitor className="w-3.5 h-3.5 text-gray-500" aria-hidden="true" />
      <div className="min-w-[10rem]">
        <Select
          value={value ?? HOST}
          options={options}
          onChange={(v) => onChange(v === HOST ? null : v)}
        />
      </div>
    </div>
  );
}
