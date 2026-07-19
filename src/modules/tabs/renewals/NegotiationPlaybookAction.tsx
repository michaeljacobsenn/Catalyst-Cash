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
        minHeight: 32,
        padding: "0 2px",
        border: 0,
        borderRadius: 0,
        background: "transparent",
        color: T.accent.primary,
        font: "inherit",
        fontSize: 11,
        fontWeight: 900,
        cursor: "pointer",
        display: "block",
        marginTop: 2,
        justifySelf: "start",
      }}
    >
      Negotiation playbook
    </button>
  );
}
