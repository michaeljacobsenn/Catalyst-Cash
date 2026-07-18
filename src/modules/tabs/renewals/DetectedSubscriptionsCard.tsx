import { useState } from "react";

import { CreditCard, Zap } from "../../icons";
import BrandMark from "../../components/BrandMark.js";
import { Button } from "../../components/Button.js";
import { Badge } from "../../ui.js";
import { haptic } from "../../haptics.js";
import { maskCurrencyText, usePrivacyMode } from "../../privacyDisplay.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import { fmt } from "../../utils.js";
import { getDetectedSuggestionPresentation } from "./detectedSuggestionPresentation";

import "./DetectedSubscriptionsCard.css";

interface DetectedSubscriptionsCardProps {
  detected: DetectedRenewalSuggestion[];
  onReviewSuggestion: (suggestion: DetectedRenewalSuggestion) => void;
  onNotRecurring: (suggestion: DetectedRenewalSuggestion) => void;
}

export default function DetectedSubscriptionsCard({
  detected,
  onReviewSuggestion,
  onNotRecurring,
}: DetectedSubscriptionsCardProps) {
  const privacyMode = usePrivacyMode();
  const [expanded, setExpanded] = useState(false);
  const reviewable = detected.filter((suggestion) => suggestion.matchTier !== "possible");
  const visible = expanded ? reviewable : reviewable.slice(0, 2);
  if (!reviewable.length) return null;

  return (
    <section className="detected-renewals-card" aria-labelledby="detected-renewals-title">
      <div className="detected-renewals-card__header">
        <div className="detected-renewals-card__title" id="detected-renewals-title">
          <Zap aria-hidden="true" size={15} />
          <span>Suggested recurring expenses</span>
        </div>
        <Badge variant="purple" size="sm">{reviewable.length}</Badge>
      </div>
      <ul className="detected-renewals-card__list">
        {visible.map((suggestion) => {
          const presentation = getDetectedSuggestionPresentation(suggestion);
          const amount = privacyMode ? maskCurrencyText(fmt(suggestion.amount)) : fmt(suggestion.amount);
          const accessibleEvidenceLabel = [
            presentation.evidenceLabel,
            presentation.paymentSourceLabel ? `Payment source: ${presentation.paymentSourceLabel}` : "",
          ].filter(Boolean).join(" · ");
          return (
            <li key={suggestion.id} className="detected-renewals-card__item">
              <article className="detected-renewals-card__row">
                <span className="detected-renewals-card__mark" aria-hidden="true">
                  <BrandMark
                    identifier={suggestion.merchantKey || suggestion.name}
                    fallback={suggestion.name}
                    kind="merchant"
                    size="md"
                    style={{ width: 34, height: 34, minWidth: 34, minHeight: 34 }}
                    allowBrandGlyphs={false}
                    genericFallbackMode="bill"
                    imageLoading="lazy"
                  />
                </span>
                <div className="detected-renewals-card__body">
                  <div className="detected-renewals-card__summary">
                    <div className="detected-renewals-card__copy">
                      <div className="detected-renewals-card__name-row">
                        <strong className="detected-renewals-card__name" title={suggestion.name}>{suggestion.name}</strong>
                        <Badge variant={presentation.tierTone} size="sm">{presentation.tierLabel}</Badge>
                      </div>
                      <div
                        className="detected-renewals-card__evidence"
                        title={accessibleEvidenceLabel}
                        aria-label={accessibleEvidenceLabel}
                      >
                        {presentation.compactEvidenceLabel}
                        {presentation.paymentSourceLabel ? (
                          <><span aria-hidden="true"> · </span><CreditCard aria-hidden="true" size={11} />{presentation.paymentSourceLabel}</>
                        ) : null}
                      </div>
                    </div>
                    <div className="detected-renewals-card__price">
                      <span className="detected-renewals-card__amount">{amount}</span>
                      <span className="detected-renewals-card__cadence">{presentation.cadenceLabel}</span>
                    </div>
                  </div>
                  <div className="detected-renewals-card__actions" role="group" aria-label={`Actions for ${suggestion.name}`}>
                    <div className="detected-renewals-card__action-group">
                      <Button
                        type="button"
                        variant="tertiary"
                        size="medium"
                        className="detected-renewals-card__action detected-renewals-card__action--reject"
                        aria-label={`Mark ${suggestion.name} as not recurring`}
                        onClick={() => {
                          onNotRecurring(suggestion);
                          haptic.light();
                        }}
                      >
                        Not Recurring
                      </Button>
                      <Button
                        type="button"
                        variant="tertiary"
                        size="medium"
                        className="detected-renewals-card__action detected-renewals-card__action--review"
                        aria-label={`Review suggested recurring expense ${suggestion.name}`}
                        onClick={() => {
                          onReviewSuggestion(suggestion);
                          haptic.selection();
                        }}
                      >
                        Review
                      </Button>
                    </div>
                  </div>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
      {reviewable.length > 2 ? (
        <button
          type="button"
          className="detected-renewals-card__more"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show fewer suggestions" : `Show ${reviewable.length - 2} more suggestion${reviewable.length - 2 === 1 ? "" : "s"}`}
        </button>
      ) : null}
    </section>
  );
}
