/**
 * @file Tests for the conversation's message field: hidden unless the machine
 * allows it, sends with Enter, waits while the session works, and never claims
 * delivery that was not confirmed.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/conversation/__tests__/SessionMessageBox.test.tsx
 * **Area:** client test
 * **Responsibility:**
 * Tests for the conversation's message field: hidden unless the machine allows it, sends with
 * Enter, waits while the session works, and never claims delivery that was not confirmed.
 *
 * ## Architectural boundary
 * - Protects an observable client contract using Vitest and, for UI, Testing Library semantics.
 * - The test should fail for a meaningful production regression, not for harmless implementation
 *   rearrangement.
 * - Mocks isolate unavailable boundaries; they should not replace the behavior that the test claims
 *   to prove.
 *
 * ## Local dependency edges
 * - `../SessionMessageBox` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 *
 * ## Package dependency edges
 * - `@testing-library/react` — external package boundary; keep usage within the installed version
 *   and the repository's existing adapter patterns.
 * - `vitest` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Top-level implementation landmarks
 * - `busy` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `inputState` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `ready` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `sendInput` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `show` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 *
 * ## React and framework hooks
 * - `useFakeTimers` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 * - `useRealTimers` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 *
 * ## Named test contracts
 * - `does not offer sending while a dialog is open in the terminal` — executable behavior named by
 *   this suite; preserve the observable contract or update the test with rationale.
 * - `holds a message while the session works and sends it once free` — executable behavior named by
 *   this suite; preserve the observable contract or update the test with rationale.
 * - `keeps the text when delivery is not confirmed` — executable behavior named by this suite;
 *   preserve the observable contract or update the test with rationale.
 * - `sends with Enter, keeps Shift+Enter for new lines, and confirms delivery` — executable
 *   behavior named by this suite; preserve the observable contract or update the test with
 *   rationale.
 * - `SessionMessageBox` — executable behavior named by this suite; preserve the observable contract
 *   or update the test with rationale.
 * - `stays hidden for sessions the machine does not open, and never asks for host ones` —
 *   executable behavior named by this suite; preserve the observable contract or update the test
 *   with rationale.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/conversation/__tests__/SessionMessageBox.test.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const inputState = vi.fn();
const sendInput = vi.fn();
vi.mock("../../../lib/api", () => ({
  api: {
    machines: { list: () => Promise.resolve({ machines: [{ id: "m1", hostname: "minipc" }] }) },
    sessions: {
      inputState: (...a: unknown[]) => inputState(...a),
      sendInput: (...a: unknown[]) => sendInput(...a),
    },
  },
}));

import { SessionMessageBox } from "../SessionMessageBox";

const ready = { allowed: true, ready: true, reason: null };
const busy = { allowed: true, ready: false, reason: "EBUSY" };
const show = () =>
  render(<SessionMessageBox sessionId="s1" sessionName="manager" machineId="m1" />);

beforeEach(() => {
  inputState.mockReset();
  sendInput.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("SessionMessageBox", () => {
  it("stays hidden for sessions the machine does not open, and never asks for host ones", async () => {
    inputState.mockResolvedValue({ allowed: false, ready: false, reason: "EINPUTDISABLED" });
    show();
    await waitFor(() => expect(inputState).toHaveBeenCalled());
    expect(screen.queryByTestId("session-message-box")).toBeNull();
    inputState.mockClear();
    render(<SessionMessageBox sessionId="s2" />);
    expect(inputState).not.toHaveBeenCalled();
  });

  it("sends with Enter, keeps Shift+Enter for new lines, and confirms delivery", async () => {
    inputState.mockResolvedValue(ready);
    sendInput.mockResolvedValue({ delivered: true, exact: true });
    show();
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "hello" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(sendInput).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(sendInput).toHaveBeenCalledWith("s1", "hello");
    await screen.findByText("Delivered.");
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("keeps the text when delivery is not confirmed", async () => {
    inputState.mockResolvedValue(ready);
    sendInput.mockResolvedValue({ delivered: false, exact: false });
    show();
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText(/Not confirmed/);
    expect((box as HTMLTextAreaElement).value).toBe("hello");
  });

  it("holds a message while the session works and sends it once free", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    inputState.mockResolvedValue(busy);
    sendInput.mockResolvedValue({ delivered: true, exact: true });
    show();
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "later" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText(/sent as soon as it finishes/);
    expect(sendInput).not.toHaveBeenCalled();
    inputState.mockResolvedValue(ready);
    await act(() => vi.advanceTimersByTimeAsync(4100));
    await waitFor(() => expect(sendInput).toHaveBeenCalledTimes(1));
  });

  it("does not offer sending while a dialog is open in the terminal", async () => {
    inputState.mockResolvedValue({ allowed: true, ready: false, reason: "EWAITING" });
    show();
    const box = await screen.findByRole("textbox");
    fireEvent.change(box, { target: { value: "x" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(sendInput).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(/waiting for an answer/);
  });
});
