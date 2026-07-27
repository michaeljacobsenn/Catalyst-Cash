import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { BADGE_DEFINITIONS, TIER_COLORS } from "../badges.js";
import { subscribeAchievementCelebration, type AchievementCelebrationPayload } from "../achievementCelebration.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import UiGlyph from "../UiGlyph.js";

const VISIBLE_MS = 3200;
const EXIT_MS = 220;

type Phase = "hidden" | "visible" | "exiting";

export default function AchievementUnlockedPopup() {
  const [phase, setPhase] = useState<Phase>("hidden");
  const [payload, setPayload] = useState<AchievementCelebrationPayload | null>(null);
  const timers = useRef<number[]>([]);
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const clearTimers = () => {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current = [];
  };

  useEffect(() => {
    const unsubscribe = subscribeAchievementCelebration((nextPayload) => {
      clearTimers();
      setPayload(nextPayload);
      setPhase("visible");
      void haptic.success();
      timers.current.push(window.setTimeout(() => setPhase("exiting"), VISIBLE_MS));
      timers.current.push(window.setTimeout(() => {
        setPhase("hidden");
        setPayload(null);
      }, VISIBLE_MS + EXIT_MS));
    });
    return () => {
      unsubscribe();
      clearTimers();
    };
  }, []);

  if (phase === "hidden" || !payload) return null;

  const unlockedBadges = payload.badgeIds
    .map((badgeId) => BADGE_DEFINITIONS.find((badge: { id: string }) => badge.id === badgeId))
    .filter(Boolean);
  const primaryBadge = unlockedBadges[0];
  if (!primaryBadge) return null;
  const extraCount = Math.max(0, unlockedBadges.length - 1);
  const tierColors = TIER_COLORS[primaryBadge.tier] || TIER_COLORS.bronze;

  const dismiss = () => {
    if (phase === "exiting") return;
    clearTimers();
    setPhase("exiting");
    timers.current.push(window.setTimeout(() => {
      setPhase("hidden");
      setPayload(null);
    }, EXIT_MS));
  };

  return createPortal(
    <>
      <style>{`
        @keyframes achievementUnlockIn { 0% { opacity: 0; transform: scale(0.9) translateY(12px); } 68% { opacity: 1; transform: scale(1.025) translateY(0); } 100% { opacity: 1; transform: scale(1) translateY(0); } }
        @keyframes achievementUnlockOut { from { opacity: 1; transform: scale(1); } to { opacity: 0; transform: scale(0.965); } }
        @keyframes achievementUnlockScrimIn { from { opacity: 0; } to { opacity: 1; } }
      `}</style>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-achievement-unlocked="true"
        data-phase={phase}
        data-motion={prefersReducedMotion ? "reduced" : "full"}
        onClick={dismiss}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 100210,
          display: "grid",
          placeItems: "center",
          padding: 24,
          background: "rgba(2, 6, 14, 0.82)",
          backdropFilter: "blur(11px)",
          WebkitBackdropFilter: "blur(11px)",
          cursor: "pointer",
          opacity: phase === "exiting" ? 0 : 1,
          animation: prefersReducedMotion || phase === "exiting" ? "none" : "achievementUnlockScrimIn 180ms ease-out both",
          transition: `opacity ${EXIT_MS}ms ease`,
        }}
      >
        <div
          style={{
            display: "grid",
            justifyItems: "center",
            width: "min(100%, 332px)",
            padding: "30px 24px 28px",
            borderRadius: T.radius.xl,
            border: `1px solid ${tierColors.border}`,
            background: T.bg.card,
            boxShadow: `${T.shadow.card}, 0 0 52px ${tierColors.bg}`,
            color: T.text.primary,
            textAlign: "center",
            animation: prefersReducedMotion
              ? "none"
              : phase === "exiting"
                ? `achievementUnlockOut ${EXIT_MS}ms ${T.motion.easeOut} both`
                : "achievementUnlockIn 540ms cubic-bezier(0.16, 1.18, 0.3, 1) both",
          }}
        >
          <div
            aria-hidden="true"
            style={{
              width: 104,
              height: 104,
              display: "grid",
              placeItems: "center",
              borderRadius: "50%",
              border: `1px solid ${tierColors.border}`,
              background: tierColors.bg,
              boxShadow: `0 20px 58px rgba(0,0,0,0.42), 0 0 38px ${tierColors.bg}`,
            }}
          >
            <UiGlyph glyph={primaryBadge.emoji} size={52} color={tierColors.text} />
          </div>
          <div style={{ marginTop: 22, color: tierColors.text, fontSize: 11, fontWeight: 850, fontFamily: T.font.mono, letterSpacing: "0.04em" }}>
            Achievement Unlocked
          </div>
          <div style={{ marginTop: 8, fontSize: 25, fontWeight: 900, letterSpacing: "-0.025em", lineHeight: 1.08 }}>
            {primaryBadge.name}
          </div>
          <div style={{ marginTop: 9, color: T.text.secondary, fontSize: 13.5, fontWeight: 650, lineHeight: 1.5 }}>
            {primaryBadge.desc}
          </div>
          {extraCount > 0 ? (
            <div style={{ marginTop: 14, color: T.text.muted, fontSize: 11, fontWeight: 800 }}>
              +{extraCount} more achievement{extraCount === 1 ? "" : "s"} unlocked
            </div>
          ) : null}
          <div style={{ marginTop: 18, color: T.text.dim, fontSize: 10, fontWeight: 700 }}>Tap anywhere to continue</div>
        </div>
      </div>
    </>,
    document.body
  );
}
