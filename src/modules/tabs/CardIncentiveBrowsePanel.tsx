import type { Card as PortfolioCard } from "../../types/index.js";
import BrandMark from "../components/BrandMark.js";
import { T } from "../constants.js";
import { Gift } from "../icons";
import { titleCaseHeading } from "../textCase.js";
import {
  rewardsCatalogRowHeaderStyle,
  rewardsCatalogRowIdentityStyle,
} from "./rewardsResponsiveStyles.js";
import {
  rewardsCompactBrowseRowStyle,
  rewardsCompactBrowseShellStyle,
  rewardsCompactListStyle,
  rewardsCompactMetaStyle,
  rewardsCompactTrackButtonStyle,
} from "./rewardsCompactRecords.js";
import type { BrowseableIncentive } from "./cardIncentivesPanelModel.js";
import OfficialSourceNote from "./OfficialSourceNote.js";
import RewardsCardFilter from "./RewardsCardFilter.js";

interface CardIncentiveBrowsePanelProps {
  activeCreditCards: PortfolioCard[];
  browseable: BrowseableIncentive[];
  selectedCardId: string;
  onCardChange: (cardId: string) => void;
  openTrack: (definition: BrowseableIncentive) => void;
}

export default function CardIncentiveBrowsePanel({
  activeCreditCards,
  browseable,
  selectedCardId,
  onCardChange,
  openTrack,
}: CardIncentiveBrowsePanelProps) {
  const hasCards = activeCreditCards.length > 0;

  return (
    <div data-card-incentive-browse style={rewardsCompactBrowseShellStyle}>
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 900,
            color: T.text.primary,
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Gift size={14} /> Card Incentive References
        </div>
        <div
          style={{
            fontSize: 10,
            color: T.text.secondary,
            lineHeight: 1.3,
            marginTop: 1,
          }}
        >
          Recently reviewed issuer links matched to your Vault. Terms remain unverified tracking references.
        </div>
      </div>
      <RewardsCardFilter
        cards={activeCreditCards}
        selectedCardId={selectedCardId}
        onChange={onCardChange}
        accent={T.status.green}
        ariaLabel="Filter available card incentives by card"
      />
      {browseable.length > 0 ? (
        <div style={rewardsCompactListStyle}>
          {browseable.map((definition) => {
            const issuerLabel =
              definition.issuer || definition.matchedCardName || definition.cardName;
            const definitionTitle = titleCaseHeading(definition.title);
            return (
              <div
                key={`${definition.id}:${definition.matchedCardId}`}
                data-rewards-list-row="catalog-incentive"
                style={rewardsCompactBrowseRowStyle}
              >
                <div style={rewardsCatalogRowHeaderStyle}>
                  <div style={rewardsCatalogRowIdentityStyle}>
                    <BrandMark
                      identifier={issuerLabel}
                      kind="institution"
                      size="sm"
                      fallback={issuerLabel}
                      imageLoading="lazy"
                      style={{
                        width: 30,
                        height: 30,
                        minWidth: 30,
                        minHeight: 30,
                        borderRadius: 8,
                        border: `1px solid ${T.border.subtle}`,
                        background: T.bg.surface,
                        boxShadow: "none",
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 900,
                          color: T.text.primary,
                          lineHeight: 1.15,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {definitionTitle}
                      </div>
                      <div style={{ ...rewardsCompactMetaStyle, marginTop: 2 }}>
                        {definition.matchedCardName || definition.cardName} · terms unverified
                      </div>
                      <div style={rewardsCompactMetaStyle}>
                        <OfficialSourceNote checkedAt={definition.catalogReviewedAt} source={definition.source} subject={definitionTitle} />
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openTrack(definition)}
                    aria-label={`Track ${definitionTitle} for ${
                      definition.matchedCardName || definition.cardName
                    }`}
                    style={rewardsCompactTrackButtonStyle(T.status.purple, false)}
                  >
                    Track
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          data-card-incentive-browse-empty="true"
          style={{
            ...rewardsCompactBrowseRowStyle,
            display: "grid",
            gap: 3,
            color: T.text.secondary,
          }}
        >
          <strong style={{ color: T.text.primary, fontSize: 11.5 }}>
            {hasCards ? "No recent Card Incentive references yet" : "Add a card to browse"}
          </strong>
          <span style={{ fontSize: 10.5, lineHeight: 1.4 }}>
            {hasCards
              ? "Welcome bonuses stay in Track Bonuses. Add the exact issuer program manually when no recent reference is available."
              : "Add a credit card to your Vault, then return here to see recent issuer references."}
          </span>
        </div>
      )}
    </div>
  );
}
