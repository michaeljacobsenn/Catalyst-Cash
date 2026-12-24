import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { Plus } from "../icons";
import type { getBrowseablePublicWelcomeBonusesForCards } from "../publicWelcomeBonusCatalog.js";
import OfficialSourceNote from "./OfficialSourceNote.js";
import {
  rewardsCompactBrowseRowStyle,
  rewardsCompactMetaStyle,
  rewardsCompactTrackButtonStyle,
} from "./rewardsCompactRecords.js";
import { rewardsCatalogRowHeaderStyle, rewardsCatalogRowIdentityStyle } from "./rewardsResponsiveStyles.js";

/** A public welcome bonus the person could track, shown for reference only. */
export default function CatalogBonusRow({
  catalogBonus,
  rewardLabel,
  spendLabel,
  disabled,
  onTrack,
}: {
  catalogBonus: ReturnType<typeof getBrowseablePublicWelcomeBonusesForCards>[number];
  rewardLabel: string;
  spendLabel: string;
  disabled: boolean;
  onTrack: () => void;
}) {
  const cardLabel = catalogBonus.matchedCardName || catalogBonus.cardName || "Vault card";
  const issuerLabel = catalogBonus.issuer || "Institution";
  return (
    <div data-rewards-list-row="catalog-bonus" style={rewardsCompactBrowseRowStyle}>
      <div style={rewardsCatalogRowHeaderStyle}>
        <div style={rewardsCatalogRowIdentityStyle}>
          <BrandMark identifier={issuerLabel} kind="issuer" size="sm" fallback={issuerLabel} imageLoading="lazy" style={{ width: 30, height: 30, minWidth: 30, minHeight: 30, borderRadius: 8, border: `1px solid ${T.border.subtle}`, background: T.bg.surface, boxShadow: "none" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.15, overflowWrap: "anywhere" }}>
              {catalogBonus.displayTitle || catalogBonus.title || catalogBonus.cardName || "Welcome bonus"}
            </div>
            <div style={{ fontSize: 10.5, fontWeight: 850, color: T.status.purple, marginTop: 2 }}>
              Reference only: {rewardLabel} · {spendLabel}
            </div>
            <div style={{ ...rewardsCompactMetaStyle, marginTop: 2 }}>
              {cardLabel} · {issuerLabel} · terms unverified
            </div>
            <div style={rewardsCompactMetaStyle}>
              <OfficialSourceNote checkedAt={catalogBonus.catalogReviewedAt} source={catalogBonus.source} subject={cardLabel} />
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onTrack}
          disabled={disabled}
          aria-label={`Track ${cardLabel} welcome bonus`}
          style={rewardsCompactTrackButtonStyle(T.status.purple, disabled)}
        >
          <Plus size={13} /> Track
        </button>
      </div>
    </div>
  );
}
