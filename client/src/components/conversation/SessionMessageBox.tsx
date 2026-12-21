/**
 * @file SessionMessageBox.tsx
 * @description Message field under a conversation: sends text to the *running*
 * Claude Code session on its machine, whose VS Code extension types it into
 * the session's terminal. Shown only when that machine allows messages for the
 * session (extension setting `remoteInput.sessions`). While the session works,
 * a message waits here and is sent once it becomes free; it is never sent
 * while a dialog is open in the terminal.
 * @author Son Nguyen <hoangson091104@gmail.com>
 */
/*
 * GENERATED_MAINTAINER_REFERENCE:BEGIN
 *
 * AUTO-GENERATED MAINTAINER REFERENCE — DO NOT EDIT THIS BLOCK BY HAND.
 * It is derived from the current TypeScript AST and repository-area contracts.
 * Regenerate after structural edits so imports, exports, landmarks, and checks stay current.
 *
 * **Module:** client/src/components/conversation/SessionMessageBox.tsx
 * **Area:** client conversation component
 * **Responsibility:**
 * Message field under a conversation: sends text to the *running* Claude Code session on its
 * machine, whose VS Code extension types it into the session's terminal. Shown only when that
 * machine allows messages for the session (extension setting `remoteInput.sessions` ). While the
 * session works, a message waits here and is sent once it becomes free; it is never sent while a
 * dialog is open in the terminal.
 *
 * ## Architectural boundary
 * - Renders durable transcript messages and tool activity without changing the provider-neutral
 *   conversation model.
 * - Parsing and normalization belong in shared transcript helpers; this layer owns readable
 *   presentation and interaction.
 * - Large histories must remain incremental so a single expanded conversation does not block the
 *   dashboard.
 *
 * ## Local dependency edges
 * - `../../lib/api` — repository-local contract consumed by this module; review its exports before
 *   changing assumptions here.
 * - `../../lib/machineNames` — repository-local contract consumed by this module; review its
 *   exports before changing assumptions here.
 * - `../../lib/machines` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
 * - `../../lib/types` — repository-local contract consumed by this module; review its exports
 *   before changing assumptions here.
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
 * - `SessionMessageBox` (function) — exported contract; search downstream imports and tests before
 *   changing its name, shape, or timing.
 * - `SessionMessageBoxProps` (interface) — exported contract; search downstream imports and tests
 *   before changing its name, shape, or timing.
 *
 * ## Top-level implementation landmarks
 * - `HIDDEN_POLL_MS` (variable) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `KNOWN_REASONS` (variable) — top-level declaration that helps orient code review and focused
 *   test selection.
 * - `Notice` (type) — top-level declaration that helps orient code review and focused test
 *   selection.
 * - `SessionMessageBox` (function) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `SessionMessageBoxProps` (interface) — top-level declaration that helps orient code review and
 *   focused test selection.
 * - `STATE_POLL_MS` (variable) — top-level declaration that helps orient code review and focused
 *   test selection.
 *
 * ## React and framework hooks
 * - `useCallback` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 * - `useEffect` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useMachines` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 * - `useRef` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useState` — lifecycle/state dependency detected in this module; preserve dependency freshness
 *   and cleanup semantics.
 * - `useTranslation` — lifecycle/state dependency detected in this module; preserve dependency
 *   freshness and cleanup semantics.
 *
 * ## Translation namespaces
 * - `sessions` — visible copy resolves through this namespace; key and interpolation parity applies
 *   to every supported locale.
 *
 * ## Area invariants
 * - Preserve message identity and sender attribution across Claude, Codex, Cursor, imported, and
 *   snapshot-backed sessions.
 * - Treat tool input, tool output, markdown, code, images, and malformed payloads as distinct
 *   rendering cases.
 * - Never execute transcript content; sanitize links and render code as inert text with controlled
 *   highlighting.
 * - Keep pagination append/prepend behavior stable and preserve scroll position when older messages
 *   arrive.
 * - Do not truncate content without an explicit affordance that lets the operator inspect the full
 *   value.
 * - Use virtualization or bounded rendering patterns where the existing component establishes them.
 * - Keep copy/select behavior predictable for terminal-style segments and syntax-highlighted
 *   blocks.
 * - Represent missing snapshot data honestly instead of implying the underlying provider still
 *   retains a transcript.
 * - Maintain accessible labels for sender, timestamp, tool state, expansion controls, and
 *   attachments.
 * - Test malformed and provider-specific rows because transcript fixtures evolve independently of
 *   UI releases.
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
 *   `node scripts/maintain-typescript-docs.ts --check client/src/components/conversation/SessionMessageBox.tsx`
 *   .
 * - Prove existing-file edits are comments/trivia only with
 *   `node scripts/verify-typescript-comment-only.ts origin/master` .
 * - Review the regenerated diff: generated structure is evidence, not a substitute for
 *   understanding runtime behavior.
 *
 * GENERATED_MAINTAINER_REFERENCE:END
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, SendHorizontal } from "lucide-react";
import { api } from "../../lib/api";
import { useMachines } from "../../lib/machines";
import { machineNameById } from "../../lib/machineNames";
import type { SessionInputState } from "../../lib/types";

/** How often the session's state is asked while the field is shown. */
const STATE_POLL_MS = 4000;
/** Slower check for sessions that do not accept messages. */
const HIDDEN_POLL_MS = 30_000;
const KNOWN_REASONS = ["EBUSY", "EWAITING", "ENOTERMINAL", "ENOTRUNNING", "ENOAGENT", "EAMBIGUOUS"];

