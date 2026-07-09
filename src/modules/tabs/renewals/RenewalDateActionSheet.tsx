import type { Renewal } from "../../../types/index.js";

import { Button } from "../../components/Button.js";
import { T } from "../../constants.js";
import DatePickerField from "../../DatePickerField.js";
import { formatRenewalDueDate } from "./display";

type RenewalDateActionMode = "restore" | "pause";

interface RenewalDateActionSheetProps {
  mode: RenewalDateActionMode;
  renewal: Pick<Renewal, "name" | "nextDue">;
  dateValue: string;
  previewDate?: string;
  onDateChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function RenewalDateActionSheet({
  mode,
  renewal,
  dateValue,
  previewDate,
  onDateChange,
  onCancel,
  onConfirm,
}: RenewalDateActionSheetProps) {
  const isRestore = mode === "restore";
  const title = isRestore ? "Restore expense" : "Pause expense";
  const fieldLabel = isRestore ? "Restart date" : "Resume date";
  const confirmLabel = isRestore ? "Restore" : "Pause";
  const previewLabel = isRestore ? "Next charge" : "Resumes";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0, 0, 0, 0.42)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        padding: T.spacing.md,
      }}
      onClick={onCancel}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        style={{
          width: "min(440px, 100%)",
          borderRadius: 8,
          border: `1px solid ${T.border.default}`,
          background: T.bg.card,
          boxShadow: T.shadow.card,
          padding: T.spacing.lg,
          display: "grid",
          gap: T.spacing.md,
        }}
      >
        <div style={{ display: "grid", gap: 4 }}>
          <div style={{ color: T.text.primary, fontSize: T.type.lg.fontSize, fontWeight: 900 }}>{title}</div>
          <div style={{ color: T.text.secondary, fontSize: T.type.sm.fontSize, lineHeight: T.type.sm.lineHeight }}>
            {renewal.name || "Tracked expense"}
          </div>
        </div>
        <label style={{ display: "grid", gap: T.spacing.xs }}>
          <span style={{ color: T.text.dim, fontSize: T.type.xs.fontSize, fontWeight: 850 }}>{fieldLabel}</span>
          <DatePickerField
            value={dateValue}
            onChange={onDateChange}
            placeholder="Select date"
            ariaLabel={fieldLabel}
            title={fieldLabel}
            style={{
              border: `1px solid ${T.border.default}`,
              borderRadius: 6,
              background: T.bg.surface,
              color: dateValue ? T.text.primary : T.text.muted,
              padding: "10px 12px",
              minHeight: 42,
              fontFamily: T.font.sans,
              fontWeight: 750,
            }}
          />
        </label>
        {previewDate ? (
          <div style={{ color: T.text.secondary, fontSize: T.type.xs.fontSize, fontWeight: 800 }}>
            {previewLabel}: {formatRenewalDueDate(previewDate)}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: T.spacing.sm }}>
          <Button variant="secondary" size="small" onClick={onCancel}>Cancel</Button>
          <Button variant="primary" size="small" onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}
