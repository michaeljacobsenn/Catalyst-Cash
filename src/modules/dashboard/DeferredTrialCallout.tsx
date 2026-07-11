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
        padding: "15px 48px 15px 16px",
        borderTop: `1px solid ${T.accent.primary}38`,
        borderBottom: `1px solid ${T.border.subtle}`,
        background: `linear-gradient(90deg, ${T.accent.primary}0B, transparent 70%)`,
      }}
    >
      <button
        type="button"
        aria-label="Dismiss free Pro week"
        onClick={() => void handleDismiss()}
        style={{
          position: "absolute",
          top: 7,
          right: 5,
          width: 44,
          height: 44,
          border: "none",
          background: "transparent",
          color: T.text.muted,
          fontSize: 20,
          lineHeight: 1,
          cursor: "pointer",
        }}
      >
        &times;
      </button>
      <div style={{ color: T.accent.primary, fontFamily: T.font.mono, fontSize: 10, fontWeight: 850, letterSpacing: "0.08em", textTransform: "uppercase" }}>
        Available when you are ready
      </div>
      <div style={{ marginTop: 5, color: T.text.primary, fontSize: 14, fontWeight: 850 }}>
        Your free Pro week is waiting
      </div>
      <p style={{ margin: "5px 0 11px", maxWidth: 430, color: T.text.secondary, fontSize: 12, lineHeight: 1.5 }}>
        Claim it from Pro whenever you want deeper audits and the full toolkit. No card and no auto-renewal.
      </p>
      <button
        type="button"
        onClick={onOpenPro}
        style={{
          minHeight: 40,
          padding: "9px 14px",
          border: `1px solid ${T.accent.primary}58`,
          background: `${T.accent.primary}0D`,
          color: T.accent.primary,
          fontSize: 12,
          fontWeight: 850,
          cursor: "pointer",
        }}
      >
        Open Pro
      </button>
    </section>
  );
}
