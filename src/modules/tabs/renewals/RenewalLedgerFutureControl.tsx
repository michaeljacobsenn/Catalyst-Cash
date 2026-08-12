import { useId } from "react";

import type { FutureMatchingStatus } from "../../renewalLedgerLinks/futureMatching.js";

interface Props {
  checked: boolean;
  status: FutureMatchingStatus;
  scheduledStartDate?: string | undefined;
  warning?: string | null;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

function statusHint(status: FutureMatchingStatus, checked: boolean, scheduledStartDate?: string) {
  if (status === "paused") {
    return "Paused while this expense is not active. Matching resumes automatically when it restarts with a new due date.";
  }
  if (status === "review") {
    return "The saved merchant, payment source, or schedule changed. New charges wait for review.";
  }
  if (status === "scheduled" && scheduledStartDate) {
    return `Starts ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${scheduledStartDate}T12:00:00Z`))}.`;
  }
  if (!checked) {
    return "New charges will only be suggested for your review.";
  }
  return "Same merchant, payment source, and billing pattern. Anything uncertain will require review.";
}

export default function RenewalLedgerFutureControl({
  checked,
  status,
  scheduledStartDate,
  warning = null,
  disabled = false,
  onChange,
}: Props) {
  const hintId = useId();
  const needsReview = checked && (status === "review" || Boolean(warning));
  const stateLabel = !checked
    ? "Off"
    : needsReview
      ? "Review"
      : status === "scheduled"
        ? "Scheduled"
        : status === "paused"
          ? "Paused"
          : "On";
  return (
    <section className="renewal-ledger-future" aria-label="Future matching">
      <label className="renewal-ledger-future__control">
        <span className="renewal-ledger-future__copy">
          <strong>
            <span className="renewal-ledger-future__title">Automatically link future charges</span>
            <span className={`renewal-ledger-future__state renewal-ledger-future__state--${needsReview ? "review" : checked ? "on" : "off"}`}>
              {stateLabel}
            </span>
          </strong>
          <span id={hintId} className={warning ? "renewal-ledger-future__warning" : undefined} role={warning ? "alert" : undefined}>
            {warning || statusHint(status, checked, scheduledStartDate)}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="renewal-ledger-future__switch" aria-hidden="true" />
      </label>
    </section>
  );
}
