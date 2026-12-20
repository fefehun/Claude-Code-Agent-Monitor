/**
 * @file MirrorStorageSettings.test.tsx
 * @description Unit tests for the machine-mirror storage editors: the
 * server-wide form shows every policy field and saves the edited values, the
 * byte formatter, and the per-machine block sending `null` for fields left on
 * the server-wide value.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/__tests__/MirrorStorageSettings.test.tsx
 * **Area:** client test
 * **Responsibility:**
 * Unit tests for the machine-mirror storage editors: the server-wide form shows every policy field
 * and saves the edited values, the byte formatter, and the per-machine block sending `null` for
 * fields left on the server-wide value.
 *
 * ## Architectural boundary
 * - Protects an observable client contract using Vitest and, for UI, Testing Library semantics.
 * - The test should fail for a meaningful production regression, not for harmless implementation
 *   rearrangement.
 * - Mocks isolate unavailable boundaries; they should not replace the behavior that the test claims
 *   to prove.
 *
 * ## Local dependency edges
 * - `../../lib/types` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../MirrorStorageSettings` — repository-local contract consumed by this module; review its
 *   exports before changing assumptions here.
 *
 * ## Package dependency edges
 * - `@testing-library/react` — external package boundary; keep usage within the installed version
 *   and the repository's existing adapter patterns.
 * - `vitest` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Top-level implementation landmarks
 * - `SETTINGS` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `update` (variable) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `updateStorage` (variable) — top-level declaration that helps orient code review and focused
 *   test selection.
 *
 * ## Named test contracts
 * - `formats byte counts` — executable behavior named by this suite; preserve the observable
 *   contract or update the test with rationale.
 * - `MirrorStoragePolicy` — executable behavior named by this suite; preserve the observable
 *   contract or update the test with rationale.
 * - `saves the edited server-wide policy` — executable behavior named by this suite; preserve the
 *   observable contract or update the test with rationale.
 * - `sends null for machine fields left on the server-wide value` — executable behavior named by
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/__tests__/MirrorStorageSettings.test.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MirrorStorageSettings } from "../../lib/types";

const updateStorage = vi.fn();
const update = vi.fn();
vi.mock("../../lib/api", () => ({
  api: {
    machines: {
      updateStorage: (...a: unknown[]) => updateStorage(...a),
      update: (...a: unknown[]) => update(...a),
      sweep: vi.fn(),
      purgeMirror: vi.fn(),
    },
  },
}));

import {
  MachineStorageBlock,
  MirrorStoragePolicy,
  formatStorageBytes,
} from "../MirrorStorageSettings";

const SETTINGS: MirrorStorageSettings = {
  archive_enabled: true,
  archive_after_hours: 24,
  archive_retention_days: 0,
  mirror_retention_days: 7,
  machine_quota_gb: 20,
  total_quota_gb: 100,
  quota_action: "evict",
  refetch_on_demand: true,
  max_file_mb: 512,
  sweep_minutes: 60,
  min_free_disk_gb: 20,
  db_backup_hours: 24,
  db_backup_retention_days: 30,
  checkpoint_minutes: 60,
  active_idle_hours: 6,
};

describe("MirrorStoragePolicy", () => {
  beforeEach(() => {
    updateStorage.mockReset().mockResolvedValue({ settings: SETTINGS });
    update.mockReset().mockResolvedValue({});
  });

  it("saves the edited server-wide policy", async () => {
    render(
      <MirrorStoragePolicy
        settings={SETTINGS}
        totalUsage={{ mirror_bytes: 1536, archive_bytes: 0 }}
        onSaved={() => {}}
      />
    );
    expect(screen.getByText("Mirror 1.5 KB · Archive 0 B")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Quota per machine (GB)"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateStorage).toHaveBeenCalled());
    expect(updateStorage.mock.calls[0]?.[0]).toMatchObject({
      machine_quota_gb: "5",
      archive_enabled: true,
      quota_action: "evict",
    });
  });

  it("sends null for machine fields left on the server-wide value", async () => {
    render(
      <MachineStorageBlock
        machineId="m-1"
        machineName="box"
        storage={{ overrides: { archive_after_hours: 2 }, effective: SETTINGS }}
        global={SETTINGS}
        machineFields={["archive_enabled", "archive_after_hours"]}
        onChanged={() => {}}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]).toEqual([
      "m-1",
      { storage: { archive_enabled: null, archive_after_hours: "2" } },
    ]);
  });

  it("shows Google Drive, disk, and backup status", () => {
    render(
      <MirrorStoragePolicy
        settings={SETTINGS}
        totalUsage={{ mirror_bytes: 0, archive_bytes: 0 }}
        status={{
          disk: { free_bytes: 10 * 1024 ** 3, total_bytes: 100 * 1024 ** 3 },
          min_free_disk_gb: 20,
          disk_pressure: true,
          pending_upload_bytes: 2048,
          last_db_backup_at: null,
          gdrive: { enabled: true, connected: true, mounted: true, last_error: null },
        }}
        onSaved={() => {}}
      />
    );
    expect(screen.getByText("Connected and mounted")).toBeInTheDocument();
    expect(screen.getByText(/Waiting for upload: 2.0 KB/)).toBeInTheDocument();
    expect(screen.getByText(/Below the 20 GB floor/)).toBeInTheDocument();
    expect(screen.getByText("No backup yet")).toBeInTheDocument();
  });

  it("formats byte counts", () => {
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(5 * 1024 * 1024 * 1024)).toBe("5.0 GB");
    expect(formatStorageBytes(20 * 1024 * 1024)).toBe("20 MB");
  });
});
