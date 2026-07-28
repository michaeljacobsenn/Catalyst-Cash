import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Button } from "../../components/Button.js";
import { useDialogFocus } from "../../hooks/useDialogFocus.js";
import { AlertCircle } from "../../icons.js";

interface Props {
  id: string;
  tone: "danger" | "warning";
  title: ReactNode;
  description: ReactNode;
  cancelLabel: string;
  confirmLabel: string;
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function RenewalLedgerDecisionDialog({
  id,
  tone,
  title,
  description,
  cancelLabel,
  confirmLabel,
  saving,
  onCancel,
  onConfirm,
}: Props) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useDialogFocus<HTMLDivElement>({
    open: true,
    onClose: onCancel,
    initialFocusRef: cancelRef,
    stopEscapePropagation: true,
  });

  useEffect(() => {
    const parentDialog = document.querySelector<HTMLElement>('[data-manual-entry-dialog="true"]');
    const previousAriaHidden = parentDialog?.getAttribute("aria-hidden");
    const previouslyInert = parentDialog?.hasAttribute("inert") || false;

    parentDialog?.setAttribute("aria-hidden", "true");
    parentDialog?.setAttribute("inert", "");
    return () => {
      if (previousAriaHidden == null) parentDialog?.removeAttribute("aria-hidden");
      else parentDialog?.setAttribute("aria-hidden", previousAriaHidden);
      if (!previouslyInert) parentDialog?.removeAttribute("inert");
    };
  }, []);

  const dialog = (
    <div
      className="renewal-ledger-decision__backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        className={`renewal-ledger-decision renewal-ledger-decision--${tone}`}
        data-dialog-surface="dialog"
      >
        <span className="renewal-ledger-decision__icon" aria-hidden="true">
          <AlertCircle size={20} />
        </span>
        <div className="renewal-ledger-decision__copy">
          <strong id={`${id}-title`}>{title}</strong>
          <p id={`${id}-description`}>{description}</p>
        </div>
        <div className="renewal-ledger-decision__actions">
          <Button ref={cancelRef} variant="secondary" size="medium" disabled={saving} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "destructive" : "primary"}
            size="medium"
            loading={saving}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );

  return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}
