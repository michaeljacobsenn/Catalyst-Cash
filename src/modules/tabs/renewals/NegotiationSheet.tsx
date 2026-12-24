import type { AppTab, NavViewState } from "../../contexts/NavigationContext.js";
import { Button } from "../../components/Button.js";
import { DialogSurface } from "../../components/DialogSurface.js";
import { Bot } from "../../icons.js";
import { T } from "../../constants.js";
import { shouldShowGating } from "../../subscription.js";

export interface NegotiationSheetState {
  merchant: string;
  type: string;
  tactic: string;
  amount: number;
  name: string;
}

interface NegotiationSheetProps {
  sheet: NegotiationSheetState | null;
  proEnabled: boolean;
  navTo: (destination: AppTab, state?: NavViewState | null) => void;
  onClose: () => void;
  onShowPaywall: () => void;
}

export default function NegotiationSheet({
  sheet,
  proEnabled,
  navTo,
  onClose,
  onShowPaywall,
}: NegotiationSheetProps) {
  if (!sheet) return null;

  const openPhoneScript = () => {
    if (shouldShowGating() && !proEnabled) {
      onShowPaywall();
      return;
    }

    onClose();
    navTo("chat", {
      negotiateBill: {
        merchant: sheet.merchant,
        amount: sheet.amount,
        tactic: sheet.tactic,
      },
    });
  };

  return (
    <DialogSurface
      open
      variant="sheet"
      onClose={onClose}
      showCloseButton
      title={(
        <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Bot size={17} color={T.accent.primary} aria-hidden="true" />
          <span>{sheet.merchant}</span>
          <span
            style={{
              padding: "3px 8px",
              borderRadius: 999,
              border: `1px solid ${T.accent.primary}30`,
              background: T.accent.primaryDim,
              color: T.accent.primary,
              fontFamily: T.font.sans,
              fontSize: 11,
              fontWeight: 750,
            }}
          >
            {sheet.type}
          </span>
        </span>
      )}
      description={`$${(sheet.amount || 0).toFixed(2)}/mo · Negotiation playbook`}
      surfaceStyle={{ maxHeight: "82dvh" }}
      contentStyle={{ padding: "16px 20px" }}
      footer={(
        <>
          <Button
            variant="primary"
            size="medium"
            icon={<Bot size={16} aria-hidden="true" />}
            onClick={openPhoneScript}
            style={{ width: "100%" }}
          >
            Generate Full AI Phone Script
          </Button>
          <Button variant="secondary" size="medium" onClick={onClose} style={{ width: "100%" }}>
            Got It
          </Button>
        </>
      )}
    >
      <section
        aria-label="Suggested approach"
        style={{
          padding: "14px 16px",
          border: `1px solid ${T.border.default}`,
          borderRadius: T.radius.lg,
          background: T.bg.elevated,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            marginBottom: 10,
            color: T.status.green,
            fontFamily: T.font.sans,
            fontSize: 11,
            fontWeight: 800,
          }}
        >
          <span aria-hidden="true" style={{ width: 14, height: 1, background: T.status.green }} />
          Suggested Approach
        </div>
        <p style={{ margin: 0, color: T.text.secondary, fontSize: 14, lineHeight: 1.7, whiteSpace: "pre-wrap" }}>
          {sheet.tactic}
        </p>
        <p style={{ margin: "10px 0 0", color: T.text.muted, fontSize: 12, lineHeight: 1.5 }}>
          A general suggestion, not a checked offer. Confirm prices and phone numbers with the provider.
        </p>
      </section>
    </DialogSurface>
  );
}
