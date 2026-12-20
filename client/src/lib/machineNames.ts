/**
 * @file machineNames.ts
 * @description Display names for CCAM machines and data-scope tokens: a
 * machine shows its label, else its hostname (the agent's device name), else
 * its id; `machine:<id>` scope tokens resolve to the same name.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/lib/machineNames.ts
 * **Area:** client library
 * **Responsibility:**
 * Display names for CCAM machines and data-scope tokens: a machine shows its label, else its
 * hostname (the agent's device name), else its id; `machine:<id>` scope tokens resolve to the same
 * name.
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
 * - `./types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Public surface
 * - `MACHINE_SCOPE_PREFIX` (variable) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 * - `machineIdFromScopeToken` (function) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 * - `machineName` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `machineNameById` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `MACHINE_SCOPE_PREFIX` (variable) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `machineIdFromScopeToken` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `machineName` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `machineNameById` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/lib/machineNames.ts` .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import type { Machine } from "./types";

/** Prefix of a machine token in the `sources` data scope (server/lib/source-filter.js). */
export const MACHINE_SCOPE_PREFIX = "machine:";

/** Human name of a machine. */
export function machineName(machine: Pick<Machine, "id" | "label" | "hostname">): string {
  return machine.label || machine.hostname || machine.id;
}

/** The machine id of a `machine:<id>` scope token, or null for any other token. */
export function machineIdFromScopeToken(token: string): string | null {
  return token.startsWith(MACHINE_SCOPE_PREFIX)
    ? token.slice(MACHINE_SCOPE_PREFIX.length) || null
    : null;
}

/** Name of a machine id among the known machines (falls back to a short id). */
export function machineNameById(machines: Machine[], id: string): string {
  const machine = machines.find((m) => m.id === id);
  return machine ? machineName(machine) : id.slice(0, 8);
}
