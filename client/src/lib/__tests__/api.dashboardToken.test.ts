/**
 * @file api.dashboardToken.test.ts
 * @description Unit tests for the dashboard token helpers in api.ts: saving and
 * forgetting the token, capturing a `#token=` URL fragment (VS Code extension
 * hand-off) and stripping it from the address bar, and signalling the
 * auth-required event when the server answers `401 EUNAUTHORIZED`.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/lib/__tests__/api.dashboardToken.test.ts
 * **Area:** client test
 * **Responsibility:**
 * Unit tests for the dashboard token helpers in api.ts: saving and forgetting the token, capturing
 * a `#token=` URL fragment (VS Code extension hand-off) and stripping it from the address bar, and
 * signalling the auth-required event when the server answers `401 EUNAUTHORIZED` .
 *
 * ## Architectural boundary
 * - Protects an observable client contract using Vitest and, for UI, Testing Library semantics.
 * - The test should fail for a meaningful production regression, not for harmless implementation
 *   rearrangement.
 * - Mocks isolate unavailable boundaries; they should not replace the behavior that the test claims
 *   to prove.
 *
 * ## Local dependency edges
 * - `../api` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Package dependency edges
 * - `vitest` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Named test contracts
 * - `captures #token= from the URL and removes it from the address bar` — executable behavior named
 *   by this suite; preserve the observable contract or update the test with rationale.
 * - `dashboard token helpers` — executable behavior named by this suite; preserve the observable
 *   contract or update the test with rationale.
 * - `ignores fragments without a token` — executable behavior named by this suite; preserve the
 *   observable contract or update the test with rationale.
 * - `saves a trimmed token and forgets it on empty input` — executable behavior named by this
 *   suite; preserve the observable contract or update the test with rationale.
 * - `signals auth-required once on 401 EUNAUTHORIZED` — executable behavior named by this suite;
 *   preserve the observable contract or update the test with rationale.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/lib/__tests__/api.dashboardToken.test.ts`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DASHBOARD_AUTH_REQUIRED_EVENT,
  DASHBOARD_TOKEN_STORAGE_KEY,
  api,
  captureDashboardTokenFromUrl,
  dashboardAuthRequired,
  dashboardToken,
  setDashboardToken,
} from "../api";

describe("dashboard token helpers", () => {
  beforeEach(() => {
    localStorage.removeItem(DASHBOARD_TOKEN_STORAGE_KEY);
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves a trimmed token and forgets it on empty input", () => {
    expect(setDashboardToken("  secret-value \n")).toBe(true);
    expect(dashboardToken()).toBe("secret-value");
    setDashboardToken("");
    expect(dashboardToken()).toBeNull();
  });

  it("captures #token= from the URL and removes it from the address bar", () => {
    window.history.replaceState(null, "", "/sessions?x=1#token=abc123&tab=2");
    expect(captureDashboardTokenFromUrl()).toBe(true);
    expect(dashboardToken()).toBe("abc123");
    expect(window.location.pathname).toBe("/sessions");
    expect(window.location.search).toBe("?x=1");
    expect(window.location.hash).toBe("#tab=2");
  });

  it("ignores fragments without a token", () => {
    window.history.replaceState(null, "", "/#main-content");
    expect(captureDashboardTokenFromUrl()).toBe(false);
    expect(dashboardToken()).toBeNull();
    expect(window.location.hash).toBe("#main-content");
  });

  it("signals auth-required once on 401 EUNAUTHORIZED", async () => {
    const listener = vi.fn();
    window.addEventListener(DASHBOARD_AUTH_REQUIRED_EVENT, listener);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          error: { code: "EUNAUTHORIZED", message: "missing or invalid dashboard token" },
        }),
      })
    );
    await expect(api.stats.get()).rejects.toThrow("missing or invalid dashboard token");
    await expect(api.stats.get()).rejects.toThrow();
    expect(dashboardAuthRequired()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener(DASHBOARD_AUTH_REQUIRED_EVENT, listener);
  });
});
