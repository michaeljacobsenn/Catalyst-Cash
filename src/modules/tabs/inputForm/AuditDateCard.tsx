import DatePickerField from "../../DatePickerField.js";
import { T } from "../../constants.js";
import { Card, Label } from "../../ui.js";

function formatAuditDateDisplay(value: string): string {
  if (!value) return "";
  const parsed = new Date(`${value}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

interface AuditDateCardProps {
  value: string;
  onChange: (value: string) => void;
}

export function AuditDateCard({ value, onChange }: AuditDateCardProps) {
  const display = formatAuditDateDisplay(value);
  return (
    <Card
      className="hover-card"
      variant="glass"
      style={{ marginBottom: 8, position: "relative", overflow: "hidden" }}
    >
      <div
        style={{
          position: "absolute",
          right: -8,
          top: -12,
          width: 44,
          height: 44,
          background: T.accent.primary,
          filter: "blur(28px)",
          opacity: 0.06,
          borderRadius: "50%",
          pointerEvents: "none",
        }}
      />
      <Label style={{ fontWeight: 800 }}>Date</Label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8 }}>
        <DatePickerField
          ariaLabel="Audit date"
          value={value}
          onChange={onChange}
          placeholder="Select date"
          title="Select audit date"
        />
        {display ? (
          <div style={{ fontSize: 11, color: T.text.dim, textAlign: "center" }}>
            {display}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
