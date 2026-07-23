import { useEffect, useState, type RefObject } from "react";

import { prefersReducedMotion } from "../../components/motion.js";

const TARGET_FOCUS_DELAY_MS = 80;
const TARGET_HIGHLIGHT_MS = 2_200;

export interface WelcomeBonusTargetFocusRequest {
  bonusId: string;
  nonce: string | number;
  intent?: "confirm_payout";
}

export function useWelcomeBonusOpportunityTargetFocus({
  request,
  bonusesReady,
  targetExists,
  hasSectionContent,
  sectionRef,
  onExpand,
  onTargetFocused,
  onConsumed,
}: {
  request?: WelcomeBonusTargetFocusRequest | null;
  bonusesReady: boolean;
  targetExists: boolean;
  hasSectionContent: boolean;
  sectionRef: RefObject<HTMLElement | null>;
  onExpand: (expanded: boolean) => void;
  onTargetFocused?: (request: WelcomeBonusTargetFocusRequest) => void;
  onConsumed?: () => void;
}) {
  const [highlightedBonusId, setHighlightedBonusId] = useState<string | null>(null);

  useEffect(() => {
    if (!request || !bonusesReady) return undefined;
    if (!targetExists) {
      setHighlightedBonusId(null);
      if (hasSectionContent) onExpand(true);
      window.toast?.info?.("This bonus changed or is no longer active. Showing current welcome bonus tracking instead.");
      const fallbackTimer = window.setTimeout(() => {
        sectionRef.current?.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "center",
        });
        sectionRef.current?.focus({ preventScroll: true });
        onConsumed?.();
      }, TARGET_FOCUS_DELAY_MS);
      return () => window.clearTimeout(fallbackTimer);
    }

    onExpand(true);
    setHighlightedBonusId(request.bonusId);
    const focusTimer = window.setTimeout(() => {
      const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-welcome-bonus-id]"));
      const target = rows.find((row) => row.dataset.welcomeBonusId === request.bonusId);
      if (target) {
        target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
        target.focus({ preventScroll: true });
        onTargetFocused?.(request);
      } else {
        window.toast?.info?.("This bonus view updated before it could be focused. Showing current welcome bonus tracking instead.");
        sectionRef.current?.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "center",
        });
        sectionRef.current?.focus({ preventScroll: true });
      }
      onConsumed?.();
    }, TARGET_FOCUS_DELAY_MS);
    return () => window.clearTimeout(focusTimer);
  }, [
    bonusesReady,
    hasSectionContent,
    onConsumed,
    onExpand,
    onTargetFocused,
    request?.bonusId,
    request?.nonce,
    sectionRef,
    targetExists,
  ]);

  useEffect(() => {
    if (!highlightedBonusId) return undefined;
    const highlightedId = highlightedBonusId;
    const timer = window.setTimeout(() => {
      setHighlightedBonusId((currentId) => currentId === highlightedId ? null : currentId);
    }, TARGET_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedBonusId]);

  return highlightedBonusId;
}
