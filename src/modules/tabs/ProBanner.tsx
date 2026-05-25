import { T } from "../constants.js";
import { buildPromoLine, PRO_BANNER_BENEFITS } from "../planCatalog.js";
import { haptic } from "../haptics.js";
import UiGlyph from "../UiGlyph.js";

interface ProBannerProps {
  onUpgrade?: () => void;
  label?: string;
  sublabel?: string;
  compact?: boolean;
}

function UpgradeArrow() {
  return (
    <span
      style={{
        fontSize: 12,
        fontWeight: 900,
        color: "currentColor",
        fontFamily: T.font.mono,
        letterSpacing: "0.05em",
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      PRO →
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
          padding: "12px 16px",
          boxSizing: "border-box",
          borderRadius: 16,
          border: `1px solid ${T.accent.primary}24`,
          borderLeft: `2px solid ${T.accent.emerald}`,
          background: `linear-gradient(90deg, ${T.accent.primary}08, transparent 46%), linear-gradient(180deg, ${T.bg.card}33, transparent)`,
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          margin: 0,
          textAlign: "left",
          overflow: "hidden",
        }}
      >
        <div style={{ minWidth: 0, flex: "1 1 auto" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: T.accent.emerald,
                flexShrink: 0,
              }}
            />
            <div style={{ fontSize: 13, fontWeight: 850, color: T.text.primary, letterSpacing: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {label || "Unlock Catalyst Cash Pro"}
            </div>
          </div>
          <div style={{
            fontSize: 11,
            color: T.text.secondary,
            lineHeight: 1.45,
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}>
            {sublabel || buildPromoLine(["audits", "chats", "ledger"])}
          </div>
        </div>
        <span style={{ minWidth: 54, display: "inline-flex", justifyContent: "flex-end", flexShrink: 0, color: T.accent.emerald }}>
          <UpgradeArrow />
        </span>
      </button>
    );
  }

  const visibleBenefits = PRO_BANNER_BENEFITS.slice(0, 3);
  const emerald = T.accent.emerald;

  return (
    <button type="button"
      role="banner"
      aria-label="Upgrade to Catalyst Cash Pro"
      data-no-swipe="true"
      onClick={handleClick}
      style={{
        width: "100%",
        padding: "18px 18px 18px",
        borderRadius: 20,
        border: `1px solid ${T.accent.primary}28`,
        background: `radial-gradient(circle at 0% 0%, ${T.accent.primary}1F, transparent 36%), radial-gradient(circle at 100% 15%, ${emerald}18, transparent 34%)`,
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        gap: 14,
        marginBottom: 8,
        textAlign: "left",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 0,
          left: 18,
          right: 18,
          height: 2,
          borderRadius: 999,
          background: `linear-gradient(90deg, ${T.accent.primary}, ${emerald})`,
          opacity: 0.7,
        }}
      />
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, position: "relative", zIndex: 1 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 10, fontWeight: 900, color: T.accent.primary, letterSpacing: "0.10em", fontFamily: T.font.mono, marginBottom: 6 }}>
            PRO PLAN
          </div>
          <div style={{ fontSize: 17, fontWeight: 900, color: T.text.primary, letterSpacing: "-0.03em", marginBottom: 5 }}>
            {label || "Unlock Catalyst Cash Pro"}
          </div>
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55, maxWidth: 420 }}>
            {sublabel || buildPromoLine(["audits", "chats", "plaid"])}
          </div>
        </div>
        <div
          style={{
            padding: "6px 10px",
            borderRadius: 999,
            border: "none",
            background: `linear-gradient(135deg, ${T.accent.primary}1F, ${emerald}18)`,
            color: T.accent.primary,
            fontSize: 10,
            fontWeight: 900,
            fontFamily: T.font.mono,
            letterSpacing: "0.08em",
            flexShrink: 0,
          }}
        >
          UPGRADE
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          gap: 6,
          position: "relative",
          zIndex: 1,
        }}
      >
        {visibleBenefits.map((benefit) => (
          <div
            key={benefit.text}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              minWidth: 0,
              padding: "6px 6px",
              borderRadius: 999,
              background: "transparent",
              border: "none",
              fontSize: 10.5,
              fontWeight: 800,
              color: T.text.secondary,
              whiteSpace: "nowrap",
            }}
          >
            <UiGlyph glyph={benefit.emoji} size={11} color={T.accent.primary} />
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{benefit.text}</span>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, position: "relative", zIndex: 1 }}>
        <div style={{ fontSize: 11, color: T.text.dim, lineHeight: 1.45 }}>
          Pay once through Apple. Upgrade only when the extra depth will actually save you time or money.
        </div>
        <UpgradeArrow />
      </div>
    </button>
  );
}
