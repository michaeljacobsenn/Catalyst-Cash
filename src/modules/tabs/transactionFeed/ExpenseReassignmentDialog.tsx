import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface ExpenseReassignmentDialogProps {
  currentName: string;
  targetName: string;
  onCancel: () => void;
  onConfirm: () => void;
}

const FOCUSABLE_SELECTOR = "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

export default function ExpenseReassignmentDialog({
  currentName,
  targetName,
  onCancel,
  onConfirm,
}: ExpenseReassignmentDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const background = document.querySelector<HTMLElement>(".txn-transaction-review-drawer");
    const previousAriaHidden = background?.getAttribute("aria-hidden");
    const previouslyInert = background?.hasAttribute("inert") || false;

    cancelRef.current?.focus();
    background?.setAttribute("aria-hidden", "true");
    background?.setAttribute("inert", "");

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) || [])];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (previousAriaHidden == null) background?.removeAttribute("aria-hidden");
      else background?.setAttribute("aria-hidden", previousAriaHidden);
      if (!previouslyInert) background?.removeAttribute("inert");
      previousFocus?.focus();
    };
  }, [onCancel]);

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
      >
        <strong id="move-expense-link-title">Move this charge from {currentName} to {targetName}?</strong>
        <p id="move-expense-link-description">{currentName} will keep its other linked charges. This change takes effect only after you save.</p>
        <div>
          <button ref={cancelRef} type="button" className="txn-transaction-review-cancel" onClick={onCancel}>Cancel</button>
          <button type="button" className="txn-transaction-review-save" onClick={onConfirm}>Move charge</button>
        </div>
      </div>
    </div>
  );

  return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}
