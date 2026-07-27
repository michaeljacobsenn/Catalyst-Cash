import { useId, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import { Button } from "../components/Button.js";
import { useDialogFocus } from "../hooks/useDialogFocus.js";
import { ArrowLeft, Sparkles, X } from "../icons";

export interface ManualEntryDialogProps {
  children: ReactNode;
  open: boolean;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  accent?: string;
  ariaLabel?: string;
  closeLabel?: string;
  contentStyle?: CSSProperties;
  scope?: "manual" | "rewards";
}

export default function ManualEntryDialog({
  children,
  open,
  onClose,
  onBack,
  backLabel = "Back",
  title,
  description,
  eyebrow = "Entry workspace",
  accent = T.accent.primary,
  ariaLabel,
  closeLabel = "Close editor",
  contentStyle,
  scope = "manual",
}: ManualEntryDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useDialogFocus<HTMLDivElement>({ open, onClose });

  if (!open || typeof document === "undefined") return null;
  const rewardScope = scope === "rewards";

  return createPortal(
    <div
      role="presentation"
      data-manual-entry-overlay="true"
      {...(rewardScope ? { "data-rewards-entry-overlay": "true" } : {})}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100002,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "max(8px, env(safe-area-inset-top)) 10px max(8px, env(safe-area-inset-bottom))",
        background: "rgba(2, 5, 14, 0.76)",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
        animation: "sheetFadeIn .18s ease both",
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel || (typeof title === "string" ? title : "Entry editor")}
        aria-labelledby={ariaLabel ? undefined : titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        data-manual-entry-dialog="true"
        data-dialog-surface="dialog"
        {...(rewardScope ? { "data-rewards-entry-sheet": "true" } : {})}
        style={{
          width: "min(100%, 720px)",
          maxHeight: "min(92dvh, 880px)",
          overflow: "hidden",
          display: "grid",
          gridTemplateRows: "auto minmax(0, 1fr)",
          borderRadius: 24,
          border: `1px solid ${accent}38`,
          outline: "none",
          background: `radial-gradient(circle at 100% 0%, ${accent}14, transparent 34%), linear-gradient(180deg, ${T.bg.elevated}, ${T.bg.card})`,
          boxShadow: "0 28px 90px rgba(0,0,0,0.54), inset 0 1px 0 rgba(255,255,255,0.04)",
          animation: "sheetSlideUp .28s cubic-bezier(0.22,1,0.36,1) both",
        }}
      >
        <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr) auto", alignItems: "start", gap: 11, padding: "16px 16px 14px", borderBottom: `1px solid ${T.border.subtle}` }}>
          {onBack ? (
            <Button
              variant="icon"
              size="small"
              data-popup-back="true"
              aria-label={backLabel}
              onClick={onBack}
              icon={<ArrowLeft size={16} strokeWidth={2.2} />}
              style={{ borderColor: `${accent}2C`, background: `${accent}0E`, color: accent }}
            />
          ) : (
            <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 12, display: "grid", placeItems: "center", color: accent, border: `1px solid ${accent}32`, background: `${accent}12` }}>
              <Sparkles size={15} strokeWidth={2.2} />
            </span>
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ color: accent, fontFamily: T.font.mono, fontSize: 9, fontWeight: 900, letterSpacing: "0.11em", textTransform: "uppercase", marginBottom: 3 }}>{eyebrow}</div>
            <div id={titleId} style={{ color: T.text.primary, fontSize: 17, fontWeight: 900, lineHeight: 1.16, letterSpacing: "-0.018em" }}>{title}</div>
            {description ? <div id={descriptionId} style={{ color: T.text.secondary, fontSize: 11.5, fontWeight: 600, lineHeight: 1.42, marginTop: 4, maxWidth: 560 }}>{description}</div> : null}
          </div>
          <Button
            variant="icon"
            size="small"
            aria-label={closeLabel}
            onClick={onClose}
            icon={<X size={16} />}
            style={{ margin: -5, border: "none", background: "transparent" }}
          />
        </div>
        <div
          data-manual-entry-dialog-scroll="true"
          {...(rewardScope ? { "data-rewards-entry-sheet-scroll": "true" } : {})}
          style={{ width: "100%", minWidth: 0, maxWidth: "100%", minHeight: 0, overflowX: "hidden", overflowY: "auto", overscrollBehavior: "contain", WebkitOverflowScrolling: "touch", display: "grid", alignContent: "start", gap: 14, padding: "14px 16px max(18px, env(safe-area-inset-bottom))", ...contentStyle }}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
