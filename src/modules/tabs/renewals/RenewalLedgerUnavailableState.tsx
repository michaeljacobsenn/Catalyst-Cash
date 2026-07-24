import { AlertCircle } from "../../icons.js";

interface Props {
  title?: string;
  description?: string;
}

export default function RenewalLedgerUnavailableState({
  title = "Ledger Tracking Controls Are Unavailable",
  description = "Catalyst could not read your saved Ledger relationships safely, so nothing can be changed right now. Your existing links are untouched; try again after the app refreshes.",
}: Props) {
  return (
    <div className="renewal-ledger-unavailable" role="status" aria-live="polite">
      <AlertCircle size={20} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
    </div>
  );
}
