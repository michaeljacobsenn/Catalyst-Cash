import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { OnboardingProfile, UserIntentId } from "../../../types/index.js";
import { T } from "../../constants.js";
import { WizBtn } from "./primitives.js";

interface PageDoneProps {
  onFinish: () => void | Promise<void>;
  onDashboard?: () => void | Promise<void>;
  profile?: OnboardingProfile | null;
  preferredName?: string;
  selectedStepComplete?: boolean;
  selectedActionId?: UserIntentId | null;
  saving?: boolean;
  trialDeferred?: boolean;
}

export function PageDone({ onFinish, onDashboard, saving = false }: PageDoneProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusDialog = window.requestAnimationFrame(() => {
      const firstAction = dialogRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])");
      (firstAction || dialogRef.current)?.focus({ preventScroll: true });
    });

    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const actions = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
      if (actions.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = actions[0];
      const last = actions[actions.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", trapFocus);
    return () => {
      window.cancelAnimationFrame(focusDialog);
      document.removeEventListener("keydown", trapFocus);
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, []);

  const overlay = (
    <div
      data-setup-complete-overlay="true"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100200,
        display: "grid",
        placeItems: "center",
        padding: "max(20px, env(safe-area-inset-top, 0px)) 20px max(20px, env(safe-area-inset-bottom, 0px))",
        background: "rgba(2, 6, 14, 0.82)",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
        boxSizing: "border-box",
      }}
    >
      <style>{`
        @keyframes setupCompleteDialogIn {
          0% { opacity: 0; transform: translateY(12px) scale(0.94); }
          70% { opacity: 1; transform: translateY(0) scale(1.018); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes setupCompleteCheckDraw {
          from { stroke-dashoffset: 1; }
          to { stroke-dashoffset: 0; }
        }
      `}</style>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-complete-title"
        aria-describedby="setup-complete-description"
        data-setup-complete-dialog="true"
        tabIndex={-1}
        style={{
          width: "min(100%, 360px)",
          padding: "30px 24px 24px",
          border: `1px solid ${T.border.default}`,
          borderRadius: 22,
          background: T.bg.card,
          boxShadow: "0 28px 80px rgba(0,0,0,0.52)",
          color: T.text.primary,
          textAlign: "center",
          boxSizing: "border-box",
          outline: "none",
          animation: prefersReducedMotion ? "none" : "setupCompleteDialogIn 460ms cubic-bezier(0.16, 1.1, 0.3, 1) both",
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 88,
            height: 88,
            display: "grid",
            placeItems: "center",
            margin: "0 auto",
            border: `1px solid ${T.status.green}66`,
            borderRadius: "50%",
            background: `${T.status.green}0f`,
            boxShadow: `0 0 40px ${T.status.green}1f`,
          }}
        >
          <svg width="54" height="54" viewBox="0 0 64 64" fill="none">
            <circle cx="32" cy="32" r="27" stroke={T.status.green} strokeOpacity="0.22" strokeWidth="2" />
            <path
              data-setup-complete-checkmark="true"
              d="M18 33.5 28.5 44 47 20"
              pathLength="1"
              stroke={T.status.green}
              strokeWidth="5"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                strokeDasharray: 1,
                strokeDashoffset: prefersReducedMotion ? 0 : 1,
                animation: prefersReducedMotion
                  ? "none"
                  : "setupCompleteCheckDraw 520ms cubic-bezier(0.2, 0.9, 0.25, 1.22) 120ms forwards",
              }}
            />
          </svg>
        </div>

        <h1 id="setup-complete-title" style={{ margin: "22px 0 0", fontSize: 25, fontWeight: 900, letterSpacing: "-0.025em", lineHeight: 1.08 }}>
          Setup Complete
        </h1>
        <p id="setup-complete-description" style={{ margin: "10px auto 0", maxWidth: 285, color: T.text.secondary, fontSize: 13, fontWeight: 600, lineHeight: 1.5 }}>
          Your starting point is saved and editable. Nothing has been audited yet.
        </p>

        <div style={{ display: "grid", gap: 10, width: "100%", marginTop: 26 }}>
          <WizBtn
            onClick={() => void onFinish()}
            disabled={saving}
            style={{ width: "100%", minHeight: 50 }}
          >
            {saving ? "Saving Setup…" : "Run First Audit"}
          </WizBtn>
          {onDashboard ? (
            <WizBtn
              variant="secondary"
              onClick={() => void onDashboard()}
              disabled={saving}
              style={{ width: "100%", minHeight: 50 }}
            >
              Dashboard
            </WizBtn>
          ) : null}
        </div>
      </div>
    </div>
  );

  return typeof document === "undefined" ? overlay : createPortal(overlay, document.body);
}
