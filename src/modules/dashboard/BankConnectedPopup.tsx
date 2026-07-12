import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import {
  type BankConnectedConfirmationPayload,
  subscribeBankConnectedConfirmation,
} from "../plaid/bankConnectedConfirmation.js";

const EXIT_MS = 200;

type Phase = "hidden" | "visible" | "exiting";

/** Native-iOS-style confirmation shown after a successful bank link.
 * Mirrors the trial-claim confirmation aesthetic (drawn checkmark, scrim, haptic)
 * but stays interactive: it reports how many accounts came in and routes the user
 * to verify the pulled details. Fire it via showBankConnectedConfirmation(); one
 * host is mounted at the app root. */
export default function BankConnectedPopup() {
  const [phase, setPhase] = useState<Phase>("hidden");
  const [payload, setPayload] = useState<BankConnectedConfirmationPayload | null>(null);
  const exitTimer = useRef<number | null>(null);
  const primaryButtonRef = useRef<HTMLButtonElement | null>(null);
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    const unsubscribe = subscribeBankConnectedConfirmation((next) => {
      if (exitTimer.current != null) {
        window.clearTimeout(exitTimer.current);
        exitTimer.current = null;
      }
      setPayload(next);
      setPhase("visible");
      void haptic.success();
    });
    return () => {
      unsubscribe();
      if (exitTimer.current != null) window.clearTimeout(exitTimer.current);
    };
  }, []);

  useEffect(() => {
    if (phase !== "visible") return undefined;
    const id = window.setTimeout(() => primaryButtonRef.current?.focus(), 80);
    return () => window.clearTimeout(id);
  }, [phase]);

  if (phase === "hidden" || !payload) return null;

  const dismiss = () => {
    if (phase === "exiting") return;
    setPhase("exiting");
    exitTimer.current = window.setTimeout(() => {
      setPhase("hidden");
      setPayload(null);
    }, EXIT_MS);
  };

  const handleReview = () => {
    payload.onReview?.();
    dismiss();
  };

  const count = Math.max(0, Math.trunc(payload.importedCount || 0));
  const dupes = Math.max(0, Math.trunc(payload.ambiguousDuplicateCount || 0));
  const institution = (payload.institution || "").trim();
  const hasImports = count > 0;
  const canReview = hasImports && typeof payload.onReview === "function";
  const countLine = hasImports
    ? `${institution ? `${institution} · ` : ""}${count} account${count === 1 ? "" : "s"} linked`
    : `${institution || "Institution"} connected`;

  return createPortal(
    <>
      <style>{`
        @keyframes bankConfirmationIn { 0% { opacity: 0; transform: scale(0.92); } 68% { opacity: 1; transform: scale(1.025); } 100% { opacity: 1; transform: scale(1); } }
        @keyframes bankConfirmationOut { from { opacity: 1; transform: scale(1); } to { opacity: 0; transform: scale(0.965); } }
        @keyframes bankConfirmationScrimIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes bankConfirmationCheckDraw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
      `}</style>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bank connected"
        data-bank-connected-confirmation="true"
        data-phase={phase}
        data-motion={prefersReducedMotion ? "reduced" : "full"}
        onClick={dismiss}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 100200,
          display: "grid",
          placeItems: "center",
          padding: 24,
          background: "rgba(2, 6, 14, 0.8)",
          backdropFilter: "blur(10px)",
          WebkitBackdropFilter: "blur(10px)",
          cursor: "pointer",
          opacity: phase === "exiting" ? 0 : 1,
          animation:
            prefersReducedMotion || phase === "exiting"
              ? "none"
              : "bankConfirmationScrimIn 180ms ease-out both",
          transition: `opacity ${EXIT_MS}ms ease`,
        }}
      >
        <div
          onClick={(event) => event.stopPropagation()}
          style={{
            display: "grid",
            justifyItems: "center",
            width: "min(100%, 336px)",
            padding: "30px 24px 24px",
            background: T.bg.card,
            borderRadius: T.radius.xl,
            border: `1px solid ${T.border.default}`,
            boxShadow: T.shadow.card,
            color: T.text.primary,
            textAlign: "center",
            cursor: "default",
            opacity: phase === "exiting" ? 0 : 1,
            animation: prefersReducedMotion
              ? "none"
              : phase === "exiting"
                ? `bankConfirmationOut ${EXIT_MS}ms ease-in both`
                : "bankConfirmationIn 520ms cubic-bezier(0.16, 1.18, 0.3, 1) both",
            transition: prefersReducedMotion ? `opacity ${EXIT_MS}ms ease` : "none",
          }}
        >
          <div
            aria-hidden="true"
            style={{
              width: 104,
              height: 104,
              display: "grid",
              placeItems: "center",
              border: `1px solid ${T.status.green}66`,
              borderRadius: "50%",
              background: T.bg.card,
              boxShadow: `0 20px 58px rgba(0,0,0,0.45), 0 0 42px ${T.status.green}24`,
            }}
          >
            <svg width="78" height="78" viewBox="0 0 64 64" fill="none">
              <path
                data-bank-checkmark="true"
                d="M15 33 27 45 49 18"
                pathLength="1"
                stroke={T.status.green}
                strokeWidth="6"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                  strokeDasharray: 1,
                  strokeDashoffset: prefersReducedMotion ? 0 : 1,
                  animation: prefersReducedMotion
                    ? "none"
                    : "bankConfirmationCheckDraw 560ms cubic-bezier(0.2, 0.9, 0.25, 1.22) 120ms forwards",
                }}
              />
            </svg>
          </div>

          <div style={{ marginTop: 22, fontSize: 24, fontWeight: 900, letterSpacing: "-0.025em", lineHeight: 1.1 }}>
            Bank connected
          </div>
          <div style={{ marginTop: 8, color: T.text.secondary, fontSize: 14, fontWeight: 700, lineHeight: 1.45 }}>
            {countLine}
          </div>
          <div style={{ marginTop: 10, color: T.text.secondary, fontSize: 12.5, fontWeight: 600, lineHeight: 1.5 }}>
            {hasImports
              ? "Review the names, APRs, fees, and due dates we pulled before your next audit."
              : "No new accounts to add — everything here was already tracked."}
          </div>
          {dupes > 0 ? (
            <div style={{ marginTop: 10, color: T.status.amber, fontSize: 12, fontWeight: 700, lineHeight: 1.45 }}>
              {dupes} possible duplicate{dupes === 1 ? "" : "s"} kept separate for review.
            </div>
          ) : null}

          <div style={{ display: "grid", gap: 8, width: "100%", marginTop: 22 }}>
            {canReview ? (
              <button
                ref={primaryButtonRef}
                type="button"
                onClick={handleReview}
                style={{
                  width: "100%",
                  padding: "13px 18px",
                  borderRadius: T.radius.md,
                  border: "none",
                  cursor: "pointer",
                  background: `linear-gradient(180deg, ${T.accent.primaryDeepTop}, ${T.accent.primaryDeep})`,
                  color: "#fff",
                  fontSize: 15,
                  fontWeight: 800,
                  letterSpacing: "-0.01em",
                  boxShadow: `0 10px 24px ${T.accent.primaryDeep}40`,
                }}
              >
                Review Details
              </button>
            ) : null}
            <button
              ref={canReview ? undefined : primaryButtonRef}
              type="button"
              onClick={dismiss}
              style={{
                width: "100%",
                padding: "11px 18px",
                borderRadius: T.radius.md,
                border: "none",
                background: "transparent",
                color: T.text.secondary,
                fontSize: 14,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
