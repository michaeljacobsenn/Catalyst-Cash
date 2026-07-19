import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Button } from "../../components/Button.js";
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

const FOCUSABLE_SELECTOR = "button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex='-1'])";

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
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const parentDialog = document.querySelector<HTMLElement>('[data-manual-entry-dialog="true"]');
    const previousAriaHidden = parentDialog?.getAttribute("aria-hidden");
    const previouslyInert = parentDialog?.hasAttribute("inert") || false;

    parentDialog?.setAttribute("aria-hidden", "true");
    parentDialog?.setAttribute("inert", "");
    cancelRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) || [])];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        event.stopImmediatePropagation();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        event.stopImmediatePropagation();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      if (previousAriaHidden == null) parentDialog?.removeAttribute("aria-hidden");
      else parentDialog?.setAttribute("aria-hidden", previousAriaHidden);
      if (!previouslyInert) parentDialog?.removeAttribute("inert");
      previousFocus?.focus();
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
