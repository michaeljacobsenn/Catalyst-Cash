import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { useDialogFocus } from "../../hooks/useDialogFocus.js";

interface ExpenseReassignmentDialogProps {
  currentName: string;
  targetName: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function ExpenseReassignmentDialog({
  currentName,
  targetName,
  onCancel,
  onConfirm,
}: ExpenseReassignmentDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useDialogFocus<HTMLDivElement>({
    open: true,
    onClose: onCancel,
    initialFocusRef: cancelRef,
    stopEscapePropagation: true,
  });

  useEffect(() => {
    const background = document.querySelector<HTMLElement>(".txn-transaction-review-drawer");
    const previousAriaHidden = background?.getAttribute("aria-hidden");
    const previouslyInert = background?.hasAttribute("inert") || false;

    background?.setAttribute("aria-hidden", "true");
    background?.setAttribute("inert", "");

    return () => {
      if (previousAriaHidden == null) background?.removeAttribute("aria-hidden");
      else background?.setAttribute("aria-hidden", previousAriaHidden);
      if (!previouslyInert) background?.removeAttribute("inert");
    };
  }, []);

  const dialog = (
    <div className="txn-expense-link-confirm-backdrop">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="move-expense-link-title"
        aria-describedby="move-expense-link-description"
        className="txn-expense-link-confirm"
        data-expense-reassignment-dialog="true"
        data-dialog-surface="dialog"
      >
        <strong id="move-expense-link-title">Move this charge from {currentName} to {targetName}?</strong>
        <p id="move-expense-link-description">{currentName} will keep its other linked charges. This change takes effect only after you save.</p>
        <div>
          <button ref={cancelRef} type="button" className="txn-transaction-review-cancel" data-ui-control="button" onClick={onCancel}>Cancel</button>
          <button type="button" className="txn-transaction-review-save" data-ui-control="button" onClick={onConfirm}>Move charge</button>
        </div>
      </div>
    </div>
  );

  return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}
