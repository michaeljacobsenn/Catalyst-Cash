import { ChevronRight } from "../icons.js";
import { buildPromoLine } from "../planCatalog.js";
import ProBanner from "../tabs/ProBanner.js";
import { T } from "../constants.js";
import TrialPlanStatus from "./TrialPlanStatus.js";

interface SubscriptionPlanSectionProps {
  proEnabled: boolean;
  onManageSubscription: () => void;
  onUpgrade: () => void;
  settingsRowAccent: string;
}

function colorAlpha(color: string, alphaHex: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${alphaHex}`;
  const percent = Math.round((Number.parseInt(alphaHex, 16) / 255) * 1000) / 10;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

export default function SubscriptionPlanSection({
  proEnabled,
  onManageSubscription,
  onUpgrade,
  settingsRowAccent,
}: SubscriptionPlanSectionProps) {
  return (
    <div data-settings-promo-section="subscription">
      <span
        style={{
          fontSize: 13,
          fontWeight: 800,
          color: T.text.secondary,
          marginLeft: 16,
          marginBottom: 8,
          display: "block",
          letterSpacing: "0.03em",
          textTransform: "uppercase",
        }}
      >
        Subscription
      </span>
      {proEnabled ? (
        <>
          <button
            type="button"
            className="hover-btn settings-row"
            onClick={onManageSubscription}
            style={{
              width: "100%",
              padding: "14px 16px",
              borderRadius: 0,
              border: "none",
              borderTop: `1px solid ${colorAlpha(settingsRowAccent, "32")}`,
              borderBottom: `1px solid ${T.border.subtle}`,
              background: "transparent",
              color: T.text.primary,
              fontSize: 14,
              fontWeight: 700,
              cursor: "pointer",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>Manage Pro Subscription</span>
            <ChevronRight className="chevron-icon" size={18} color={T.text.muted} />
          </button>
          <TrialPlanStatus />
        </>
      ) : (
        <ProBanner paywallSource="settings" onUpgrade={onUpgrade} label="Upgrade to Pro" sublabel={buildPromoLine(["audits", "models", "plaid"])} />
      )}
    </div>
  );
}
