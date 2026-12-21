/**
 * @file RunningSessions.tsx
 * @description Run page list of the already running sessions that accept
 * messages, per machine, with their current state. Each entry only links to the
 * session's Conversation tab: the message field itself exists there alone.
 * Machines without such a session say why; without any connected machine agent
 * the card is not shown.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/RunningSessions.tsx
 * **Area:** client component
 * **Responsibility:**
 * Run page list of the already running sessions that accept messages, per machine, with their
 * current state. Each entry only links to the session's Conversation tab: the message field itself
 * exists there alone. Machines without such a session say why; without any connected machine agent
 * the card is not shown.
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
 * - `../lib/machineNames` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../lib/machines` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../lib/types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Package dependency edges
 * - `lucide-react` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `react` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `react-i18next` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `react-router` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Public surface
 * - `RunningSessions` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `POLL_MS` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `RunningSessions` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `STATES` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## React and framework hooks
 * - `useEffect` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useMachines` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 * - `useState` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useTranslation` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 *
 * ## Translation namespaces
 * - `run` — visible copy resolves through this namespace; key and interpolation parity applies to
 *   every supported locale.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/RunningSessions.tsx` .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { ChevronRight, MessageSquare } from "lucide-react";
import { api } from "../lib/api";
import { machineNameById } from "../lib/machineNames";
import { useMachines } from "../lib/machines";
import type { SessionInputTargets } from "../lib/types";

const POLL_MS = 10_000;
/** Session states with a short label; anything else reads "unavailable". */
const STATES = ["EBUSY", "EWAITING", "ENOTERMINAL"];

/** Running sessions that can be messaged; see the file overview. */
export function RunningSessions() {
  const { t } = useTranslation("run");
  const machines = useMachines();
  const [targets, setTargets] = useState<SessionInputTargets | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState !== "hidden") {
        try {
          const next = await api.sessions.inputTargets();
          if (alive) setTargets(next);
        } catch {
          /* keep the last known list */
        }
      }
      if (alive) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  if (!targets?.machines.length) return null;

  const machineNote = (reason: string | null) =>
    reason === "ENOAGENT"
      ? t("running.offline")
      : reason === "EUNSUPPORTED"
        ? t("running.oldExtension")
        : reason
          ? t("running.unavailable")
          : t("running.none");

  return (
    <section className="card p-4 space-y-3" data-testid="running-sessions">
      <div>
        <h2 className="text-sm font-medium text-gray-200 flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-accent" aria-hidden="true" />
          {t("running.title")}
        </h2>
        <p className="text-[11px] text-gray-500 mt-1">{t("running.hint")}</p>
      </div>
      <ul className="space-y-1">
        {targets.machines.flatMap((m) => {
          const machine = machineNameById(machines, m.id);
          if (!m.sessions.length) {
            return (
              <li key={m.id} className="px-3 py-1.5 text-xs text-gray-500">
                {machine} · {machineNote(m.reason)}
              </li>
            );
          }
          return m.sessions.map((s) => (
            <li key={s.id}>
              <Link
                to={`/sessions/${encodeURIComponent(s.id)}?tab=conversation`}
                className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-surface-4 transition-colors"
              >
                <span className="min-w-0 flex-1 truncate text-sm text-gray-200">{s.name}</span>
                <span className="text-xs text-gray-500 truncate">{machine}</span>
                <span className={`text-xs ${s.ready ? "text-emerald-400" : "text-amber-300"}`}>
                  {s.ready
                    ? t("running.ready")
                    : s.reason && STATES.includes(s.reason)
                      ? t(`running.state.${s.reason}`)
                      : t("running.unavailable")}
                </span>
                <ChevronRight className="w-4 h-4 text-gray-600" aria-hidden="true" />
              </Link>
            </li>
          ));
        })}
      </ul>
    </section>
  );
}
