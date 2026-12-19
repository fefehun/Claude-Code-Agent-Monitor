/**
 * @file machines.ts
 * @description Shared client-side cache of the machines reporting through
 * CCAM agents (`/api/machines`), kept current from `machine_updated` /
 * `machine_removed` WebSocket messages, plus the Open in Editor link builder
 * for sessions that run on such a machine.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/lib/machines.ts
 * **Area:** client library
 * **Responsibility:**
 * Shared client-side cache of the machines reporting through CCAM agents (`/api/machines`), kept
 * current from `machine_updated` / `machine_removed` WebSocket messages, plus the Open in Editor
 * link builder for sessions that run on such a machine.
 *
 * ## Architectural boundary
 * - Provides shared typed behavior or wire contracts consumed by multiple client screens and
 *   components.
 * - Keep functions deterministic and side effects explicit; central helpers amplify both correct
 *   behavior and regressions.
 * - Types mirroring server payloads must stay aligned with serializers, OpenAPI descriptions, and
 *   WebSocket messages.
 *
 * ## Local dependency edges
 * - `./api` — repository-local contract consumed by this module; review its exports before changing
 *   assumptions here.
 * - `./eventBus` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Package dependency edges
 * - `react` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Public surface
 * - `__resetMachinesForTest` (function) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 * - `machineEditorUrl` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `useMachines` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `__resetMachinesForTest` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `emit` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `ensureLoaded` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `listeners` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `loaded` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `loading` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `machineEditorUrl` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `machines` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `subscribe` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `unsubscribe` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `useMachines` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## React and framework hooks
 * - `useSyncExternalStore` — lifecycle/state dependency detected in this module; preserve
 *   dependency freshness and cleanup semantics.
 *
 * ## Area invariants
 * - Preserve null, undefined, zero, and empty distinctions when they carry different server or
 *   presentation meaning.
 * - Do not mutate caller-owned collections in formatters, mergers, grouping helpers, or selectors.
 * - Keep stable sorting and tie-breakers explicit so live updates do not reorder equal records
 *   unpredictably.
 * - Use exhaustive checks for discriminated unions when new providers, messages, or statuses can be
 *   added.
 * - Keep URL construction encoded and route through shared auth/source-scope behavior.
 * - Return errors with enough context for the UI to explain the failed action without leaking
 *   secrets.
 * - Avoid browser globals at module evaluation time unless the module is deliberately browser-only
 *   and tested as such.
 * - Keep formatting locale-aware where the chosen UI language, not the browser default, owns the
 *   output.
 * - Document non-obvious thresholds, unit conversions, and compatibility fallbacks beside their
 *   definitions.
 * - Add table-driven tests for boundary values because library helpers often serve many visually
 *   unrelated screens.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/lib/machines.ts` .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useSyncExternalStore } from "react";
import { api } from "./api";
import { eventBus } from "./eventBus";
import type { Machine, MachineRemovedPayload } from "./types";

let machines: Machine[] = [];
let loaded = false;
let loading = false;
let unsubscribe: (() => void) | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function ensureLoaded(): void {
  if (!unsubscribe) {
    unsubscribe = eventBus.subscribe((msg) => {
      if (msg.type === "machine_updated") {
        const machine = msg.data as Machine;
        machines = [...machines.filter((m) => m.id !== machine.id), machine];
        emit();
      } else if (msg.type === "machine_removed") {
        const { id } = msg.data as MachineRemovedPayload;
        machines = machines.filter((m) => m.id !== id);
        emit();
      }
    });
  }
  if (loaded || loading) return;
  loading = true;
  // `then` keeps a missing endpoint (older server, partial test mocks) a
  // rejected promise instead of a render-time exception.
  Promise.resolve()
    .then(() => api.machines.list())
    .then((res) => {
      machines = res.machines;
      loaded = true;
      emit();
    })
    .catch(() => undefined)
    .finally(() => {
      loading = false;
    });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  ensureLoaded();
  return () => listeners.delete(listener);
}

/** Every known machine (empty until loaded). */
export function useMachines(): Machine[] {
  return useSyncExternalStore(subscribe, () => machines);
}

/**
 * Build a machine's Open in Editor link: `{path}` in the template becomes the
 * session folder — URL-encoded when it sits in a query string, path-encoded
 * otherwise. Returns null without a template or folder.
 */
export function machineEditorUrl(
  machine: Pick<Machine, "editor_url_template"> | null | undefined,
  cwd: string | null | undefined
): string | null {
  const template = machine?.editor_url_template;
  if (!template || !cwd || !template.includes("{path}")) return null;
  const inQuery =
    template.indexOf("?") !== -1 && template.indexOf("?") < template.indexOf("{path}");
  return template.replace("{path}", inQuery ? encodeURIComponent(cwd) : encodeURI(cwd));
}

/** Test hook: reset the module cache. */
export function __resetMachinesForTest(): void {
  machines = [];
  loaded = false;
  loading = false;
  unsubscribe?.();
  unsubscribe = null;
}
