import { T } from "../../constants.js";
import { Gift } from "../../icons";

interface LoyaltyNotificationPreviewProps {
  title: string;
  body: string;
  onClose: () => void;
}

export default function LoyaltyNotificationPreview({ title, body, onClose }: LoyaltyNotificationPreviewProps) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      onClick={onClose}
      style={{
        position: "fixed",
        top: "calc(env(safe-area-inset-top, 44px) + 8px)",
        left: 12,
        right: 12,
        zIndex: 9999,
        display: "flex",
        gap: 12,
        alignItems: "center",
        padding: "14px 16px",
        borderRadius: 20,
        border: `1px solid ${T.border.subtle}`,
        background: T.bg.card,
        boxShadow: T.shadow.elevated,
        cursor: "pointer",
      }}
    >
      <div style={{ color: T.accent.primary, flexShrink: 0 }}><Gift size={24} /></div>
      <div style={{ minWidth: 0 }}>
        <div style={{ color: T.text.primary, fontWeight: 900 }}>{title}</div>
        <div style={{ color: T.text.secondary, fontSize: 12, lineHeight: 1.4 }}>{body}</div>
      </div>
    </div>
  );
}
