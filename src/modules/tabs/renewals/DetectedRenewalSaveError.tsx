import { T } from "../../constants.js";
import { AlertCircle } from "../../icons.js";

interface Props {
  message: string;
}

export default function DetectedRenewalSaveError({ message }: Props) {
  return (
    <div
      role="alert"
      aria-live="polite"
      style={{
        display: "grid",
        gridTemplateColumns: "28px minmax(0, 1fr)",
        gap: 10,
        alignItems: "start",
        padding: "10px 12px",
        border: `1px solid ${T.status.danger}`,
        borderRadius: 12,
        background: "rgba(127, 29, 29, 0.16)",
        color: T.text.primary,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 28,
          height: 28,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 9,
          background: "rgba(251, 113, 133, 0.12)",
          color: T.status.danger,
        }}
      >
        <AlertCircle size={16} />
      </span>
      <span style={{ minWidth: 0 }}>
        <strong style={{ display: "block", fontSize: 13 }}>Couldn&apos;t add this expense</strong>
        <span style={{ display: "block", marginTop: 3, color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>
          {message} Your edits are still here. Try saving again.
        </span>
      </span>
    </div>
  );
}
