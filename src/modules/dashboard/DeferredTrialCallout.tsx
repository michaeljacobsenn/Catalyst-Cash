import { useEffect, useState } from "react";

import { T } from "../constants.js";
import { dismissDeferredTrialOffer, getDeferredTrialOfferState } from "../subscription/trial.js";

interface DeferredTrialCalloutProps {
  onOpenPro: () => void;
}

export default function DeferredTrialCallout({ onOpenPro }: DeferredTrialCalloutProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getDeferredTrialOfferState()
      .then((result) => {
        if (!cancelled) setVisible(result.visible);
      })
      .catch(() => {
        if (!cancelled) setVisible(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!visible) return null;

  const handleDismiss = async () => {
    setVisible(false);
    await dismissDeferredTrialOffer().catch(() => null);
  };

  return (
    <section
      aria-label="Deferred Pro trial"
      style={{
        position: "relative",
        margin: "4px 16px 14px",
        padding: "15px 16px 16px",
        border: `1px solid ${T.border.subtle}`,
        borderRadius: 16,
        background: T.bg.card,
      }}
    >
      <button
        type="button"
        aria-label="Dismiss free Pro week"
        onClick={() => void handleDismiss()}
        style={{
          position: "absolute",
          top: 4,
          right: 2,
          width: 44,
          height: 44,
          border: "none",
          background: "transparent",
          color: T.text.muted,
          fontSize: 19,
          lineHeight: 1,
          cursor: "pointer",
        }}
      >
        &times;
      </button>
      <div style={{ color: T.text.primary, fontSize: 13.5, fontWeight: 850, paddingRight: 34, letterSpacing: "-0.01em" }}>
        Your free Pro week is waiting
      </div>
      <p style={{ margin: "5px 0 13px", maxWidth: 430, color: T.text.secondary, fontSize: 11.5, lineHeight: 1.5 }}>
        Claim it from Pro whenever you want deeper audits and the full toolkit. No card and no auto-renewal.
      </p>
      <button
        type="button"
        onClick={onOpenPro}
        style={{
          minHeight: 40,
          padding: "9px 18px",
          border: "none",
          borderRadius: 10,
          background: `linear-gradient(180deg, ${T.accent.primaryDeepTop} 0%, ${T.accent.primaryDeep} 100%)`,
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.16), 0 1px 2px rgba(5,8,18,0.3)",
          color: T.accent.onPrimary,
          fontSize: 12.5,
          fontWeight: 800,
          cursor: "pointer",
        }}
      >
        Open Pro
      </button>
    </section>
  );
}
