import { lazy, Suspense, useId, useRef } from "react";
import type { LucideIcon } from "../icons";
import { Bot, EyeOff, Lock, ShieldCheck, X } from "../icons";
import { T } from "../constants.js";
import { Button } from "../components/Button.js";
import { useDialogFocus } from "../hooks/useDialogFocus.js";

const LazyTrustSummarySheet = lazy(() => import("../trust/TrustSummarySheet.js"));

interface AiConsentModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export default function AiConsentModal({ open, onCancel, onConfirm }: AiConsentModalProps) {
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useDialogFocus<HTMLDivElement>({
    open,
    onClose: onCancel,
    initialFocusRef: cancelButtonRef,
  });

  if (!open) return null;
  const consentRows: Array<{ icon: LucideIcon; title: string; body: string; tone: string }> = [
    {
      icon: Bot,
      title: "Sent only after consent",
      body: "Your question plus minimized context: card product names, balances, merchants, bills, renewals, goals, preferences, and recent audit details.",
      tone: T.accent.emerald,
    },
    {
      icon: ShieldCheck,
      title: "Handled through Catalyst",
      body: "OpenAI receives requests through Catalyst Cash's backend proxy with the smallest useful context.",
      tone: T.status.blue,
    },
    {
      icon: EyeOff,
      title: "Left out or redacted",
      body: "Private account identifiers, access credentials, and sensitive number patterns stay out of the prompt.",
      tone: T.status.amber,
    },
  ];

  return (
    <div
      role="presentation"
      className="fade-in"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: T.zIndex.modal,
        background: "rgba(4, 7, 12, 0.72)",
        backdropFilter: "blur(10px) saturate(1.08)",
        WebkitBackdropFilter: "blur(10px) saturate(1.08)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "18px max(16px, env(safe-area-inset-left)) max(18px, env(safe-area-inset-bottom))",
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="scale-in"
        data-dialog-surface="dialog"
        style={{
          width: "100%",
          maxWidth: 390,
          background: "rgba(9, 14, 24, 0.96)",
          borderRadius: 22,
          border: `1px solid ${T.border.subtle}`,
          padding: 0,
          boxShadow: "0 18px 54px rgba(0,0,0,0.34)",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: "20px 20px 16px", borderBottom: `1px solid ${T.border.subtle}` }}>
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 14,
                  display: "grid",
                  placeItems: "center",
                  color: T.accent.emerald,
                  background: T.accent.emeraldDim,
                  border: `1px solid ${T.accent.emeraldSoft}`,
                  flexShrink: 0,
                }}
              >
                <Lock size={18} strokeWidth={2} />
              </div>
              <div style={{ minWidth: 0 }}>
                <h2 id={titleId} style={{ margin: 0, fontSize: 19, fontWeight: 850, color: T.text.primary, letterSpacing: "-0.01em" }}>AI Data Consent</h2>
                <div style={{ fontSize: 12, color: T.text.dim, fontFamily: T.font.mono, marginTop: 3 }}>Permission before AI analysis</div>
              </div>
            </div>
            <Button
              variant="icon"
              size="small"
              onClick={onCancel}
              aria-label="Close AI Data Consent"
              icon={<X size={16} />}
              style={{ flexShrink: 0 }}
            />
          </div>
          <p id={descriptionId} style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.55, margin: "16px 0 0" }}>
            Catalyst asks first before an audit, Ask AI, or AI merchant lookup sends financial context to OpenAI.
          </p>
        </div>

        <div style={{ padding: "16px 20px 18px" }}>
          <div style={{ display: "grid", gap: 12, marginBottom: 16 }}>
            {consentRows.map(({ icon: Icon, title, body, tone }) => (
              <div key={title} style={{ display: "grid", gridTemplateColumns: "30px 1fr", gap: 12, alignItems: "start" }}>
                <div
                  aria-hidden="true"
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 11,
                    display: "grid",
                    placeItems: "center",
                    color: tone,
                    background: `${tone}12`,
                    border: `1px solid ${tone}22`,
                  }}
                >
                  <Icon size={15} strokeWidth={2} />
                </div>
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: T.text.primary, marginBottom: 3 }}>{title}</div>
                  <div style={{ fontSize: 12.5, color: T.text.secondary, lineHeight: 1.45 }}>{body}</div>
                </div>
              </div>
            ))}
          </div>

          <div style={{ marginBottom: 16 }}>
            <Suspense fallback={null}>
              <LazyTrustSummarySheet surface="ai-consent" compact />
            </Suspense>
          </div>

          <div
            style={{
              borderTop: `1px solid ${T.border.subtle}`,
              paddingTop: 14,
              marginBottom: 18,
              fontSize: 12,
              color: T.text.dim,
              lineHeight: 1.45,
            }}
          >
            We do not sell your personal data. AI providers must protect the data they process for Catalyst.
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.1fr)", gap: 10 }}>
            <Button ref={cancelButtonRef} variant="secondary" size="medium" onClick={onCancel} style={{ width: "100%" }}>
              Keep Local
            </Button>
            <Button
              variant="primary"
              size="medium"
              onClick={() => void onConfirm()}
              style={{ width: "100%", borderColor: T.accent.emeraldSoft, background: T.accent.emeraldDim, color: T.accent.emerald }}
            >
              I Agree
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