/** Props for {@link SessionMessageBox}. */
export interface SessionMessageBoxProps {
  sessionId: string;
  /** Session title shown in the placeholder. */
  sessionName?: string | null;
  /** Machine the session runs on; without one the field never shows. */
  machineId?: string | null;
}

type Notice = { tone: "ok" | "warn" | "error"; text: string };

/** Message field; see the file overview. */
export function SessionMessageBox({ sessionId, sessionName, machineId }: SessionMessageBoxProps) {
  const { t } = useTranslation("sessions");
  const machines = useMachines();
  const [state, setState] = useState<SessionInputState | null>(null);
  /** Stays shown once allowed, so a brief disconnect does not drop a draft. */
  const [shown, setShown] = useState(false);
  const [text, setText] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const sendingRef = useRef(false);

  useEffect(() => {
    setState(null);
    setShown(false);
    setText("");
    setWaiting(false);
    setNotice(null);
    if (!machineId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let next: SessionInputState | null = null;
      if (document.visibilityState !== "hidden" && !sendingRef.current) {
        try {
          next = await api.sessions.inputState(sessionId);
        } catch {
          next = null;
        }
      }
      if (!alive) return;
      if (next) {
        setState(next);
        // The machine withdrew its permission: hide at once.
        if (next.allowed) setShown(true);
        else if (next.reason === "EINPUTDISABLED" || next.reason === "EUNSUPPORTED")
          setShown(false);
      }
      timer = setTimeout(poll, next && !next.allowed ? HIDDEN_POLL_MS : STATE_POLL_MS);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [sessionId, machineId]);

  const deliver = useCallback(
    async (message: string) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      setWaiting(false);
      setNotice(null);
      try {
        const result = await api.sessions.sendInput(sessionId, message);
        if (result.delivered) {
          setText("");
          setNotice(
            result.exact
              ? { tone: "ok", text: t("input.delivered") }
              : { tone: "warn", text: t("input.deliveredExtra") }
          );
        } else {
          setNotice({ tone: "error", text: t("input.unconfirmed") });
        }
      } catch (err) {
        // It started working in the meantime; nothing was typed yet.
        if ((err as { code?: string })?.code === "EBUSY") {
          setState({ allowed: true, ready: false, reason: "EBUSY" });
          setWaiting(true);
          return;
        }
        const reason = err instanceof Error ? err.message : String(err);
        setNotice({ tone: "error", text: t("input.failed", { message: reason }) });
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [sessionId, t]
  );

  // A message written while the session worked goes out once it is free.
  useEffect(() => {
    if (waiting && state?.ready && text.trim()) void deliver(text);
  }, [waiting, state, text, deliver]);

  if (!shown || !machineId) return null;

  const busy = state?.reason === "EBUSY";
  const canSend = !!text.trim() && !sending && !waiting && (state?.ready || busy);
  const submit = () => {
    if (!canSend) return;
    if (state?.ready) void deliver(text);
    else setWaiting(true);
  };
  const reason = state?.reason;
  const blocked =
    state && !state.ready && !busy
      ? t(`input.reason.${reason && KNOWN_REASONS.includes(reason) ? reason : "other"}`)
      : null;
  const name = sessionName || sessionId.slice(0, 8);
  const machine = machineNameById(machines, machineId);

  return (
    <form
      className="border-t border-border px-4 py-3"
      data-testid="session-message-box"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex items-end gap-2">
        <textarea
          className="input flex-1 min-h-[2.5rem] max-h-40 resize-y text-sm"
          rows={Math.min(6, text.split("\n").length)}
          maxLength={10_000}
          value={text}
          disabled={sending || waiting}
          placeholder={t("input.placeholder", { name })}
          aria-label={t("input.placeholder", { name })}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        {waiting ? (
          <button type="button" className="btn-ghost text-sm" onClick={() => setWaiting(false)}>
            {t("input.cancelWait")}
          </button>
        ) : (
          <button type="submit" className="btn-primary text-sm" disabled={!canSend}>
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <SendHorizontal className="w-4 h-4" aria-hidden="true" />
            )}
            {sending ? t("input.sending") : t("input.send")}
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[11px] text-gray-500" role="status">
        {waiting ? (
          <span className="text-amber-300">{t("input.waitBusy")}</span>
        ) : notice ? (
          <span
            className={
              notice.tone === "ok"
                ? "text-emerald-400"
                : notice.tone === "warn"
                  ? "text-amber-300"
                  : "text-red-400"
            }
          >
            {notice.text}
          </span>
        ) : (
          (blocked ?? (busy ? t("input.reason.EBUSY") : t("input.hint", { machine })))
        )}
      </p>
    </form>
  );
}
