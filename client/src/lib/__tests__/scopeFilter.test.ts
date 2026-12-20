/**
 * @file Tests for the client-side data-scope filter of live messages: machine,
 * dashboard-host and remote-source scopes plus the product scope match the
 * server's `?sources=` / `?providers=` rules.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/lib/__tests__/scopeFilter.test.ts
 * **Area:** client test
 * **Responsibility:**
 * Tests for the client-side data-scope filter of live messages: machine, dashboard-host and
 * remote-source scopes plus the product scope match the server's `?sources=` / `?providers=` rules.
 *
 * ## Architectural boundary
 * - Protects an observable client contract using Vitest and, for UI, Testing Library semantics.
 * - The test should fail for a meaningful production regression, not for harmless implementation
 *   rearrangement.
 * - Mocks isolate unavailable boundaries; they should not replace the behavior that the test claims
 *   to prove.
 *
 * ## Local dependency edges
 * - `../dataScope` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `../scopeFilter` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `../types` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Package dependency edges
 * - `vitest` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Top-level implementation landmarks
 * - `all` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `fromHost` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `fromM1` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `fromRemote` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `host` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `m1` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `mixed` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## Named test contracts
 * - `applies the product scope (Claude includes Cursor)` — executable behavior named by this suite;
 *   preserve the observable contract or update the test with rationale.
 * - `filters per-session messages and passes everything else` — executable behavior named by this
 *   suite; preserve the observable contract or update the test with rationale.
 * - `inDataScope` — executable behavior named by this suite; preserve the observable contract or
 *   update the test with rationale.
 * - `keeps everything for all machines` — executable behavior named by this suite; preserve the
 *   observable contract or update the test with rationale.
 * - `keeps items without scope fields (older servers)` — executable behavior named by this suite;
 *   preserve the observable contract or update the test with rationale.
 * - `limits a machine scope to that machine` — executable behavior named by this suite; preserve
 *   the observable contract or update the test with rationale.
 * - `limits the dashboard host scope to its own sessions` — executable behavior named by this
 *   suite; preserve the observable contract or update the test with rationale.
 * - `messageInScope` — executable behavior named by this suite; preserve the observable contract or
 *   update the test with rationale.
 *
 * ## Area invariants
 * - Name the user-visible or contract-level behavior in each test title so failures explain the
 *   regression.
 * - Query rendered UI by role, accessible name, or meaningful text before reaching for
 *   implementation selectors.
 * - Reset mocks, timers, globals, storage, and DOM state so execution order cannot change outcomes.
 * - Await asynchronous rendering and user interactions instead of relying on arbitrary sleeps.
 * - Keep fixtures minimal but structurally realistic, including provider and source fields used by
 *   production branches.
 * - Assert important negative behavior when duplicate events, stale responses, or absent data are
 *   the known risk.
 * - Avoid snapshots for volatile values unless serializers normalize them and review remains
 *   readable.
 * - Exercise keyboard and accessibility behavior for controls whose semantics matter beyond visual
 *   output.
 * - Do not assert internal hook state when the same contract can be observed through rendered
 *   output or callbacks.
 * - When fixing a regression, prove the test fails on the broken implementation before accepting
 *   the fix.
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
 * - Run `npm run test:client` and resolve failures before widening the verification scope.
 * - Run `npm run typecheck:client` and resolve failures before widening the verification scope.
 * - Run `npm run verify` and resolve failures before widening the verification scope.
 *
 * ## Reference maintenance
 * - Regenerate all tracked references with `node scripts/maintain-typescript-docs.ts --write` .
 * - Check this module without writing via
 *   `node scripts/maintain-typescript-docs.ts --check client/src/lib/__tests__/scopeFilter.test.ts`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { describe, expect, it } from "vitest";
import { inDataScope, messageInScope } from "../scopeFilter";
import type { DataScope } from "../dataScope";
import type { WSMessage } from "../types";

const all: DataScope = { mode: "all", selected: [], provider: "both" };
const host: DataScope = { mode: "local", selected: [], provider: "both" };
const m1: DataScope = { mode: "selected", selected: ["machine:m1"], provider: "both" };
const mixed: DataScope = { mode: "selected", selected: ["machine:m2", "src_x"], provider: "both" };

const fromM1 = { machine_id: "m1", source: "local", provider: "claude" };
const fromHost = { machine_id: null, source: "local", provider: "claude" };
const fromRemote = { machine_id: null, source: "src_x", provider: "claude" };

describe("inDataScope", () => {
  it("keeps everything for all machines", () => {
    for (const item of [fromM1, fromHost, fromRemote]) expect(inDataScope(item, all)).toBe(true);
  });

  it("limits the dashboard host scope to its own sessions", () => {
    expect(inDataScope(fromHost, host)).toBe(true);
    expect(inDataScope(fromM1, host)).toBe(false);
    expect(inDataScope(fromRemote, host)).toBe(false);
  });

  it("limits a machine scope to that machine", () => {
    expect(inDataScope(fromM1, m1)).toBe(true);
    expect(inDataScope(fromHost, m1)).toBe(false);
    expect(inDataScope({ ...fromM1, machine_id: "m2" }, m1)).toBe(false);
    expect(inDataScope(fromRemote, mixed)).toBe(true);
    expect(inDataScope({ ...fromM1, machine_id: "m2" }, mixed)).toBe(true);
  });

  it("applies the product scope (Claude includes Cursor)", () => {
    const claude: DataScope = { ...all, provider: "claude" };
    expect(inDataScope({ ...fromHost, provider: "cursor" }, claude)).toBe(true);
    expect(inDataScope({ ...fromHost, provider: "codex" }, claude)).toBe(false);
    expect(inDataScope({ ...fromHost, provider: "codex" }, { ...all, provider: "codex" })).toBe(
      true
    );
  });

  it("keeps items without scope fields (older servers)", () => {
    expect(inDataScope({}, m1)).toBe(true);
  });
});

describe("messageInScope", () => {
  const msg = (type: string, data: unknown) => ({ type, data, timestamp: "" }) as WSMessage;
  it("filters per-session messages and passes everything else", () => {
    expect(messageInScope(msg("new_event", { session_id: "s", ...fromM1 }), host)).toBe(false);
    expect(messageInScope(msg("session_updated", { id: "s", ...fromHost }), host)).toBe(true);
    expect(messageInScope(msg("machine_updated", { id: "m1" }), host)).toBe(true);
  });
});
