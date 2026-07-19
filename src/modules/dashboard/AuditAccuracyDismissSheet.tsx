import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { Clock, EyeOff, X } from "../icons.js";

interface AuditAccuracyDismissSheetProps {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  onRemindLater: () => void;
  onNeverShowAgain: () => void;
}

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export default function AuditAccuracyDismissSheet({
  open,
  busy = false,
  onClose,
  onRemindLater,
  onNeverShowAgain,
}: AuditAccuracyDismissSheetProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusHandle = window.setTimeout(() => {
      dialogRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!busy) onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusHandle);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [busy, open]);

  if (!open || typeof document === "undefined") return null;

  const optionStyle = {
    width: "100%",
    minHeight: 54,
    borderRadius: 14,
    border: `1px solid ${T.border.default}`,
    background: T.bg.surface,
    color: T.text.primary,
    padding: "11px 13px",
    display: "grid",
    gridTemplateColumns: "34px minmax(0, 1fr)",
    alignItems: "center",
    gap: 11,
    textAlign: "left" as const,
    cursor: busy ? "wait" : "pointer",
    opacity: busy ? 0.64 : 1,
  };

  return createPortal(
    <div
      role="presentation"
      data-audit-accuracy-dismiss-overlay="true"
      onMouseDown={(event) => {
        if (!busy && event.target === event.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100002,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "max(20px, env(safe-area-inset-top)) 16px max(20px, env(safe-area-inset-bottom))",
        background: "rgba(2, 5, 14, 0.72)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        animation: "fadeIn .16s ease both",
      }}
    >
      <style>{`
        @keyframes auditAccuracyDialogIn {
          from { opacity: 0; transform: translateY(8px) scale(0.97); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Audit Accuracy Display Options"
        tabIndex={-1}
        style={{
          width: "min(100%, 400px)",
          maxHeight: "min(82dvh, 560px)",
          overflowY: "auto",
          borderRadius: 18,
          border: `1px solid ${T.accent.primary}32`,
          outline: "none",
          background: `linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
          boxShadow: "0 28px 90px rgba(0,0,0,0.54), inset 0 1px 0 rgba(255,255,255,0.04)",
          padding: 16,
          animation: "auditAccuracyDialogIn .2s cubic-bezier(0.22,1,0.36,1) both",
        }}
      >
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 38px", alignItems: "start", gap: 10, marginBottom: 13 }}>
          <div>
            <div style={{ color: T.text.primary, fontSize: 17, fontWeight: 900, lineHeight: 1.2 }}>Audit Accuracy Suggestions</div>
            <div style={{ color: T.text.secondary, fontSize: 12, lineHeight: 1.45, marginTop: 4 }}>
              Choose when this optional checklist should return.
            </div>
          </div>
          <button
            type="button"
            aria-label="Close Audit Accuracy Options"
            disabled={busy}
            onClick={onClose}
            style={{ width: 38, height: 38, borderRadius: 10, border: "none", background: T.bg.surface, color: T.text.secondary, display: "grid", placeItems: "center", cursor: busy ? "wait" : "pointer" }}
          >
            <X size={17} />
          </button>
        </div>

        <div style={{ display: "grid", gap: 9 }}>
          <button type="button" disabled={busy} onClick={onRemindLater} style={optionStyle}>
            <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 11, display: "grid", placeItems: "center", background: T.accent.primaryDim, color: T.accent.primary }}>
              <Clock size={16} strokeWidth={2.3} />
            </span>
            <span>
              <span style={{ display: "block", fontSize: 13, fontWeight: 850 }}>Remind Me Later</span>
              <span style={{ display: "block", marginTop: 2, color: T.text.dim, fontSize: 11 }}>Hide for seven days</span>
            </span>
          </button>
          <button type="button" disabled={busy} onClick={onNeverShowAgain} style={optionStyle}>
            <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 11, display: "grid", placeItems: "center", background: T.bg.elevated, color: T.text.secondary }}>
              <EyeOff size={16} strokeWidth={2.3} />
            </span>
            <span>
              <span style={{ display: "block", fontSize: 13, fontWeight: 850 }}>Never Show Again</span>
              <span style={{ display: "block", marginTop: 2, color: T.text.dim, fontSize: 11 }}>Keep the checklist hidden on this device</span>
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
