import { useCallback, useState } from "react";
import { Check, ExternalLink, Ticket } from "../icons";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import type { ReferralStatsState } from "./SettingsHomeSections";

const loadReferral = () => import("../referral.js");
type ReferralRewardPlan = "monthly" | "annual";

type ReferralOfferCodeClaimProps = {
  stats: ReferralStatsState;
  privacyMode: boolean;
  referralGold: string;
  onStatsResolved: (stats: Partial<ReferralStatsState> & { code?: string | null }) => void;
};

function settingsColorAlpha(color: string, alphaHex: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${alphaHex}`;
  const alpha = Number.parseInt(alphaHex, 16);
  const percent = Number.isFinite(alpha) ? Math.round((alpha / 255) * 1000) / 10 : 100;
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

export default function ReferralOfferCodeClaim({
  stats,
  privacyMode,
  referralGold,
  onStatsResolved,
}: ReferralOfferCodeClaimProps) {
  const [rewardPlan, setRewardPlan] = useState<ReferralRewardPlan>("monthly");
  const [claimingReward, setClaimingReward] = useState(false);
  const hasIssuedOfferCode = stats.offerCodeStatus === "issued" && Boolean(stats.offerCode);
  const canClaimOfferCode = !hasIssuedOfferCode && stats.bankedRewardMonths > 0;

  const presentOfferCode = useCallback(async (offerCode: string | null, offerRedeemUrl: string | null) => {
    if (!offerCode) return;
    haptic.medium();
    const revenuecat = await import("../revenuecat.js");
    const result = await revenuecat.presentReferralOfferCode({
      code: offerCode,
      redeemUrl: offerRedeemUrl || undefined,
    });
    if (!result.ok) {
      window.toast?.error?.("Could not open Apple's code redemption screen.");
    }
  }, []);

  const handleRedeemIssuedOffer = useCallback(async () => {
    await presentOfferCode(stats.offerCode, stats.offerCodeRedeemUrl);
  }, [presentOfferCode, stats.offerCode, stats.offerCodeRedeemUrl]);

  const handleClaimReward = useCallback(async () => {
    if (claimingReward) return;
    setClaimingReward(true);
    try {
      const mod = await loadReferral();
      const result = await mod.claimReferralReward(rewardPlan);
      const refreshedStats = await mod.getReferralStats();
      onStatsResolved(refreshedStats);

      if (!result.ok) {
        window.toast?.error?.(result.error || "Could not claim that reward.");
        return;
      }
      if (result.status === "unavailable") {
        window.toast?.info?.(`No ${rewardPlan} referral codes are available yet.`);
        return;
      }
      if (result.offerCode) {
        await presentOfferCode(result.offerCode, result.redeemUrl || null);
        return;
      }
      if (result.status === "awaiting_conversion") {
        window.toast?.info?.("Subscribe to unlock this referral month.");
        return;
      }
      window.toast?.success?.("Referral reward updated.");
    } finally {
      setClaimingReward(false);
    }
  }, [claimingReward, onStatsResolved, presentOfferCode, rewardPlan]);

  return (
    <>
      {hasIssuedOfferCode && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            padding: "10px 0 12px",
            borderTop: `1px solid ${settingsColorAlpha(referralGold, "24")}`,
          }}
        >
          <div
            style={{
              minWidth: 0,
              flex: 1,
              display: "flex",
              alignItems: "center",
              gap: 8,
              color: referralGold,
              fontFamily: T.font.mono,
              fontSize: 12,
              fontWeight: 900,
              letterSpacing: "0.06em",
            }}
          >
            <Ticket size={15} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {privacyMode ? "••••••" : stats.offerCode}
            </span>
          </div>
          <button
            type="button"
            className="hover-btn"
            onClick={handleRedeemIssuedOffer}
            aria-label="Redeem issued referral offer code"
            style={{
              minHeight: 38,
              borderRadius: 999,
              border: `1px solid ${settingsColorAlpha(referralGold, "48")}`,
              background: settingsColorAlpha(referralGold, "12"),
              color: referralGold,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              padding: "0 12px",
              fontSize: 11,
              fontWeight: 900,
              fontFamily: T.font.mono,
              textTransform: "uppercase",
              letterSpacing: "0.03em",
            }}
          >
            Redeem
            <ExternalLink size={13} />
          </button>
        </div>
      )}

      {canClaimOfferCode && (
        <div
          style={{
            display: "grid",
            gap: 10,
            marginBottom: 12,
            paddingTop: 2,
          }}
        >
          <div
            role="group"
            aria-label="Referral reward plan"
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 6,
              minHeight: 38,
            }}
          >
            {(["monthly", "annual"] as ReferralRewardPlan[]).map((plan) => {
              const selected = rewardPlan === plan;
              return (
                <button
                  key={plan}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setRewardPlan(plan)}
                  style={{
                    minHeight: 38,
                    borderRadius: 10,
                    border: `1px solid ${selected ? settingsColorAlpha(referralGold, "68") : settingsColorAlpha(referralGold, "24")}`,
                    background: selected ? settingsColorAlpha(referralGold, "18") : "transparent",
                    color: selected ? referralGold : T.text.secondary,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    fontSize: 11,
                    fontWeight: 900,
                    fontFamily: T.font.mono,
                    textTransform: "uppercase",
                    letterSpacing: "0.03em",
                  }}
                >
                  {selected && <Check size={13} />}
                  {plan === "annual" ? "Annual" : "Monthly"}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="hover-btn"
            onClick={handleClaimReward}
            disabled={claimingReward}
            aria-label="Claim referral reward offer code"
            style={{
              minHeight: 42,
              borderRadius: 12,
              border: `1px solid ${settingsColorAlpha(referralGold, "54")}`,
              background: claimingReward ? settingsColorAlpha(referralGold, "08") : settingsColorAlpha(referralGold, "16"),
              color: referralGold,
              cursor: claimingReward ? "wait" : "pointer",
              opacity: claimingReward ? 0.68 : 1,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              fontSize: 12,
              fontWeight: 900,
              fontFamily: T.font.mono,
              textTransform: "uppercase",
              letterSpacing: "0.03em",
            }}
          >
            <Ticket size={15} />
            {claimingReward ? "Claiming" : "Claim your free month"}
          </button>
        </div>
      )}

      {stats.offerCodeStatus === "redeemed" && (
        <div style={{ color: T.status.green, fontSize: 11, marginBottom: 12 }}>
          Referral month redeemed.
        </div>
      )}
    </>
  );
}
