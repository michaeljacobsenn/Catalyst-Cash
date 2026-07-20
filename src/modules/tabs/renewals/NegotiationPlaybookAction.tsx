import { T } from "../../constants.js";

interface NegotiationPlaybookActionProps {
  onClick: () => void;
}

export default function NegotiationPlaybookAction({ onClick }: NegotiationPlaybookActionProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        minHeight: 28,
        padding: "0 4px",
        border: 0,
        borderRadius: 0,
        background: "transparent",
        color: T.accent.primary,
        font: "inherit",
        fontSize: 11,
        fontWeight: 900,
        cursor: "pointer",
        display: "inline-flex",
        alignItems: "center",
        margin: 0,
        lineHeight: 1,
        whiteSpace: "nowrap",
      }}
    >
      Negotiation playbook
    </button>
  );
}
