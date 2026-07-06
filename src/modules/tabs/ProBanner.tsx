import { T } from "../constants.js";
import { buildPromoLine } from "../planCatalog.js";
import { haptic } from "../haptics.js";
import { Activity, ArrowRight, Database, MessageCircle, Sparkles } from "../icons.js";

interface ProBannerProps {
  onUpgrade?: () => void;
  label?: string;
  sublabel?: string;
  compact?: boolean;
}

const PRO_BANNER_DISPLAY_BENEFITS = [
  { icon: Activity, text: "30 audits/mo" },
  { icon: MessageCircle, text: "20 chats/day" },
  { icon: Database, text: "Full archive" },
];

function UpgradeCta({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <span
      className={className}
      style={{
        width: compact ? undefined : "100%",
        minHeight: compact ? 38 : 32,
        padding: compact ? "0 0 0 12px" : "0 10px",
        borderLeft: compact ? `1px solid ${T.border.subtle}` : "none",
        borderRadius: compact ? 0 : 10,
        border: compact ? "none" : `1px solid ${T.border.subtle}`,
        background: compact ? "transparent" : T.bg.elevated,
        display: compact ? "inline-flex" : "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        color: T.accent.emerald,
        fontSize: compact ? 11 : 10.5,
        fontWeight: 850,
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      Upgrade
      <ArrowRight size={compact ? 13 : 12} strokeWidth={2.3} />
    </span>
  );
}

export default function ProBanner({ onUpgrade, label, sublabel, compact = false }: ProBannerProps) {
  const handleClick = () => {
    haptic.medium();
    onUpgrade?.();
  };

  if (compact) {
    return (
      <button type="button"
        role="banner"
        aria-label="Upgrade to Pro"
        data-no-swipe="true"
        onClick={handleClick}
        style={{
          width: "100%",
          height: 72,
          minHeight: 72,
          padding: "10px 12px 10px 14px",
          boxSizing: "border-box",
          borderRadius: 14,
          border: `1px solid ${T.border.subtle}`,
          borderLeft: `3px solid ${T.accent.emerald}`,
          background: T.bg.surface,
          boxShadow: "none",
          cursor: "pointer",
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 12,
          margin: 0,
          textAlign: "left",
          overflow: "hidden",
        }}
      >
        <div style={{ minWidth: 0, display: "flex", alignItems: "center", gap: 10 }}>
          <span
            aria-hidden="true"
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              border: `1px solid ${T.border.subtle}`,
              background: T.bg.elevated,
              color: T.accent.emerald,
              display: "grid",
              placeItems: "center",
              flexShrink: 0,
            }}
          >
            <Sparkles size={15} strokeWidth={2} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 850, color: T.text.primary, letterSpacing: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: 1.15 }}>
              {label || "Unlock Catalyst Cash Pro"}
            </div>
            <div style={{
              marginTop: 4,
              fontSize: 11.25,
              color: T.text.secondary,
              lineHeight: 1.35,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
            }}>
              {sublabel || buildPromoLine(["audits", "chats", "ledger"])}
            </div>
          </div>
        </div>
        <span
          aria-hidden="true"
          style={{
            minHeight: 38,
            paddingLeft: 10,
            borderLeft: `1px solid ${T.border.subtle}`,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            color: T.accent.emerald,
            flexShrink: 0,
          }}
        >
          <ArrowRight size={15} strokeWidth={2.4} />
        </span>
      </button>
    );
  }

  return (
    <>
    <style>{`
      .pro-banner-full__header {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        position: relative;
        z-index: 1;
      }

      .pro-banner-full__cta {
        width: 100%;
        min-height: 44px !important;
        border-radius: 999px !important;
        border: 1px solid rgba(244,198,96,0.38) !important;
        background: rgba(2,6,15,0.42) !important;
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 1px rgba(244,198,96,0.08);
        color: ${T.status.amber} !important;
        font-size: 12px !important;
      }

      .pro-banner-full__benefits {
        display: flex;
        flex-wrap: wrap;
        gap: 7px 13px;
        position: relative;
        z-index: 1;
        padding: 0;
      }

      .pro-banner-full__benefit {
        flex: 0 1 auto;
        min-width: 0;
      }

      @media (max-width: 390px) {
        .pro-banner-full__benefit {
          flex-basis: auto;
        }
      }

      @keyframes catalystProGoldGlow {
        0%, 100% { opacity: 0.42; transform: translate3d(-12%, -8%, 0) scale(0.96); }
        50% { opacity: 0.82; transform: translate3d(5%, 5%, 0) scale(1.05); }
      }

      @keyframes catalystProGoldSheen {
        0% { transform: translateX(-135%); opacity: 0; }
        35% { opacity: 0.28; }
        70%, 100% { transform: translateX(135%); opacity: 0; }
      }
    `}</style>
    <button type="button"
      role="banner"
      aria-label="Upgrade to Catalyst Cash Pro"
      data-no-swipe="true"
      onClick={handleClick}
      style={{
        width: "100%",
        padding: "18px 16px 16px",
        borderRadius: 0,
        border: "none",
        borderTop: `1px solid rgba(244,198,96,0.38)`,
        borderBottom: `1px solid rgba(244,198,96,0.28)`,
        background: `radial-gradient(circle at 14% 0%, rgba(244,198,96,0.24), transparent 34%), radial-gradient(circle at 88% 18%, rgba(67,241,154,0.14), transparent 30%), radial-gradient(circle at 50% 100%, rgba(139,92,246,0.08), transparent 34%)`,
        boxShadow: "0 0 34px rgba(244,198,96,0.10)",
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        gap: 13,
        marginBottom: 14,
        textAlign: "left",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: "-35% -20%",
          background: "radial-gradient(circle at 50% 50%, rgba(244,198,96,0.18), transparent 40%)",
          animation: "catalystProGoldGlow 4.8s ease-in-out infinite",
          pointerEvents: "none",
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          width: "34%",
          background: "linear-gradient(90deg, transparent, rgba(244,198,96,0.20), transparent)",
          animation: "catalystProGoldSheen 5.8s ease-in-out infinite",
          pointerEvents: "none",
        }}
      />
      <div className="pro-banner-full__header">
        <span
          aria-hidden="true"
          style={{
            width: 38,
            height: 38,
            borderRadius: 18,
            border: `1px solid rgba(244,198,96,0.24)`,
            background: "rgba(244,198,96,0.115)",
            color: T.status.amber,
            display: "grid",
            placeItems: "center",
            flexShrink: 0,
            marginTop: 1,
          }}
        >
          <Sparkles size={17} strokeWidth={2.1} />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 17, fontWeight: 900, color: T.status.amber, letterSpacing: 0, marginBottom: 4, lineHeight: 1.12 }}>
            {label || "Unlock Catalyst Cash Pro"}
          </div>
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.42, maxWidth: 420 }}>
            {sublabel || buildPromoLine(["audits", "chats", "plaid"])}
          </div>
        </div>
      </div>

      <div
        className="pro-banner-full__benefits"
      >
        {PRO_BANNER_DISPLAY_BENEFITS.map((benefit, index) => {
          const Icon = benefit.icon;
          return (
            <div
              key={benefit.text}
              className="pro-banner-full__benefit"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-start",
                gap: 5,
                minWidth: 0,
                padding: 0,
                borderRadius: 0,
                border: "none",
                background: "transparent",
                fontSize: 10.5,
                fontWeight: 800,
                color: T.text.secondary,
                whiteSpace: "nowrap",
              }}
            >
              <Icon size={10} color={index === 2 ? T.accent.emerald : T.status.amber} strokeWidth={2.3} />
              <span style={{ minWidth: 0 }}>{benefit.text}</span>
            </div>
          );
        })}
      </div>

      <div style={{ position: "relative", zIndex: 1 }}>
        <UpgradeCta className="pro-banner-full__cta" />
      </div>

      <div style={{ position: "relative", zIndex: 1 }}>
        <div style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.42, maxWidth: 390 }}>
          Upgrade when the extra depth will save time, prevent rework, or make a money decision clearer.
        </div>
      </div>
    </button>
    </>
  );
}
