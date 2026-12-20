/**
 * @file scopeFilter.ts
 * @description Client-side twin of the server's data-scope filter
 * (server/lib/source-filter.js + provider-filter.js) for live WebSocket
 * messages. API reads are scoped by `?sources=` / `?providers=`; live updates
 * that a component shows directly (the Dashboard's latest activity,
 * notifications, sound cues, Tabby) must apply the same rule, or a machine
 * filter shows every machine's newest actions. Sessions carry `machine_id`,
 * `source` and `provider`; the server adds them to per-session messages
 * (events, agents). Items without these fields (older servers) are kept.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/lib/scopeFilter.ts
 * **Area:** client library
 * **Responsibility:**
 * Client-side twin of the server's data-scope filter (server/lib/source-filter.js +
 * provider-filter.js) for live WebSocket messages. API reads are scoped by `?sources=` /
 * `?providers=` ; live updates that a component shows directly (the Dashboard's latest activity,
 * notifications, sound cues, Tabby) must apply the same rule, or a machine filter shows every
 * machine's newest actions. Sessions carry `machine_id` , `source` and `provider` ; the server adds
 * them to per-session messages (events, agents). Items without these fields (older servers) are
 * kept.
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
 * - `./dataScope` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `./types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Public surface
 * - `inDataScope` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `messageInScope` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `ScopedItem` (interface) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `inDataScope` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `MACHINE_PREFIX` (variable) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `messageInScope` (function) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `ScopedItem` (interface) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `SESSION_SCOPED_TYPES` (variable) — top-level declaration that helps orient code review and
 *   focused test selection.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/lib/scopeFilter.ts` .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { getScope, type DataScope } from "./dataScope";
import type { WSMessage } from "./types";

/** Scope-relevant fields of a session, or of an event / agent the server enriched. */
export interface ScopedItem {
  source?: string | null;
  machine_id?: string | null;
  provider?: string | null;
}

const MACHINE_PREFIX = "machine:";

/** Live message types that belong to one session (and so to one machine / product). */
const SESSION_SCOPED_TYPES = new Set<string>([
  "new_event",
  "session_created",
  "session_updated",
  "agent_created",
  "agent_updated",
]);

/** Whether a session (or an enriched event / agent) is inside the data scope. */
export function inDataScope(
  item: ScopedItem | null | undefined,
  scope: DataScope = getScope()
): boolean {
  if (!item || typeof item !== "object") return true;
  const product = scope.provider ?? "claude";
  if (product !== "both" && item.provider) {
    // "Claude Code" means the Claude-compatible family (Claude + Cursor).
    const allowed = product === "claude" ? ["claude", "cursor"] : ["codex"];
    if (!allowed.includes(item.provider)) return false;
  }
  if (scope.mode === "all") return true;
  if (item.machine_id === undefined && item.source === undefined) return true;
  const tokens = scope.mode === "local" || scope.selected.length === 0 ? ["local"] : scope.selected;
  if (item.machine_id) return tokens.includes(`${MACHINE_PREFIX}${item.machine_id}`);
  const source = item.source || "local";
  return tokens.includes(source);
}

/** Whether a live message should reach scope-aware UI (non-session messages always do). */
export function messageInScope(msg: WSMessage, scope: DataScope = getScope()): boolean {
  if (!SESSION_SCOPED_TYPES.has(msg.type)) return true;
  return inDataScope(msg.data as ScopedItem, scope);
}
