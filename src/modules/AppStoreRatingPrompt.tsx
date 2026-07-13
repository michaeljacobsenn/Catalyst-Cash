import { useCallback, useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { ExternalLink, Star, X } from "./icons.js";
import { haptic } from "./haptics.js";
import {
  markReviewPromptDismissed,
  markUserHasRated,
  openAppStoreReview,
  RATE_PROMPT_EVENT,
} from "./ratePrompt.js";
import { T } from "./constants.js";

interface RatePromptEventDetail {
  trigger?: string;
  usage?: {
    launchCount?: number;
    activeDays?: number;
    realAuditCount?: number;
    valueMomentCount?: number;
    surfaceCount?: number;
  };
}

export default function AppStoreRatingPrompt() {
  const [detail, setDetail] = useState<RatePromptEventDetail | null>(null);
  const open = Boolean(detail);

  useEffect(() => {
    if (window.__CATALYST_RATE_PROMPT_PENDING__) {
      setDetail(window.__CATALYST_RATE_PROMPT_PENDING__);
      delete window.__CATALYST_RATE_PROMPT_PENDING__;
    }
    const onPrompt = (event: Event) => {
      const customEvent = event as CustomEvent<RatePromptEventDetail>;
      setDetail(customEvent.detail || {});
      delete window.__CATALYST_RATE_PROMPT_PENDING__;
      void haptic.success();
    };
    window.addEventListener(RATE_PROMPT_EVENT, onPrompt);
    return () => window.removeEventListener(RATE_PROMPT_EVENT, onPrompt);
  }, []);

  const closeForNow = useCallback(async () => {
    setDetail(null);
    await markReviewPromptDismissed();
  }, []);

  const dismissForever = useCallback(async () => {
    setDetail(null);
    await markReviewPromptDismissed({ forever: true });
  }, []);

  const rateNow = useCallback(async () => {
    setDetail(null);
    void haptic.success();
    await markUserHasRated();
    await openAppStoreReview();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") void closeForNow();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeForNow, open]);

  if (!open) return null;

  return (
    <div style={backdropStyle} role="presentation" onClick={() => void closeForNow()}>
      <section
        aria-modal="true"
        aria-labelledby="app-store-rating-title"
        role="dialog"
        style={dialogStyle}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" aria-label="Close rating prompt" onClick={() => void closeForNow()} style={closeButtonStyle}>
          <X size={17} />
        </button>

        <div aria-hidden="true" style={starsStyle}>
          {Array.from({ length: 5 }).map((_, index) => (
            <span key={index} style={starWrapStyle}>
              <Star size={21} fill="currentColor" strokeWidth={1.8} />
            </span>
          ))}
        </div>

        <div style={copyStackStyle}>
          <p style={eyebrowStyle}>Quick favor</p>
          <h2 id="app-store-rating-title" style={titleStyle}>Enjoying Catalyst Cash?</h2>
          <p style={bodyStyle}>
            If Catalyst is helping you make clearer money decisions, a quick App Store rating helps us keep improving.
          </p>
        </div>

        <div style={actionStackStyle}>
          <button type="button" onClick={() => void rateNow()} style={primaryButtonStyle}>
            <span>Rate on the App Store</span>
            <ExternalLink size={17} />
          </button>
          <button type="button" onClick={() => void closeForNow()} style={secondaryButtonStyle}>
            Not now
          </button>
          <button type="button" onClick={() => void dismissForever()} style={quietButtonStyle}>
            Don't ask again
          </button>
        </div>
      </section>
    </div>
  );
}

const backdropStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 100050,
  display: "grid",
  placeItems: "center",
  padding: "max(18px, env(safe-area-inset-top)) 18px max(24px, env(safe-area-inset-bottom))",
  background: "rgba(4, 7, 13, 0.58)",
  backdropFilter: "blur(18px)",
  WebkitBackdropFilter: "blur(18px)",
};

const dialogStyle: CSSProperties = {
  position: "relative",
  width: "min(100%, 380px)",
  borderRadius: 24,
  border: `1px solid ${T.border.default}`,
  background: `linear-gradient(180deg, ${T.bg.elevated} 0%, ${T.bg.card} 100%)`,
  boxShadow: "0 28px 80px rgba(0, 0, 0, 0.42), 0 1px 0 rgba(255, 255, 255, 0.06) inset",
  padding: "28px 22px 20px",
  color: T.text.primary,
  overflow: "hidden",
};

const closeButtonStyle: CSSProperties = {
  position: "absolute",
  top: 12,
  right: 12,
  width: 34,
  minWidth: 34,
  height: 34,
  minHeight: 34,
  border: `1px solid ${T.border.subtle}`,
  borderRadius: 999,
  background: T.bg.glass,
  color: T.text.secondary,
  display: "grid",
  placeItems: "center",
  cursor: "pointer",
};

const starsStyle: CSSProperties = {
  display: "flex",
  justifyContent: "center",
  gap: 6,
  marginBottom: 18,
  color: "#F4C768",
};

const starWrapStyle: CSSProperties = {
  display: "grid",
  placeItems: "center",
  width: 30,
  height: 30,
  borderRadius: 999,
  background: "rgba(244, 199, 104, 0.12)",
  boxShadow: "0 10px 26px rgba(244, 199, 104, 0.14)",
};

const copyStackStyle: CSSProperties = {
  display: "grid",
  gap: 8,
  textAlign: "center",
  padding: "0 8px",
};

const eyebrowStyle: CSSProperties = {
  margin: 0,
  color: T.accent.emerald,
  fontSize: 11,
  fontWeight: 800,
  letterSpacing: 0,
  textTransform: "uppercase",
};

const titleStyle: CSSProperties = {
  margin: 0,
  color: T.text.prominent,
  fontSize: 24,
  lineHeight: 1.08,
  fontWeight: 900,
  letterSpacing: 0,
};

const bodyStyle: CSSProperties = {
  margin: 0,
  color: T.text.secondary,
  fontSize: 14,
  lineHeight: 1.48,
};

const actionStackStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  marginTop: 22,
};

const primaryButtonStyle: CSSProperties = {
  minHeight: 48,
  border: `1px solid ${T.accent.primarySoft}`,
  borderRadius: 16,
  background: T.accent.primaryDeep,
  color: T.accent.onPrimary,
  fontWeight: 850,
  fontSize: 14,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  cursor: "pointer",
  boxShadow: T.shadow.card,
};

const secondaryButtonStyle: CSSProperties = {
  minHeight: 44,
  border: `1px solid ${T.border.default}`,
  borderRadius: 14,
  background: T.bg.surface,
  color: T.text.primary,
  fontWeight: 760,
  fontSize: 14,
  cursor: "pointer",
};

const quietButtonStyle: CSSProperties = {
  minHeight: 32,
  border: 0,
  background: "transparent",
  color: T.text.dim,
  fontSize: 12,
  fontWeight: 700,
  cursor: "pointer",
};
