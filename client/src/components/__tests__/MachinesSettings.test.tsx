/**
 * @file MachinesSettings.test.tsx
 * @description Unit tests for the Machines settings panel and the remote Open
 * in Editor link: listing machines with their agent state, toggling the
 * dashboard-side write/run permissions, live updates from `machine_updated`,
 * and building editor links from a machine's template.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/__tests__/MachinesSettings.test.tsx
 * **Area:** client test
 * **Responsibility:**
 * Unit tests for the Machines settings panel and the remote Open in Editor link: listing machines
 * with their agent state, toggling the dashboard-side write/run permissions, live updates from
 * `machine_updated` , and building editor links from a machine's template.
 *
 * ## Architectural boundary
 * - Protects an observable client contract using Vitest and, for UI, Testing Library semantics.
 * - The test should fail for a meaningful production regression, not for harmless implementation
 *   rearrangement.
 * - Mocks isolate unavailable boundaries; they should not replace the behavior that the test claims
 *   to prove.
 *
 * ## Local dependency edges
 * - `../../lib/eventBus` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../../lib/machines` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../../lib/types` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../MachinesSettings` — repository-local contract consumed by this module; review its exports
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
 * - `update` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## Named test contracts
 * - `applies live machine updates` — executable behavior named by this suite; preserve the
 *   observable contract or update the test with rationale.
 * - `fills {path} for editor and query-string templates` — executable behavior named by this suite;
 *   preserve the observable contract or update the test with rationale.
 * - `lists machines with their agent state and permissions` — executable behavior named by this
 *   suite; preserve the observable contract or update the test with rationale.
 * - `machineEditorUrl` — executable behavior named by this suite; preserve the observable contract
 *   or update the test with rationale.
 * - `MachinesSettings` — executable behavior named by this suite; preserve the observable contract
 *   or update the test with rationale.
 * - `shows the empty state` — executable behavior named by this suite; preserve the observable
 *   contract or update the test with rationale.
 * - `shows which extension version a machine runs` — executable behavior named by this suite;
 *   preserve the observable contract or update the test with rationale.
 * - `toggles the dashboard-side run permission` — executable behavior named by this suite; preserve
 *   the observable contract or update the test with rationale.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/__tests__/MachinesSettings.test.tsx`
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
const update = vi.fn();
vi.mock("../../lib/api", () => ({
  api: {
    machines: {
      list: (...a: unknown[]) => list(...a),
      update: (...a: unknown[]) => update(...a),
      remove: vi.fn(),
      sync: vi.fn(),
    },
  },
}));

import { MachinesSettings } from "../MachinesSettings";
import { eventBus } from "../../lib/eventBus";
import { machineEditorUrl } from "../../lib/machines";

function machine(over: Partial<Machine> = {}): Machine {
  return {
    id: "machine-1234-abcd",
    hostname: "build-box",
    label: null,
    platform: "linux",
    claude_home: "/home/u/.claude",
    projects_dir: "/home/u/.claude/projects",
    agent_version: "2.5.1",
    capabilities: { write: false, run: true, census: true },
    allow_write: false,
    allow_run: false,
    revoked: false,
    editor_url_template: null,
    last_hook_at: null,
    last_seen_at: null,
    created_at: "2026-12-19T10:00:00.000Z",
    online: true,
    connected_at: "2026-12-19T10:00:00.000Z",
    census_at: null,
    live_processes: 2,
    ...over,
  };
}

describe("MachinesSettings", () => {
  beforeEach(() => {
    list.mockReset();
    update.mockReset();
  });

  it("lists machines with their agent state and permissions", async () => {
    list.mockResolvedValue({ machines: [machine()] });
    render(<MachinesSettings />);
    expect(await screen.findByText("build-box")).toBeInTheDocument();
    expect(screen.getByText("Agent online")).toBeInTheDocument();
    expect(screen.getByText("2 live claude processes")).toBeInTheDocument();
    expect(screen.getByText(/The agent itself does not allow writes/)).toBeInTheDocument();
    expect(screen.getByText("The agent allows runs on this machine.")).toBeInTheDocument();
  });

  it("shows which extension version a machine runs", async () => {
    const caps = { write: false, run: true, census: true };
    list.mockResolvedValue({
      machines: [
        machine({ id: "a", agent_version: "1.9.0", capabilities: { ...caps, client: "vscode" } }),
        machine({ id: "b", agent_version: "2.5.1", capabilities: { ...caps, client: "cli" } }),
        machine({ id: "c", agent_version: "2.5.1", capabilities: caps }),
      ],
    });
    render(<MachinesSettings />);
    expect(await screen.findByText("Extension 1.9.0")).toBeTruthy();
    expect(screen.getByText("agent 2.5.1")).toBeTruthy();
    expect(screen.getByText("Extension older than 1.9.0")).toBeTruthy();
  });

  it("toggles the dashboard-side run permission", async () => {
    list.mockResolvedValue({ machines: [machine()] });
    update.mockResolvedValue({ machine: machine({ allow_run: true }) });
    render(<MachinesSettings />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Allow Run page launches" }));
    expect(update).toHaveBeenCalledWith("machine-1234-abcd", { allow_run: true });
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Allow Run page launches" })).toHaveAttribute(
        "aria-checked",
        "true"
      )
    );
  });

  it("applies live machine updates", async () => {
    list.mockResolvedValue({ machines: [machine()] });
    render(<MachinesSettings />);
    await screen.findByText("build-box");
    act(() => {
      eventBus.publish({
        type: "machine_updated",
        data: machine({ online: false, label: "Renamed box" }),
        timestamp: new Date().toISOString(),
      });
    });
    expect(await screen.findByText("Renamed box")).toBeInTheDocument();
    expect(screen.getByText("Agent offline")).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    list.mockResolvedValue({ machines: [] });
    render(<MachinesSettings />);
    expect(await screen.findByText("No machine has connected yet.")).toBeInTheDocument();
  });
});

describe("machineEditorUrl", () => {
  it("fills {path} for editor and query-string templates", () => {
    expect(
      machineEditorUrl(
        { editor_url_template: "vscode://vscode-remote/ssh-remote+box{path}" },
        "/work/my app"
      )
    ).toBe("vscode://vscode-remote/ssh-remote+box/work/my%20app");
    expect(
      machineEditorUrl({ editor_url_template: "https://code.example/?folder={path}" }, "/w/a b")
    ).toBe("https://code.example/?folder=%2Fw%2Fa%20b");
    expect(machineEditorUrl({ editor_url_template: null }, "/w")).toBeNull();
    expect(machineEditorUrl({ editor_url_template: "https://x/{path}" }, null)).toBeNull();
  });
});
