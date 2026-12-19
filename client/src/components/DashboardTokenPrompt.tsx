/**
 * @file DashboardTokenPrompt.tsx
 * @description Modal that asks for the dashboard token when the server rejects
 * API requests with `401 EUNAUTHORIZED` (the operator set `DASHBOARD_TOKEN`,
 * e.g. for LAN or HTTPS reverse-proxy access). The token is saved only in this
 * browser's localStorage and the page reloads so REST calls and the WebSocket
 * reconnect with it. Renders nothing in the default zero-config loopback setup.
 *
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/DashboardTokenPrompt.tsx
 * **Area:** client component
 * **Responsibility:**
 * Modal that asks for the dashboard token when the server rejects API requests with
 * `401 EUNAUTHORIZED` (the operator set `DASHBOARD_TOKEN` , e.g. for LAN or HTTPS reverse-proxy
 * access). The token is saved only in this browser's localStorage and the page reloads so REST
 * calls and the WebSocket reconnect with it. Renders nothing in the default zero-config loopback
 * setup.
 *
 * ## Architectural boundary
 * - This component should express one reusable UI responsibility through typed props and observable
 *   callbacks.
 * - Network orchestration belongs in pages, hooks, or the typed API client unless this component
 *   explicitly owns the workflow.
 * - Visual state must remain a projection of props and local interaction state rather than a second
 *   server truth.
 *
 * ## Local dependency edges
 * - `../lib/api` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 *
 * ## Package dependency edges
 * - `lucide-react` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `react` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 * - `react-i18next` — external package boundary; keep usage within the installed version and the
 *   repository's existing adapter patterns.
 *
 * ## Public surface
 * - `DashboardTokenPrompt` (function) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 * - `DashboardTokenPromptProps` (interface) — exported contract; search downstream imports and
 *   tests before changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `DashboardTokenPrompt` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `DashboardTokenPromptProps` (interface) — top-level declaration that helps orient code review
 *   and focused test selection.
 *
 * ## React and framework hooks
 * - `useEffect` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useId` — lifecycle/state dependency detected in this module; preserve dependency freshness and
 *   cleanup semantics.
 * - `useRef` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useState` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useTranslation` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 *
 * ## Translation namespaces
 * - `common` — visible copy resolves through this namespace; key and interpolation parity applies
 *   to every supported locale.
 *
 * ## Area invariants
 * - Keep prop meaning and callback timing stable; parent components often rely on both even when
 *   types still compile.
 * - Render valid semantic controls with accessible names, focus behavior, disabled states, and
 *   keyboard operation.
 * - Keep visible strings in the appropriate i18n namespace rather than embedding English-only
 *   literals.
 * - Use shared design tokens and existing primitives so light/dark styling and compact layouts
 *   remain coherent.
 * - Avoid mutating arrays or objects received through props; derived display data should be
 *   computed immutably.
 * - Make empty and unavailable values explicit instead of rendering misleading zeroes or
 *   placeholder punctuation.
 * - Keep event handlers narrow and prevent accidental bubbling only when the enclosing interaction
 *   requires it.
 * - Do not duplicate server validation or destructive gates as if client-side checks were
 *   authoritative.
 * - Preserve responsive behavior at narrow widths and avoid fixed dimensions that clip translated
 *   copy.
 * - Prefer stable keys derived from entity identity over array indexes for live, filtered, or
 *   reordered collections.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/DashboardTokenPrompt.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DASHBOARD_AUTH_REQUIRED_EVENT,
  dashboardAuthRequired,
  dashboardToken,
  setDashboardToken,
} from "../lib/api";

/** Props for {@link DashboardTokenPrompt}. */
export interface DashboardTokenPromptProps {
  /** Called after a token is saved; defaults to reloading the page. */
  onSaved?: () => void;
}

/**
 * Token prompt shown once the dashboard API reports a missing or invalid token.
 * @param props See {@link DashboardTokenPromptProps}.
 */
export function DashboardTokenPrompt({
  onSaved = () => window.location.reload(),
}: DashboardTokenPromptProps) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(dashboardAuthRequired);
  const [value, setValue] = useState("");
  const [hadToken] = useState(() => dashboardToken() !== null);
  const titleId = useId();
  const descriptionId = useId();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(DASHBOARD_AUTH_REQUIRED_EVENT, show);
    if (dashboardAuthRequired()) setOpen(true);
    return () => window.removeEventListener(DASHBOARD_AUTH_REQUIRED_EVENT, show);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  const trimmed = value.trim();

  /** Persist the entered token and hand control back (reload by default). */
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!trimmed) return;
    setDashboardToken(trimmed);
    onSaved();
  };

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
      role="presentation"
    >
      <form
        onSubmit={submit}
        className="relative w-full max-w-md rounded-xl border border-border bg-surface-1 shadow-xl shadow-black/40"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div className="flex items-start gap-3 p-5">
          <div className="w-9 h-9 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center flex-shrink-0">
            <KeyRound className="w-4.5 h-4.5 text-accent" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id={titleId} className="text-sm font-semibold text-gray-100">
              {t("dashboardToken.title")}
            </h3>
            <p id={descriptionId} className="text-xs text-gray-400 mt-1 leading-relaxed">
              {hadToken ? t("dashboardToken.rejected") : t("dashboardToken.description")}
            </p>
          </div>
        </div>
        <div className="px-5 pb-4">
          <label htmlFor={inputId} className="block text-xs text-gray-400 mb-1.5">
            {t("dashboardToken.label")}
          </label>
          <input
            ref={inputRef}
            id={inputId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t("dashboardToken.placeholder")}
            className="input w-full text-sm font-mono"
          />
          <p className="text-[11px] text-gray-500 mt-2 leading-relaxed">
            {t("dashboardToken.storageNote")}
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 pb-5">
          <button
            type="submit"
            disabled={!trimmed}
            className="btn-primary text-xs disabled:opacity-50"
          >
            {t("dashboardToken.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
