/**
 * @file machineScope.ts
 * @description Which machine the Agent Config explorer (`ccConfig`) and the
 * Run page (`run`) operate on: `null` for the dashboard host, or the id of a
 * machine whose CCAM agent then serves the request. Read by api.ts when it
 * builds `/cc-config/*` and `/run/*` requests; kept in its own module so pages
 * and tests can use it independently of the API client.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/lib/machineScope.ts
 * **Area:** client library
 * **Responsibility:**
 * Which machine the Agent Config explorer (`ccConfig`) and the Run page (`run`) operate on: `null`
 * for the dashboard host, or the id of a machine whose CCAM agent then serves the request. Read by
 * api.ts when it builds `/cc-config/*` and `/run/*` requests; kept in its own module so pages and
 * tests can use it independently of the API client.
 *
 * ## Architectural boundary
 * - Provides shared typed behavior or wire contracts consumed by multiple client screens and
 *   components.
 * - Keep functions deterministic and side effects explicit; central helpers amplify both correct
 *   behavior and regressions.
 * - Types mirroring server payloads must stay aligned with serializers, OpenAPI descriptions, and
 *   WebSocket messages.
 *
 * ## Public surface
 * - `getMachineScope` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `MachineScopeArea` (type) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `setMachineScope` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `getMachineScope` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `MachineScopeArea` (type) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `scopes` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `setMachineScope` (function) — top-level declaration that helps orient code review and focused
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/lib/machineScope.ts` .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

export type MachineScopeArea = "ccConfig" | "run";

const scopes: Record<MachineScopeArea, string | null> = { ccConfig: null, run: null };

/** Select the machine an area talks to (null = the dashboard host). */
export function setMachineScope(area: MachineScopeArea, machineId: string | null): void {
  scopes[area] = machineId || null;
}

/** The machine currently selected for an area, or null for the dashboard host. */
export function getMachineScope(area: MachineScopeArea): string | null {
  return scopes[area];
}
