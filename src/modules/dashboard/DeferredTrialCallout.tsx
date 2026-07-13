import { useEffect, useState } from "react";

import { T } from "../constants.js";
import { ArrowRight, Sparkles, X } from "../icons.js";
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
        padding: "11px 42px 11px 12px",
        border: `1px solid ${T.accent.primary}24`,
        borderRadius: 13,
        background: `linear-gradient(120deg, ${T.accent.primary}0D 0%, ${T.bg.card} 48%, ${T.bg.surface} 100%)`,
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.03)",
        overflow: "hidden",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          width: 2,
          background: T.accent.primary,
        }}
      />
      <button
        type="button"
        aria-label="Dismiss free Pro week"
        onClick={() => void handleDismiss()}
        style={{
          position: "absolute",
          top: 6,
          right: 6,
          width: 28,
          height: 28,
          padding: 0,
          border: "none",
          borderRadius: 7,
          background: "transparent",
          color: T.text.muted,
          cursor: "pointer",
          display: "grid",
          placeItems: "center",
        }}
      >
        <X size={13} strokeWidth={2.2} />
      </button>

      <div
        style={{
          position: "relative",
          display: "grid",
          gridTemplateColumns: "32px minmax(0, 1fr)",
          alignItems: "center",
          gap: 10,
          minWidth: 0,
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 32,
            height: 32,
            borderRadius: 9,
            border: `1px solid ${T.accent.primary}2B`,
            background: `${T.accent.primary}10`,
            color: T.accent.primary,
            display: "grid",
            placeItems: "center",
          }}
        >
          <Sparkles size={15} strokeWidth={2.2} />
        </div>

        <div style={{ minWidth: 0 }}>
          <div
            style={{
              color: T.accent.primary,
              fontFamily: T.font.mono,
              fontSize: 8,
              fontWeight: 850,
              lineHeight: 1.15,
              letterSpacing: "0.09em",
              textTransform: "uppercase",
            }}
          >
            Complimentary Pro
          </div>
          <div
            style={{
              marginTop: 2,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              minWidth: 0,
            }}
          >
            <div
              style={{
                minWidth: 0,
                color: T.text.primary,
                fontSize: 13,
                fontWeight: 850,
                lineHeight: 1.2,
                letterSpacing: "-0.012em",
              }}
            >
              Your Pro week is ready
            </div>
            <button
              type="button"
              onClick={onOpenPro}
              style={{
                minHeight: 26,
                padding: "2px 0",
                border: "none",
                background: "transparent",
                color: T.accent.primary,
                fontSize: 10.5,
                fontWeight: 850,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              View
              <ArrowRight size={12} strokeWidth={2.4} />
            </button>
          </div>

          <div
            style={{
              marginTop: 2,
              color: T.text.dim,
              fontFamily: T.font.mono,
              fontSize: 8,
              fontWeight: 700,
              lineHeight: 1.2,
              letterSpacing: "0.015em",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            7 days · No card required · No auto-renewal
          </div>
        </div>
      </div>
    </section>
  );
}
