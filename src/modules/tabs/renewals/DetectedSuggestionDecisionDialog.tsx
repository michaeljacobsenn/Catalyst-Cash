import { useEffect, useId, useState } from "react";

import type { Renewal } from "../../../types/index.js";
import BrandMark from "../../components/BrandMark.js";
import { T } from "../../constants.js";
import { ChevronDown, Clock, EyeOff, Link2, Plus } from "../../icons.js";
import { renewalAllowsFutureMatching } from "../../renewalLedgerLinks/futureMatching.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import ManualEntryDialog from "../../portfolio/ManualEntryDialog.js";
import { getDetectedSuggestionPresentation } from "./detectedSuggestionPresentation.js";
import type { DetectedSuggestionDecisionIntent } from "./useDetectedSuggestionDecisions.js";

import "./DetectedSuggestionDecisionDialog.css";

interface Props {
  suggestion: DetectedRenewalSuggestion;
  renewals: Renewal[];
  intent?: DetectedSuggestionDecisionIntent;
  saving?: boolean;
  error?: string | null;
  onClose: () => void;
  onCreateNew: () => Promise<void> | void;
  onOneTime: () => Promise<void> | void;
  onDismiss: () => Promise<void> | void;
  onAlreadyTracked: (renewalId: string) => Promise<void> | void;
}

export default function DetectedSuggestionDecisionDialog({
  suggestion,
  renewals,
  intent = "review",
  saving = false,
  error,
  onClose,
  onCreateNew,
  onOneTime,
  onDismiss,
  onAlreadyTracked,
}: Props) {
  const activeRenewals = renewals.filter((renewal) => renewal.id && renewalAllowsFutureMatching(renewal));
  const recommendedRenewalId = String(suggestion.relationshipReview?.renewalId || "").trim();
  const hasRecommendedRenewal = Boolean(recommendedRenewalId) && activeRenewals.some((renewal) => String(renewal.id) === recommendedRenewalId);
  const [selectedRenewalId, setSelectedRenewalId] = useState(hasRecommendedRenewal ? recommendedRenewalId : "");
  const [alreadyTrackedOpen, setAlreadyTrackedOpen] = useState(hasRecommendedRenewal);
  const selectedRenewalIsAvailable = Boolean(selectedRenewalId) &&
    activeRenewals.some((renewal) => String(renewal.id) === selectedRenewalId);
  useEffect(() => {
    setSelectedRenewalId(hasRecommendedRenewal ? recommendedRenewalId : "");
    setAlreadyTrackedOpen(hasRecommendedRenewal);
  }, [hasRecommendedRenewal, intent, recommendedRenewalId, suggestion.id]);
  useEffect(() => {
    if (selectedRenewalId && !selectedRenewalIsAvailable) setSelectedRenewalId("");
  }, [selectedRenewalId, selectedRenewalIsAvailable]);
  const decisionPromptId = useId();
  const existingPanelId = useId();
  const presentation = getDetectedSuggestionPresentation(suggestion);
  const evidenceCount = suggestion.occurrenceCount || suggestion.transactionIds?.length || 0;
  const recurrenceChoice = (
    <button type="button" disabled={saving} className="detected-decision__option" onClick={() => { void onOneTime(); }}>
      <span className="detected-decision__icon" aria-hidden="true"><Clock size={18} /></span>
      <span>
        <strong>{intent === "review" ? "Not recurring" : "One-time charge"}</strong>
        <small>{intent === "review" ? "Keep this billing lane out of recurring suggestions." : "Remember this billing lane is not recurring."}</small>
      </span>
    </button>
  );

  return (
    <ManualEntryDialog
      open
      onClose={onClose}
      eyebrow="Suggestion review"
      title={`Review ${suggestion.name}`}
      description="Nothing changes until you choose."
      accent={T.accent.primary}
    >
      <div className="detected-decision">
        <div className="detected-decision__summary">
          <span aria-hidden="true">
            <BrandMark
              identifier={suggestion.merchantKey || suggestion.name}
              fallback={suggestion.name}
              kind="merchant"
              size="md"
              allowBrandGlyphs={false}
              genericFallbackMode="bill"
            />
          </span>
          <div>
            <strong>{suggestion.name}</strong>
            <span>{presentation.tierLabel} · {evidenceCount} posted charge{evidenceCount === 1 ? "" : "s"}</span>
          </div>
        </div>

        <p id={decisionPromptId} className="detected-decision__prompt">What best describes these charges?</p>

        <div className="detected-decision__choices" role="group" aria-labelledby={decisionPromptId}>
          {intent === "review" ? (
            <button type="button" disabled={saving} className="detected-decision__option" onClick={() => { void onCreateNew(); }}>
              <span className="detected-decision__icon" aria-hidden="true"><Plus size={18} /></span>
              <span><strong>Track as new expense</strong><small>Review the details, then add and link these charges.</small></span>
            </button>
          ) : null}

          {intent === "not_recurring" ? recurrenceChoice : null}

          <div className="detected-decision__existing">
            <button
              type="button"
              disabled={saving}
              className="detected-decision__option detected-decision__option--disclosure"
              aria-expanded={alreadyTrackedOpen}
              aria-controls={existingPanelId}
              onClick={() => setAlreadyTrackedOpen((open) => !open)}
            >
              <span className="detected-decision__icon" aria-hidden="true"><Link2 size={18} /></span>
              <span><strong>Already tracked</strong><small>Link these charges to an expense you manage.</small></span>
              <ChevronDown className="detected-decision__chevron" size={17} aria-hidden="true" />
            </button>
            {alreadyTrackedOpen ? (
              <div id={existingPanelId} className="detected-decision__existing-panel">
                <label>
                  Select an existing expense
                  <select
                    value={selectedRenewalId}
                    disabled={saving}
                    onChange={(event) => setSelectedRenewalId(event.target.value)}
                  >
                    <option value="">Choose an expense</option>
                    {activeRenewals.map((renewal) => <option key={String(renewal.id)} value={String(renewal.id)}>{renewal.name}</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={saving || !selectedRenewalIsAvailable}
                  onClick={() => {
                    if (selectedRenewalIsAvailable) void onAlreadyTracked(selectedRenewalId);
                  }}
                  className="detected-decision__link"
                >
                  Link {evidenceCount || "reviewed"} charge{evidenceCount === 1 ? "" : "s"}
                </button>
              </div>
            ) : null}
          </div>

          {intent === "review" ? recurrenceChoice : null}

          <button type="button" disabled={saving} className="detected-decision__option" onClick={() => { void onDismiss(); }}>
            <span className="detected-decision__icon" aria-hidden="true"><EyeOff size={18} /></span>
            <span><strong>Dismiss for now</strong><small>Show it again only when materially new evidence appears.</small></span>
          </button>
        </div>
        {error ? <div role="alert" aria-live="polite" className="detected-decision__error">{error} Your choice is still here.</div> : null}
      </div>
    </ManualEntryDialog>
  );
}
