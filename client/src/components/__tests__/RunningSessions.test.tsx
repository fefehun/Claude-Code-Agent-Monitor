/**
 * @file RunningSessions.test.tsx
 * @description The Run page's list of messageable running sessions: links to
 * the Conversation tab, shows each state, and explains machines without one.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/__tests__/RunningSessions.test.tsx
 * **Area:** client test
 * **Responsibility:**
 * The Run page's list of messageable running sessions: links to the Conversation tab, shows each
 * state, and explains machines without one.
 *
 * ## Architectural boundary
 * - Protects an observable client contract using Vitest and, for UI, Testing Library semantics.
 * - The test should fail for a meaningful production regression, not for harmless implementation
 *   rearrangement.
 * - Mocks isolate unavailable boundaries; they should not replace the behavior that the test claims
 *   to prove.
 *
 * ## Local dependency edges
 * - `../RunningSessions` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 *
 * ## Package dependency edges
 * - `@testing-library/react` — external package boundary; keep usage within the installed version
 *   and the repository's existing adapter patterns.
 * - `react-router` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `vitest` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Top-level implementation landmarks
 * - `inputTargets` (variable) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `show` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## Named test contracts
 * - `is hidden without connected machines` — executable behavior named by this suite; preserve the
 *   observable contract or update the test with rationale.
 * - `links to the conversation and shows each state` — executable behavior named by this suite;
 *   preserve the observable contract or update the test with rationale.
 * - `RunningSessions` — executable behavior named by this suite; preserve the observable contract
 *   or update the test with rationale.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/__tests__/RunningSessions.test.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const inputTargets = vi.fn();
vi.mock("../../lib/api", () => ({
  api: {
    machines: {
      list: () =>
        Promise.resolve({
          machines: ["m1", "m2", "m3", "m4"].map((id) => ({ id, hostname: `host-${id}` })),
        }),
    },
    sessions: { inputTargets: () => inputTargets() },
  },
}));

import { RunningSessions } from "../RunningSessions";

const show = () =>
  render(
    <MemoryRouter>
      <RunningSessions />
    </MemoryRouter>
  );

beforeEach(() => inputTargets.mockReset());

describe("RunningSessions", () => {
  it("links to the conversation and shows each state", async () => {
    inputTargets.mockResolvedValue({
      reason: null,
      machines: [
        {
          id: "m1",
          reason: null,
          sessions: [
            { id: "s1", name: "workspace-manager", ready: true, reason: null },
            { id: "s2", name: "project-manager", ready: false, reason: "EBUSY" },
          ],
        },
        { id: "m2", reason: "ENOAGENT", sessions: [] },
        { id: "m3", reason: "EUNSUPPORTED", sessions: [] },
        { id: "m4", reason: null, sessions: [] },
      ],
    });
    show();
    const link = await screen.findByRole("link", { name: /workspace-manager/ });
    expect(link.getAttribute("href")).toBe("/sessions/s1?tab=conversation");
    expect(link.textContent).toContain("Ready");
    expect(screen.getByRole("link", { name: /project-manager/ }).textContent).toContain("Working");
    expect(await screen.findByText("host-m2 · Offline")).toBeTruthy();
    expect(screen.getByText("host-m3 · Needs extension 1.10.0 or later")).toBeTruthy();
    expect(screen.getByText("host-m4 · No running session accepts messages")).toBeTruthy();
    // The message field exists only in the conversation.
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("is hidden without connected machines", async () => {
    inputTargets.mockResolvedValue({ reason: null, machines: [] });
    show();
    await waitFor(() => expect(inputTargets).toHaveBeenCalled());
    expect(screen.queryByTestId("running-sessions")).toBeNull();
  });
});
