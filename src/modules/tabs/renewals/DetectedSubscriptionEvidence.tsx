import { useMemo, useState } from "react";

import { Badge } from "../../ui.js";
import { Button } from "../../components/Button.js";
import { T } from "../../constants.js";
import { maskCurrencyText } from "../../privacyDisplay.js";
import type {
  DetectedRenewalSuggestion,
  RenewalLedgerTransaction,
} from "../../renewalLedgerLinks/types.js";
import { transactionAmountCents, transactionDate, transactionId } from "../../renewalLedgerLinks/normalize.js";
import { fmt } from "../../utils.js";
import type { Renewal } from "../../../types/index.js";
import { formatDetectedSuggestionDate, getDetectedSuggestionPresentation } from "./detectedSuggestionPresentation";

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
  const presentation = getDetectedSuggestionPresentation(suggestion);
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
      style={{ border: `1px solid ${T.border.default}`, borderRadius: 16, padding: 14, background: `linear-gradient(145deg, ${T.bg.elevated}, ${T.bg.surface})` }}
    >
      <div id="detected-renewal-evidence-title" style={{ color: T.text.primary, fontWeight: 800 }}>
        {presentation.isManualReview
          ? "Starting with this posted Ledger charge"
          : `Catalyst found ${suggestion.occurrenceCount || suggestion.transactionIds?.length || 0} ${presentation.cadenceLabel.toLowerCase()} charge${(suggestion.occurrenceCount || suggestion.transactionIds?.length || 0) === 1 ? "" : "s"}.`}
      </div>
      <div style={{ marginTop: 7, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 7 }}>
        <Badge variant={presentation.tierTone} size="sm">{presentation.tierLabel}</Badge>
        {!presentation.isManualReview ? <span style={{ color: T.text.secondary, fontSize: 12 }}>{presentation.explanation}</span> : null}
      </div>
      {presentation.isManualReview ? (
        <p style={{ margin: "8px 0 0", color: T.text.secondary, fontSize: 12, lineHeight: 1.45 }}>
          One charge does not establish a schedule. Review the cadence and next due date before saving.
        </p>
      ) : presentation.paymentSourceLabel ? (
        <div style={{ marginTop: 5, color: T.text.dim, fontSize: 12 }}>{presentation.paymentSourceLabel}</div>
      ) : null}
      <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0 }}>
        {visible.map((transaction) => (
          <li key={transactionId(transaction)} style={{ minHeight: 36, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "6px 0", borderBottom: `1px solid ${T.border.subtle}`, color: T.text.secondary }}>
            <span aria-label={transactionDate(transaction)}>{formatDetectedSuggestionDate(transactionDate(transaction), true)}</span>
            <span>{amount(transaction)}</span>
          </li>
        ))}
      </ul>
      {!evidence.length ? (
        <div role="status" style={{ marginTop: 10, color: T.text.secondary, fontSize: 12 }}>
          Evidence is temporarily unavailable. Reconnect Ledger to verify these charges before linking.
        </div>
      ) : null}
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
            <Button type="button" variant="primary" size="medium" disabled={linkingExisting} onClick={onLinkToExisting}>Link to {overlappingRenewal.name}</Button>
            <Button type="button" variant="secondary" size="medium" disabled={linkingExisting} onClick={onCreateSeparate}>Create separate expense</Button>
          </div>
          {linkError ? <div role="alert" style={{ color: T.status.danger }}>{linkError}</div> : null}
        </div>
      ) : null}
    </section>
  );
}
