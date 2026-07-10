import { useState } from "react";
import { createPortal } from "react-dom";

import { T } from "../constants.js";
import UiGlyph from "../UiGlyph.js";

type TrustSurface = "paywall" | "ai-consent" | "plaid" | "settings";

interface TrustSummarySheetProps {
  surface?: TrustSurface;
  compact?: boolean;
}

export const TRUST_SUMMARY_CLAIMS = [
  {
    glyph: "📱",
    title: "Your core data lives on this device",
    body: "Budgets, cards, debts, renewals, settings, and audit history are stored locally unless you choose an online feature.",
    implementation: "src/modules/contexts/SettingsContext.tsx; src/modules/utils/platform.js",
  },
  {
    glyph: "🧠",
    title: "AI gets minimized, scrubbed context",
    body: "AI requests require consent. Catalyst replaces many local names with generic labels and keeps private account identifiers and access credentials out of prompts.",
    implementation: "src/modules/scrubber.js; src/modules/contexts/AuditContext.tsx; src/modules/tabs/AIChatTab.tsx; worker/src/index.js",
  },
  {
    glyph: "🔒",
    title: "Backups are encrypted first",
    body: "Portable backups and recovery payloads are encrypted before leaving the device. App Lock secrets and Plaid access tokens are not exported.",
    implementation: "src/modules/crypto.js; src/modules/backup.js; src/modules/securityKeys.js; src/modules/recoveryVault.js",
  },
  {
    glyph: "🏦",
    title: "Bank linking is optional",
    body: "You can use Catalyst manually. If you link a bank, Plaid handles the bank login flow and Catalyst cannot move money.",
    implementation: "src/modules/settings/PlaidSection.tsx; src/modules/plaid/link.js; worker/src/index.js",
  },
] as const;

const SURFACE_COPY: Record<TrustSurface, { label: string; body: string }> = {
  paywall: {
    label: "Why trust Catalyst?",
    body: "Local-first records, scrubbed AI, encrypted backups, optional bank linking.",
  },
  "ai-consent": {
    label: "How Catalyst protects AI requests",
    body: "See what stays local, what is scrubbed, and what never belongs in a prompt.",
  },
  plaid: {
    label: "How bank linking is protected",
    body: "Plaid login is optional; backups never export raw Plaid tokens.",
  },
  settings: {
    label: "Trust summary",
    body: "A short plain-English version of the Trust Center.",
  },
};

export default function TrustSummarySheet({ surface = "settings", compact = false }: TrustSummarySheetProps) {
  const [open, setOpen] = useState(false);
  const copy = SURFACE_COPY[surface] || SURFACE_COPY.settings;

  const sheet = open && typeof document !== "undefined"
    ? createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Catalyst trust summary"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 100001,
          background: "rgba(0,0,0,0.58)",
          backdropFilter: "blur(8px)",
          WebkitBackdropFilter: "blur(8px)",
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "center",
          padding: 16,
        }}
        onClick={() => setOpen(false)}
      >
        <div
          onClick={(event) => event.stopPropagation()}
          style={{
            width: "100%",
            maxWidth: 440,
            borderRadius: `${T.radius.xl}px ${T.radius.xl}px ${T.radius.md}px ${T.radius.md}px`,
            border: `1px solid ${T.border.subtle}`,
            background: T.bg.elevated,
            boxShadow: T.shadow.elevated,
            padding: 18,
            display: "grid",
            gap: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 10, minWidth: 0 }}>
              <div
                aria-hidden="true"
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 12,
                  border: `1px solid ${T.accent.emerald}30`,
                  background: `${T.accent.emerald}12`,
                  color: T.accent.emerald,
                  display: "grid",
                  placeItems: "center",
                  flexShrink: 0,
                }}
              >
                <UiGlyph glyph="🛡" size={17} color={T.accent.emerald} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 900, color: T.text.primary, lineHeight: 1.2 }}>
                  How Catalyst handles trust
                </div>
                <div style={{ marginTop: 4, fontSize: 12, color: T.text.secondary, lineHeight: 1.45 }}>
                  Short version: core use is local-first, and every online feature has a narrower job.
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close trust summary"
              onClick={() => setOpen(false)}
              style={{
                width: 32,
                minWidth: 32,
                height: 32,
                minHeight: 32,
                borderRadius: T.radius.sm,
                border: `1px solid ${T.border.subtle}`,
                background: T.bg.card,
                color: T.text.secondary,
                display: "grid",
                placeItems: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <UiGlyph glyph="✕" size={15} color={T.text.secondary} />
            </button>
          </div>

          <div style={{ display: "grid", gap: 0, borderTop: `1px solid ${T.border.subtle}`, borderBottom: `1px solid ${T.border.subtle}` }}>
            {TRUST_SUMMARY_CLAIMS.map((claim, index) => (
              <div
                key={claim.title}
                style={{
                  display: "grid",
                  gridTemplateColumns: "28px minmax(0, 1fr)",
                  gap: 10,
                  padding: "12px 0",
                  borderTop: index === 0 ? "none" : `1px solid ${T.border.subtle}`,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 28,
                    height: 28,
                    color: T.accent.primary,
                    display: "grid",
                    placeItems: "center",
                  }}
                >
                  <UiGlyph glyph={claim.glyph} size={16} color={T.accent.primary} />
                </span>
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 12.5, fontWeight: 850, color: T.text.primary, lineHeight: 1.25 }}>
                    {claim.title}
                  </span>
                  <span style={{ display: "block", marginTop: 4, fontSize: 12, color: T.text.secondary, lineHeight: 1.45 }}>
                    {claim.body}
                  </span>
                </span>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 11, lineHeight: 1.45, color: T.text.dim }}>
            The full Trust Center in Settings shows device-specific backup, recovery, secure storage, and linked identity status.
          </div>
        </div>
      </div>,
      document.body
    )
    : null;

  return (
    <>
      <button
        type="button"
        data-trust-summary-entry={surface}
        onClick={() => setOpen(true)}
        style={{
          width: "100%",
          minHeight: compact ? 42 : 50,
          padding: compact ? "9px 0" : "11px 0",
          borderRadius: 0,
          border: "none",
          borderTop: `1px solid ${T.accent.emerald}28`,
          borderBottom: `1px solid ${T.border.subtle}`,
          background: "transparent",
          color: T.text.primary,
          cursor: "pointer",
          display: "grid",
          gridTemplateColumns: "28px minmax(0, 1fr) auto",
          alignItems: "center",
          gap: 10,
          textAlign: "left",
        }}
      >
        <span
          aria-hidden="true"
          style={{
            color: T.accent.emerald,
            width: 28,
            height: 28,
            display: "grid",
            placeItems: "center",
          }}
        >
          <UiGlyph glyph="🛡" size={16} color={T.accent.emerald} />
        </span>
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 12.5, fontWeight: 850, color: T.text.primary, lineHeight: 1.2 }}>
            {copy.label}
          </span>
          <span style={{ display: "block", marginTop: 3, fontSize: 11.5, color: T.text.secondary, lineHeight: 1.35 }}>
            {copy.body}
          </span>
        </span>
        <span style={{ color: T.text.dim, fontSize: 16, fontWeight: 800 }} aria-hidden="true">
          +
        </span>
      </button>
      {sheet}
    </>
  );
}
