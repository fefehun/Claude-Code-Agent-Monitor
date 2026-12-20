/**
 * @file Tests for the sidebar machine scope picker and the machine badge:
 * hidden without machines, scoping every page to one machine / the dashboard
 * host / everything through the global data scope, and naming a session's
 * machine.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/__tests__/MachineScopeSelect.test.tsx
 * **Area:** client test
 * **Responsibility:**
 * Tests for the sidebar machine scope picker and the machine badge: hidden without machines,
 * scoping every page to one machine / the dashboard host / everything through the global data
 * scope, and naming a session's machine.
 *
 * ## Architectural boundary
 * - Protects an observable client contract using Vitest and, for UI, Testing Library semantics.
 * - The test should fail for a meaningful production regression, not for harmless implementation
 *   rearrangement.
 * - Mocks isolate unavailable boundaries; they should not replace the behavior that the test claims
 *   to prove.
 *
 * ## Local dependency edges
 * - `../../lib/dataScope` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../../lib/machines` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../../lib/types` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../MachineBadge` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../MachineScopeSelect` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 *
 * ## Package dependency edges
 * - `@testing-library/react` — external package boundary; keep usage within the installed version
 *   and the repository's existing adapter patterns.
 * - `vitest` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Top-level implementation landmarks
 * - `list` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `machine` (function) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## Named test contracts
 * - `MachineBadge` — executable behavior named by this suite; preserve the observable contract or
 *   update the test with rationale.
 * - `MachineScopeSelect` — executable behavior named by this suite; preserve the observable
 *   contract or update the test with rationale.
 * - `names the session's machine and stays empty for host sessions` — executable behavior named by
 *   this suite; preserve the observable contract or update the test with rationale.
 * - `renders nothing while no machine exists` — executable behavior named by this suite; preserve
 *   the observable contract or update the test with rationale.
 * - `scopes the dashboard to one machine, the host, or everything` — executable behavior named by
 *   this suite; preserve the observable contract or update the test with rationale.
 * - `shows a multi-source Settings selection as a custom selection` — executable behavior named by
 *   this suite; preserve the observable contract or update the test with rationale.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/__tests__/MachineScopeSelect.test.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Machine } from "../../lib/types";

const list = vi.fn();
vi.mock("../../lib/api", () => ({
  api: { machines: { list: (...a: unknown[]) => list(...a) } },
}));

import { MachineScopeSelect } from "../MachineScopeSelect";
import { MachineBadge } from "../MachineBadge";
import { __resetMachinesForTest } from "../../lib/machines";
import { activeSourcesParam, getScope, setScope } from "../../lib/dataScope";

function machine(over: Partial<Machine> = {}): Machine {
  return {
    id: "m-1",
    hostname: "proxmox-minipc",
    label: null,
    platform: "linux",
    claude_home: "/config/.claude",
    projects_dir: "/config/.claude/projects",
    agent_version: "2.5.1",
    capabilities: {},
    allow_write: false,
    allow_run: false,
    revoked: false,
    online: true,
    ...over,
  } as Machine;
}

beforeEach(() => {
  __resetMachinesForTest();
  list.mockReset();
  setScope({ mode: "all", selected: [] });
});

describe("MachineScopeSelect", () => {
  it("renders nothing while no machine exists", async () => {
    list.mockResolvedValue({ machines: [] });
    const { container } = render(<MachineScopeSelect />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });

  it("scopes the dashboard to one machine, the host, or everything", async () => {
    list.mockResolvedValue({
      machines: [machine(), machine({ id: "m-2", hostname: "laptop", label: "Work laptop" })],
    });
    render(<MachineScopeSelect />);
    const trigger = await screen.findByRole("button", { name: /All machines/ });

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: /proxmox-minipc/ }));
    expect(getScope()).toMatchObject({ mode: "selected", selected: ["machine:m-1"] });
    expect(activeSourcesParam()).toBe("machine:m-1");

    fireEvent.click(screen.getByRole("button", { name: /proxmox-minipc/ }));
    fireEvent.click(screen.getByRole("option", { name: /Dashboard host/ }));
    expect(activeSourcesParam()).toBe("local");

    fireEvent.click(screen.getByRole("button", { name: /Dashboard host/ }));
    fireEvent.click(screen.getByRole("option", { name: /All machines/ }));
    expect(activeSourcesParam()).toBeNull();
  });

  it("shows a multi-source Settings selection as a custom selection", async () => {
    list.mockResolvedValue({ machines: [machine()] });
    act(() => setScope({ mode: "selected", selected: ["machine:m-1", "src_x"] }));
    render(<MachineScopeSelect />);
    expect(await screen.findByRole("button", { name: /Custom selection/ })).toBeTruthy();
  });
});

describe("MachineBadge", () => {
  it("names the session's machine and stays empty for host sessions", async () => {
    list.mockResolvedValue({ machines: [machine({ label: "Mini PC" })] });
    const { container, rerender } = render(<MachineBadge machineId={null} />);
    expect(container.innerHTML).toBe("");
    rerender(<MachineBadge machineId="m-1" />);
    expect(await screen.findByText("Mini PC")).toBeTruthy();
    expect(screen.getByTestId("machine-badge").getAttribute("title")).toBe("Machine: Mini PC");
  });
});
