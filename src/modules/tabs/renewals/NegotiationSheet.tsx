import { createPortal } from "react-dom";
import { useEffect } from "react";

import type { CatalystCashConfig } from "../../../types/index.js";

import type { AppTab, NavViewState } from "../../contexts/NavigationContext.js";
import { Bot, X } from "../../icons";
import { T } from "../../constants.js";
import { haptic } from "../../haptics.js";
import { shouldShowGating } from "../../subscription.js";

export interface NegotiationSheetState {
  merchant: string;
  type: string;
  tactic: string;
  amount: number;
  name: string;
}

interface NegotiationFlowPayload {
  merchant: string;
  amount: number;
  tactic: string;
  financialContext?: Partial<CatalystCashConfig> | null;
}

interface NegotiationSheetProps {
  sheet: NegotiationSheetState | null;
  proEnabled: boolean;
  navTo: (destination: AppTab, state?: NavViewState | null) => void;
  onClose: () => void;
  onShowPaywall: () => void;
}

function ScrollLock() {
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);
  return null;
}

export default function NegotiationSheet({
  sheet,
  proEnabled,
  navTo,
  onClose,
  onShowPaywall,
}: NegotiationSheetProps) {
  if (!sheet || typeof document === "undefined") return null;

  const closeLightly = () => {
    onClose();
    haptic.light();
  };

  return createPortal(
    <>
      <ScrollLock />
      <div
        onClick={closeLightly}
        style={{
          position: "fixed", inset: 0, zIndex: 200,
          background: "rgba(0,0,0,0.55)",
          backdropFilter: "blur(4px)",
          WebkitBackdropFilter: "blur(4px)",
          animation: "fadeIn .2s ease",
          touchAction: "none",
        }}
      />
      <div
        style={{
          position: "fixed", bottom: 0, left: 0, right: 0, zIndex: 201,
          background: T.bg.card,
          borderTop: `1px solid ${T.border.default}`,
          borderRadius: `${T.radius.xl}px ${T.radius.xl}px 0 0`,
          padding: "0 0 env(safe-area-inset-bottom, 20px)",
          maxHeight: "82vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 -8px 40px rgba(0,0,0,0.45)",
          animation: "slideUp .3s cubic-bezier(.16,1,.3,1)",
          overscrollBehavior: "contain",
        }}
      >
        <style>{`
          @keyframes slideUp { from { transform: translateY(100%); } to { transform: translateY(0); } }
          @keyframes fadeIn  { from { opacity:0; } to { opacity:1; } }
        `}</style>

        <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
          <div style={{ width: 36, height: 4, borderRadius: 2, background: T.border.default }} />
        </div>

        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "8px 20px 12px",
          borderBottom: `1px solid ${T.border.subtle}`,
        }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Bot size={16} color={T.accent.primary} />
              <span style={{ fontSize: 16, fontWeight: 800, color: T.text.primary, letterSpacing: "-0.02em" }}>
                {sheet.merchant}
              </span>
              <span style={{
                fontSize: 10, fontWeight: 700, letterSpacing: 0, textTransform: "none",
                color: T.accent.primary, background: T.accent.primaryDim,
                border: `1px solid ${T.accent.primary}30`,
                padding: "2px 7px", borderRadius: 99,
                fontFamily: T.font.sans,
              }}>{ sheet.type }</span>
            </div>
            <div style={{ fontSize: 12, color: T.text.dim, marginTop: 3 }}>
              ${(sheet.amount || 0).toFixed(2)}/mo · Negotiation Playbook
            </div>
          </div>
          <button type="button"
            onClick={closeLightly}
            style={{
              width: 32, minWidth: 32, height: 32, minHeight: 32, borderRadius: "50%",
              background: T.bg.elevated, border: `1px solid ${T.border.default}`,
              display: "flex", alignItems: "center", justifyContent: "center",
              cursor: "pointer", color: T.text.dim,
            }}
          >
            <X size={14} />
          </button>
        </div>

        <div style={{ overflowY: "auto", padding: "16px 20px", flex: 1 }}>
          <div style={{
            background: T.bg.elevated,
            border: `1px solid ${T.border.default}`,
            borderRadius: T.radius.lg,
            padding: "14px 16px",
            marginBottom: 16,
          }}>
            <div style={{
              fontSize: 11, fontWeight: 800, letterSpacing: 0, textTransform: "none",
              color: T.status.green, fontFamily: T.font.sans, marginBottom: 10,
              display: "flex", alignItems: "center", gap: 6,
            }}>
              <span style={{ display: "inline-block", width: 14, height: 1, background: T.status.green }} />
              Proven Tactic
            </div>
            <p style={{
              fontSize: 14, lineHeight: 1.75, color: T.text.secondary,
              margin: 0, whiteSpace: "pre-wrap",
            }}>
              {sheet.tactic}
            </p>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <button type="button"
              onClick={() => {
                if (shouldShowGating() && !proEnabled) {
                  haptic.selection();
                  onShowPaywall();
                  return;
                }
                haptic.success();
                onClose();
                const payload: NegotiationFlowPayload = {
                  merchant: sheet.merchant,
                  amount: sheet.amount,
                  tactic: sheet.tactic,
                  financialContext: null,
                };
                navTo("chat", {
                  negotiateBill: {
                    merchant: payload.merchant,
                    amount: payload.amount,
                    tactic: payload.tactic,
                  }
                });
              }}
              style={{
                width: "100%", padding: "14px",
                borderRadius: T.radius.md, border: "none",
                background: T.accent.primary,
                color: "#fff", fontSize: 14, fontWeight: 800,
                cursor: "pointer", display: "flex",
                alignItems: "center", justifyContent: "center", gap: 8,
                boxShadow: `0 4px 16px ${T.accent.primary}40`,
              }}
            >
              <Bot size={15} />
              Generate Full AI Phone Script
            </button>
            <button type="button"
              onClick={closeLightly}
              style={{
                width: "100%", padding: "12px",
                borderRadius: T.radius.md,
                border: `1px solid ${T.border.default}`,
                background: "transparent",
                color: T.text.secondary, fontSize: 13, fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Got It
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
