import { useState } from "react";

import RenewalLedgerDecisionDialog from "./RenewalLedgerDecisionDialog.js";

interface Props {
  hasUnsavedChanges: boolean;
  onViewLedger: () => void;
}

export default function RenewalLedgerViewAction({ hasUnsavedChanges, onViewLedger }: Props) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  return (
    <>
      <button
        type="button"
        className="renewal-ledger-summary__action"
        onClick={() => {
          if (hasUnsavedChanges) setConfirmDiscard(true);
          else onViewLedger();
        }}
      >
        View in Ledger
      </button>
      {confirmDiscard ? (
        <RenewalLedgerDecisionDialog
          id="view-ledger-with-unsaved-links"
          tone="warning"
          title="Leave without saving these link changes?"
          description="Your staged Ledger link changes will be discarded before opening the filtered Ledger view."
          cancelLabel="Keep reviewing"
          confirmLabel="Discard and view Ledger"
          saving={false}
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            onViewLedger();
          }}
        />
      ) : null}
    </>
  );
}
