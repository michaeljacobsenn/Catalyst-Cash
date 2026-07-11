import { useEffect, useRef, useState } from "react";

import { T } from "../constants.js";
import { consumeTrialClaimCelebration, TRIAL_LENGTH_DAYS } from "../subscription/trial.js";

const VISIBLE_MS = 4600;
const EXIT_MS = 240;

/** One-time "trial claimed" toast shown the first time the dashboard mounts
 * after the onboarding claim. The pending marker is consumed on read, so the
 * popup can never reappear on later visits or remounts. */
export default function TrialClaimedPopup() {
  const [phase, setPhase] = useState<"hidden" | "in" | "out">("hidden");
  const timers = useRef<number[]>([]);
  const prefersReducedMotion =
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    let cancelled = false;
    void consumeTrialClaimCelebration()
      .then((record) => {
        if (cancelled || !record) return;
        setPhase("in");
        timers.current.push(window.setTimeout(() => setPhase("out"), VISIBLE_MS));
        timers.current.push(window.setTimeout(() => setPhase("hidden"), VISIBLE_MS + EXIT_MS));
      })
      .catch(() => null);
    return () => {
      cancelled = true;
      for (const timer of timers.current) window.clearTimeout(timer);
    };
  }, []);

  if (phase === "hidden") return null;

  const dismiss = () => {
    setPhase("out");
    timers.current.push(window.setTimeout(() => setPhase("hidden"), EXIT_MS));
  };

  return (
    <>
      <style>{`
        @keyframes trialClaimedPop {
          0% { opacity: 0; transform: translate(-50%, 14px) scale(0.94); }
          70% { opacity: 1; transform: translate(-50%, -3px) scale(1.015); }
          100% { opacity: 1; transform: translate(-50%, 0) scale(1); }
        }
        @keyframes trialClaimedOut {
          from { opacity: 1; transform: translate(-50%, 0) scale(1); }
          to { opacity: 0; transform: translate(-50%, 8px) scale(0.97); }
        }
      `}</style>
      <div
        role="status"
        onClick={dismiss}
        style={{
          position: "fixed",
          left: "50%",
          bottom: 104,
          transform: "translate(-50%, 0)",
          zIndex: 100050,
          display: "flex",
          alignItems: "flex-start",
          gap: 10,
          width: "min(calc(100vw - 32px), 360px)",
          padding: "13px 16px 14px",
          border: `1px solid ${T.accent.emeraldSoft}`,
          borderRadius: 16,
          background: T.bg.card,
          boxShadow: `0 18px 44px rgba(0,0,0,0.45), 0 0 28px ${T.accent.emeraldDim}`,
          cursor: "pointer",
          animation: prefersReducedMotion
            ? "none"
            : phase === "out"
              ? `trialClaimedOut ${EXIT_MS}ms ease forwards`
              : "trialClaimedPop 0.42s cubic-bezier(0.34, 1.56, 0.64, 1)",
          opacity: prefersReducedMotion && phase === "out" ? 0 : 1,
          transition: prefersReducedMotion ? `opacity ${EXIT_MS}ms ease` : "none",
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: "50%", marginTop: 5, flexShrink: 0, background: T.status.green }} aria-hidden="true" />
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", color: T.text.primary, fontSize: 13, fontWeight: 800, letterSpacing: "-0.01em" }}>
            Pro trial active · {TRIAL_LENGTH_DAYS} days
          </span>
          <span style={{ display: "block", marginTop: 3, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.45 }}>
            Full Pro caps are on for your first week. Nothing renews and nothing needs cancelling.
          </span>
        </span>
      </div>
    </>
  );
}
