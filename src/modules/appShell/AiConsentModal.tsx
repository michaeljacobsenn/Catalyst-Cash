import { lazy, Suspense, useEffect, useId, useRef } from "react";
import type { LucideIcon } from "../icons";
import { Bot, EyeOff, Lock, ShieldCheck, X } from "../icons";
import { T } from "../constants.js";

const LazyTrustSummarySheet = lazy(() => import("../trust/TrustSummarySheet.js"));

const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[href]",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

interface AiConsentModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export default function AiConsentModal({ open, onCancel, onConfirm }: AiConsentModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusHandle = window.setTimeout(() => {
      (cancelButtonRef.current || dialogRef.current)?.focus();
    }, 0);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancelRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;
      if (!dialogRef.current.contains(activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusHandle);
      document.removeEventListener("keydown", handleKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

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
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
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
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close AI Data Consent"
              style={{
                width: 34,
                minWidth: 34,
                height: 34,
                minHeight: 34,
                borderRadius: 12,
                border: `1px solid ${T.border.subtle}`,
                background: "rgba(255,255,255,0.02)",
                color: T.text.secondary,
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <X size={16} />
            </button>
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
            <button
              type="button"
              ref={cancelButtonRef}
              onClick={onCancel}
              style={{
                minHeight: 46,
                borderRadius: 15,
                border: `1px solid ${T.border.default}`,
                background: "rgba(255,255,255,0.02)",
                color: T.text.secondary,
                fontWeight: 800,
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              Keep Local
            </button>
            <button
              type="button"
              onClick={() => void onConfirm()}
              style={{
                minHeight: 46,
                borderRadius: 15,
                border: `1px solid ${T.accent.emeraldSoft}`,
                background: T.accent.emeraldDim,
                color: T.accent.emerald,
                fontWeight: 850,
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              I Agree
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
