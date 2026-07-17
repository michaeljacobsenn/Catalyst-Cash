import { useMemo, useState } from "react";

import { T } from "../../constants.js";
import { formatIsoDateMmDdYyyy } from "../../dateDisplay.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import type {
  DetectedRenewalSuggestion,
  RenewalLedgerTransaction,
} from "../../renewalLedgerLinks/types.js";
import { transactionAmountCents, transactionDate, transactionId } from "../../renewalLedgerLinks/normalize.js";
import { fmt } from "../../utils.js";
import type { Renewal } from "../../../types/index.js";

interface Props {
  suggestion: DetectedRenewalSuggestion;
  transactions: RenewalLedgerTransaction[];
  privacyMode: boolean;
  overlappingRenewal?: Renewal | null;
  onLinkToExisting?: () => void;
  onCreateSeparate?: () => void;
  linkingExisting?: boolean;
  linkError?: string | null;
}

export default function DetectedSubscriptionEvidence({ suggestion, transactions, privacyMode, overlappingRenewal, onLinkToExisting, onCreateSeparate, linkingExisting = false, linkError }: Props) {
  const [expanded, setExpanded] = useState(false);
  const evidence = useMemo(() => {
    const ids = new Set(suggestion.transactionIds || []);
    return transactions
      .filter((transaction) => ids.has(transactionId(transaction)))
      .sort((left, right) => transactionDate(right).localeCompare(transactionDate(left)));
  }, [suggestion.transactionIds, transactions]);
  const visible = expanded ? evidence : evidence.slice(0, 3);
  const amount = (transaction: RenewalLedgerTransaction) => {
    const formatted = fmt(transactionAmountCents(transaction) / 100);
    return privacyMode ? maskCurrencyText(formatted) : formatted;
  };

  return (
    <section
      aria-labelledby="detected-renewal-evidence-title"
      style={{ border: `1px solid ${T.border.default}`, padding: 14, background: T.bg.elevated }}
    >
      <div id="detected-renewal-evidence-title" style={{ color: T.text.primary, fontWeight: 800 }}>
        Catalyst found {suggestion.occurrenceCount || suggestion.transactionIds?.length || 0} {suggestion.cadence.replace("variable_", "")} charges.
      </div>
      <div style={{ marginTop: 4, color: T.text.secondary, fontSize: 12 }}>
        {suggestion.matchTier === "strong" ? "Strong match" : suggestion.matchTier === "likely" ? "Likely match" : "Possible match"}
        {suggestion.paymentSource?.label || suggestion.chargedTo ? ` · ${suggestion.paymentSource?.label || suggestion.chargedTo}` : ""}
      </div>
      <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
        {visible.map((transaction) => (
          <li key={transactionId(transaction)} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "6px 0", color: T.text.secondary }}>
            <span>{formatIsoDateMmDdYyyy(transactionDate(transaction), transactionDate(transaction))}</span>
            <span>{amount(transaction)}</span>
          </li>
        ))}
      </ul>
      {evidence.length > 3 ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          style={{ minHeight: 44, border: 0, background: "transparent", color: T.accent.primary, fontWeight: 800, padding: 0 }}
        >
          {expanded ? "Show latest three" : "View all evidence"}
        </button>
      ) : null}
      {overlappingRenewal ? (
        <div style={{ marginTop: 10, borderTop: `1px solid ${T.border.subtle}`, paddingTop: 10 }}>
          <div style={{ color: T.text.secondary, fontSize: 12 }}>This evidence may belong to {overlappingRenewal.name}.</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6 }}>
            <button type="button" disabled={linkingExisting} onClick={onLinkToExisting} style={{ minHeight: 44 }}>Link to {overlappingRenewal.name}</button>
            <button type="button" disabled={linkingExisting} onClick={onCreateSeparate} style={{ minHeight: 44 }}>Create separate expense</button>
          </div>
          {linkError ? <div role="alert" style={{ color: T.status.danger }}>{linkError}</div> : null}
        </div>
      ) : null}
    </section>
  );
}
