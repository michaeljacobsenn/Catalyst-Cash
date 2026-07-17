import { useState } from "react";

import type { Renewal } from "../../../types/index.js";
import { T } from "../../constants.js";
import type { DetectedRenewalSuggestion } from "../../renewalLedgerLinks/types.js";
import ManualEntryDialog from "../../portfolio/ManualEntryDialog.js";

interface Props {
  suggestion: DetectedRenewalSuggestion;
  renewals: Renewal[];
  saving?: boolean;
  error?: string | null;
  onClose: () => void;
  onOneTime: () => Promise<void> | void;
  onDismiss: () => Promise<void> | void;
  onAlreadyTracked: (renewalId: string) => Promise<void> | void;
}

export default function DetectedSuggestionDecisionDialog({
  suggestion,
  renewals,
  saving = false,
  error,
  onClose,
  onOneTime,
  onDismiss,
  onAlreadyTracked,
}: Props) {
  const [selectedRenewalId, setSelectedRenewalId] = useState("");
  const activeRenewals = renewals.filter((renewal) => !renewal.isCancelled && !renewal.archivedAt && renewal.id);
  const actionStyle = {
    minHeight: 44,
    width: "100%",
    border: `1px solid ${T.border.default}`,
    background: T.bg.elevated,
    color: T.text.primary,
    textAlign: "left" as const,
    padding: "10px 12px",
    cursor: saving ? "wait" : "pointer",
  };

  return (
    <ManualEntryDialog
      open
      onClose={onClose}
      eyebrow="Suggestion review"
      title={`Why isn't ${suggestion.name} recurring?`}
      description="Your decision takes priority over automatic matching."
      accent={T.accent.primary}
    >
      <div style={{ display: "grid", gap: 10 }}>
        <button type="button" disabled={saving} style={actionStyle} onClick={() => { void onOneTime(); }}>
          <strong>One-time charge</strong>
          <span style={{ display: "block", marginTop: 3, color: T.text.secondary, fontSize: 12 }}>Exclude this series lane.</span>
        </button>
        <fieldset style={{ margin: 0, padding: 12, border: `1px solid ${T.border.default}` }}>
          <legend style={{ color: T.text.primary, fontWeight: 800 }}>Already tracked</legend>
          <label style={{ display: "grid", gap: 6, color: T.text.secondary }}>
            Select an existing expense
            <select
              value={selectedRenewalId}
              disabled={saving}
              onChange={(event) => setSelectedRenewalId(event.target.value)}
              style={{ minHeight: 44, background: T.bg.base, color: T.text.primary, border: `1px solid ${T.border.default}`, padding: "0 10px" }}
            >
              <option value="">Choose an expense</option>
              {activeRenewals.map((renewal) => <option key={renewal.id} value={renewal.id}>{renewal.name}</option>)}
            </select>
          </label>
          <button
            type="button"
            disabled={saving || !selectedRenewalId}
            onClick={() => { void onAlreadyTracked(selectedRenewalId); }}
            style={{ ...actionStyle, marginTop: 10, color: selectedRenewalId ? T.accent.primary : T.text.muted }}
          >
            Link posted charges to selected expense
          </button>
        </fieldset>
        <button type="button" disabled={saving} style={actionStyle} onClick={() => { void onDismiss(); }}>
          <strong>Dismiss for now</strong>
          <span style={{ display: "block", marginTop: 3, color: T.text.secondary, fontSize: 12 }}>Show it again only when materially new evidence appears.</span>
        </button>
        {error ? <div role="alert" style={{ color: T.status.danger }}>{error}</div> : null}
      </div>
    </ManualEntryDialog>
  );
}
