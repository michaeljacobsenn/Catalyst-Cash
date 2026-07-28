import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import {
  consumeTrialClaimCelebration,
  TRIAL_CLAIM_CELEBRATION_EVENT,
  TRIAL_LENGTH_DAYS,
} from "../subscription/trial.js";

const VISIBLE_MS = 1800;
const EXIT_MS = 200;

type ConfirmationPhase = "hidden" | "visible" | "exiting";

/** One-time trial confirmation shown over the first dashboard mount after claim.
 * The pending marker remains consume-on-read, so the moment cannot reappear. */
export default function TrialClaimedPopup() {
  const [phase, setPhase] = useState<ConfirmationPhase>("hidden");
  const timers = useRef<number[]>([]);
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    let cancelled = false;
    let consuming = false;
    let consumeQueued = false;
    let shown = false;

    const reveal = () => {
      if (cancelled || shown) return;
      shown = true;
      setPhase("visible");
      void haptic.success();
      timers.current.push(window.setTimeout(() => setPhase("exiting"), VISIBLE_MS));
      timers.current.push(window.setTimeout(() => setPhase("hidden"), VISIBLE_MS + EXIT_MS));
    };

    function checkForPendingClaim() {
      if (consuming) {
        consumeQueued = true;
        return;
      }
      consuming = true;
      void consumeTrialClaimCelebration()
        .then((record) => {
          if (record) reveal();
        })
        .catch(() => null)
        .finally(() => {
          consuming = false;
          if (!cancelled && consumeQueued) {
            consumeQueued = false;
            checkForPendingClaim();
          }
        });
    }

    const handleClaimPending = () => checkForPendingClaim();
    window.addEventListener(TRIAL_CLAIM_CELEBRATION_EVENT, handleClaimPending);
    checkForPendingClaim();

    return () => {
      cancelled = true;
      window.removeEventListener(TRIAL_CLAIM_CELEBRATION_EVENT, handleClaimPending);
      for (const timer of timers.current) window.clearTimeout(timer);
      timers.current = [];
    };
  }, []);

  if (phase === "hidden") return null;

  const dismiss = () => {
    if (phase === "exiting") return;
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current = [];
    setPhase("exiting");
    timers.current.push(window.setTimeout(() => setPhase("hidden"), EXIT_MS));
  };

  return createPortal(
    <>
      <style>{`
        @keyframes trialConfirmationIn {
          0% { opacity: 0; transform: scale(0.92); }
          68% { opacity: 1; transform: scale(1.025); }
          100% { opacity: 1; transform: scale(1); }
        }
        @keyframes trialConfirmationOut {
          from { opacity: 1; transform: scale(1); }
          to { opacity: 0; transform: scale(0.965); }
        }
        @keyframes trialConfirmationScrimIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes trialConfirmationCheckDraw {
          from { stroke-dashoffset: 1; }
          to { stroke-dashoffset: 0; }
        }
      `}</style>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-trial-claim-confirmation="true"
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
              : "trialConfirmationScrimIn 180ms ease-out both",
          transition: `opacity ${EXIT_MS}ms ease`,
        }}
      >
        <div
          style={{
            display: "grid",
            justifyItems: "center",
            width: "min(100%, 320px)",
            padding: "30px 24px 32px",
            color: T.text.primary,
            textAlign: "center",
            opacity: phase === "exiting" ? 0 : 1,
            transform: prefersReducedMotion ? "none" : undefined,
            animation: prefersReducedMotion
              ? "none"
              : phase === "exiting"
                ? `trialConfirmationOut ${EXIT_MS}ms ${T.motion.easeOut} both`
                : "trialConfirmationIn 520ms cubic-bezier(0.16, 1.18, 0.3, 1) both",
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
            <svg width="62" height="62" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="27" stroke={T.status.green} strokeOpacity="0.22" strokeWidth="2" />
              <path
                data-trial-checkmark="true"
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
                    : "trialConfirmationCheckDraw 520ms cubic-bezier(0.2, 0.9, 0.25, 1.22) 120ms forwards",
                }}
              />
            </svg>
          </div>

          <div style={{ marginTop: 24, fontSize: 25, fontWeight: 900, letterSpacing: "-0.025em", lineHeight: 1.08 }}>
            Trial Activated
          </div>
          <div style={{ marginTop: 9, color: T.text.secondary, fontSize: 13.5, fontWeight: 650, lineHeight: 1.5 }}>
            {TRIAL_LENGTH_DAYS} days of full Pro. Nothing renews.
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
