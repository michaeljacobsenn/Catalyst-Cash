import { T } from "../../constants.js";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Landmark,
  Link2,
  Target,
  TrendingUp,
  Wallet,
} from "../../icons";
import { ENABLE_PLAID } from "./constants.js";

interface AddAccountMenuProps {
  allowedSteps?: string[] | undefined;
  plaidLoading?: boolean;
  plaidResult?: string | null;
  plaidError?: string | null;
  plaidImportNotice?: { importedCount: number; ambiguousDuplicateCount: number } | null;
  onPlaidConnect: () => void;
  onSetStep: (step: string | null) => void;
}

const manualOptions = [
  { id: "card", icon: CreditCard, label: "Credit Card", color: T.accent.primary },
  { id: "bank", icon: Landmark, label: "Bank Account", color: T.status.blue },
  { id: "debt", icon: AlertTriangle, label: "Debt & Loan", color: T.status.amber },
  { id: "invest", icon: TrendingUp, label: "Investment", color: T.accent.emerald },
  { id: "goal", icon: Target, label: "Savings Goal", color: T.accent.primary },
  { id: "asset", icon: Wallet, label: "Other Asset", color: T.accent.copper },
];

export function AddAccountMenu({
  allowedSteps,
  plaidLoading,
  plaidResult,
  plaidError,
  plaidImportNotice,
  onPlaidConnect,
  onSetStep,
}: AddAccountMenuProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {ENABLE_PLAID && (
        <button type="button"
          onClick={onPlaidConnect}
          disabled={plaidLoading}
          style={{
            width: "100%",
            padding: "14px",
            borderRadius: T.radius.sm,
            border: "none",
            cursor: plaidLoading ? "wait" : "pointer",
            background: plaidLoading ? T.bg.card : "linear-gradient(135deg, #1a7cda 0%, #12b886 100%)",
            position: "relative",
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            gap: 14,
            textAlign: "left",
            boxShadow: plaidLoading
              ? "none"
              : "0 8px 28px rgba(26,124,218,0.35), inset 0 1px 0 rgba(255,255,255,0.15)",
            transition: "transform .25s, opacity .25s, background-color .25s, border-color .25s, color .25s, box-shadow .25s",
          }}
        >
          {!plaidLoading && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background:
                  "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.12) 50%, transparent 100%)",
                backgroundSize: "200% 100%",
                animation: "shimmerSlide 2.4s linear infinite",
              }}
            />
          )}
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 13,
              background: "rgba(255,255,255,0.15)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              border: "1px solid rgba(255,255,255,0.2)",
            }}
          >
            {plaidLoading ? (
              <div
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: "50%",
                  border: "2.5px solid rgba(255,255,255,0.3)",
                  borderTopColor: "#fff",
                  animation: "spin 0.8s linear infinite",
                }}
              />
            ) : (
              <Link2 size={20} color="#fff" strokeWidth={2.5} />
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div
              style={{
                fontSize: 15,
                fontWeight: 800,
                color: plaidLoading ? T.text.secondary : "#fff",
                letterSpacing: 0,
              }}
            >
              {plaidLoading ? "Opening Plaid..." : "Link with Plaid"}
            </div>
            <div
              style={{
                fontSize: 11,
                color: plaidLoading ? T.text.muted : "rgba(255,255,255,0.78)",
                marginTop: 2,
              }}
            >
              Auto-sync your bank accounts &amp; cards · 12,000+ institutions
            </div>
          </div>
          {!plaidLoading && (
            <div
              style={{
                fontSize: 10,
                color: "rgba(255,255,255,0.6)",
                fontWeight: 700,
                letterSpacing: "0.05em",
                flexShrink: 0,
              }}
            >
              SECURE →
            </div>
          )}
        </button>
      )}
      {plaidResult === "success" && (
        <div
          role="status"
          aria-live="polite"
          style={{
            padding: "14px 16px",
            borderRadius: T.radius.md,
            background: `${T.status.green}15`,
            border: `1px solid ${T.status.green}30`,
            display: "grid",
            gridTemplateColumns: "auto minmax(0, 1fr)",
            gap: "8px 10px",
          }}
        >
          <CheckCircle2 size={16} color={T.status.green} />
          <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
            <span style={{ fontSize: 13, color: T.status.green, fontWeight: 800 }}>
              {plaidImportNotice?.importedCount
                ? `${plaidImportNotice.importedCount} account${plaidImportNotice.importedCount === 1 ? "" : "s"} imported`
                : "Institution connected"}
            </span>
            <span style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45 }}>
              Review imported names, APRs, fees, and due dates before your next audit. Plaid can use generic labels, so Catalyst kept the sheet open for edits or another add.
            </span>
            {plaidImportNotice?.ambiguousDuplicateCount ? (
              <span style={{ fontSize: 11, color: T.status.amber, fontWeight: 700, lineHeight: 1.4 }}>
                {plaidImportNotice.ambiguousDuplicateCount} possible duplicate{plaidImportNotice.ambiguousDuplicateCount === 1 ? "" : "s"} kept separate for review.
              </span>
            ) : null}
          </div>
        </div>
      )}
      {plaidResult === "error" && (
        <div
          style={{
            padding: "12px 16px",
            borderRadius: T.radius.md,
            background: `${T.status.red}10`,
            border: `1px solid ${T.status.red}25`,
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <AlertTriangle size={14} color={T.status.red} />
          <span style={{ fontSize: 12, color: T.status.red }}>{plaidError || "Connection failed"}</span>
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "0 4px" }}>
        <div style={{ flex: 1, height: 1, background: T.border.subtle }} />
        <span style={{ fontSize: 11, color: T.text.muted, fontFamily: T.font.mono, fontWeight: 700 }}>
          OR ADD MANUALLY
        </span>
        <div style={{ flex: 1, height: 1, background: T.border.subtle }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        {manualOptions.filter(({ id }) => !allowedSteps?.length || allowedSteps.includes(id)).map(({ id, icon: Icon, label, color }) => (
          <button type="button"
            key={id}
            onClick={() => onSetStep(id)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "14px 16px",
              borderRadius: T.radius.sm,
              border: `1px solid ${T.border.subtle}`,
              background: T.bg.surface,
              cursor: "pointer",
              textAlign: "left",
              transition: "transform .2s, opacity .2s, background-color .2s, border-color .2s, color .2s, box-shadow .2s",
            }}
          >
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: T.radius.sm,
                background: `${color}10`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
                border: `1px solid ${color}24`,
              }}
            >
              <Icon size={16} color={color} />
            </div>
            <span style={{ fontSize: 13, fontWeight: 700, color: T.text.primary }}>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
