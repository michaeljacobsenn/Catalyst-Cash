import { useId } from "react";

import type { ExpectedChargeReviewCandidate } from "../../renewalLedgerLinks/expectedChargeReview.js";
import BrandMark from "../../components/BrandMark.js";
import { T } from "../../constants.js";
import { BadgeCheck, CalendarClock, Clock, ReceiptText, X } from "../../icons.js";
import ManualEntryDialog from "../../portfolio/ManualEntryDialog.js";
import { formatLongRenewalDate } from "./display.js";

import "./DetectedSuggestionDecisionDialog.css";

interface ExpectedChargeReviewDialogProps {
  candidate: ExpectedChargeReviewCandidate;
  saving?: boolean;
  error?: string | null;
  onClose: () => void;
  onCancelled: () => void;
  onPaused: () => void;
  onReviewLedger: () => void;
  onWaived: () => void;
  onStillExpected: () => void;
}

export default function ExpectedChargeReviewDialog({
  candidate,
  saving = false,
  error,
  onClose,
  onCancelled,
  onPaused,
  onReviewLedger,
  onWaived,
  onStillExpected,
}: ExpectedChargeReviewDialogProps) {
  const { renewal, expectedDate } = candidate;
  const formattedDate = formatLongRenewalDate(expectedDate);
  const promptId = useId();
  const options = [
    {
      label: "Still expected",
      detail: "Keep the schedule and check again tomorrow if it still has not posted.",
      icon: <CalendarClock size={18} />,
      onClick: onStillExpected,
    },
    {
      label: "Payment already made",
      detail: "Open Ledger to find or link a renamed, delayed, or differently charged payment.",
      icon: <ReceiptText size={18} />,
      onClick: onReviewLedger,
    },
    {
      label: "Payment was waived",
      detail: "Keep it active and continue from the next cycle.",
      icon: <BadgeCheck size={18} />,
      onClick: onWaived,
    },
    {
      label: "Paused",
      detail: "Choose when this expense should resume.",
      icon: <Clock size={18} />,
      onClick: onPaused,
    },
    {
      label: "Cancelled",
      detail: "Stop future forecasts and move this expense to inactive.",
      icon: <X size={18} />,
      onClick: onCancelled,
    },
  ];

  return (
    <ManualEntryDialog
      open
      onClose={onClose}
      eyebrow="Ledger check"
      title={`Did ${renewal.name} change?`}
      description={`No posted or pending match was found for the expected ${formattedDate} payment. Nothing changes until you choose.`}
      accent={T.status.amber}
      closeLabel="Close expected payment review"
    >
      <div
        className="detected-decision"
        data-expected-charge-review="true"
        aria-busy={saving || undefined}
      >
        <div className="detected-decision__summary">
          <span aria-hidden="true">
            <BrandMark
              identifier={renewal.name}
              fallback={renewal.name}
              kind="merchant"
              size="md"
              allowBrandGlyphs={false}
              genericFallbackMode="bill"
            />
          </span>
          <div>
            <strong>{renewal.name}</strong>
            <span>Automatic Ledger matching is on · expected {formattedDate}</span>
          </div>
        </div>

        <p id={promptId} className="detected-decision__prompt">What happened this cycle?</p>
        <div className="detected-decision__choices" role="group" aria-labelledby={promptId}>
          {options.map((option) => (
            <button
              key={option.label}
              type="button"
              disabled={saving}
              className="detected-decision__option"
              onClick={option.onClick}
            >
              <span className="detected-decision__icon" aria-hidden="true">{option.icon}</span>
              <span>
                <strong>{option.label}</strong>
                <small>{option.detail}</small>
              </span>
            </button>
          ))}
        </div>
        {saving ? (
          <div role="status" aria-live="polite" className="detected-decision__status">
            Saving your update…
          </div>
        ) : null}
        {error ? (
          <div role="alert" aria-live="polite" className="detected-decision__error">
            {error} Nothing changed. Try again.
          </div>
        ) : null}
      </div>
    </ManualEntryDialog>
  );
}
