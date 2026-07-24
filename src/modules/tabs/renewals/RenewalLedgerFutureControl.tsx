import { useId } from "react";

import type { FutureMatchingStatus } from "../../renewalLedgerLinks/futureMatching.js";

interface Props {
  checked: boolean;
  status: FutureMatchingStatus;
  scheduledStartDate?: string | undefined;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

function statusHint(status: FutureMatchingStatus, checked: boolean, scheduledStartDate?: string) {
  if (status === "paused") {
    return "Paused while this expense is not active. Matching resumes automatically when it restarts with a new due date.";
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
  disabled = false,
  onChange,
}: Props) {
  const hintId = useId();
  return (
    <section className="renewal-ledger-future" aria-label="Future matching">
      <label className="renewal-ledger-future__control">
        <span className="renewal-ledger-future__copy">
          <strong>
            Automatically link future matching charges
            <span className={`renewal-ledger-future__state renewal-ledger-future__state--${checked ? "on" : "off"}`}>
              {checked ? status === "scheduled" ? "Scheduled" : status === "paused" ? "Paused" : "On" : "Off"}
            </span>
          </strong>
          <span id={hintId}>{statusHint(status, checked, scheduledStartDate)}</span>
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
