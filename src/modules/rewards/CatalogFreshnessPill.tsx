import { useEffect,useMemo,useState,type CSSProperties } from "react";
import { createPortal } from "react-dom";

import type { Card } from "../../types/index.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { AlertTriangle, X } from "../icons";
import { getRewardsCatalogMetadata } from "../rewardsCatalog.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../rewardsRuntime.js";

interface CatalogFreshnessPillProps {
  cards?: Card[];
  enabled?: boolean;
  compact?: boolean;
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Not recorded";
  return formatIsoDateMmDdYyyy(value, value);
}

function getTone(status: string) {
  if (status === "expired") return { color: T.status.red, bg: `${T.status.red}14`, border: `${T.status.red}40` };
  if (status === "offline" || status === "unknown") return { color: T.status.blue, bg: `${T.status.blue}12`, border: `${T.status.blue}35` };
  return { color: T.status.amber, bg: `${T.status.amber}14`, border: `${T.status.amber}40` };
}

export default function CatalogFreshnessPill({ cards = [], enabled = true, compact = false }: CatalogFreshnessPillProps) {
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onRuntimeUpdate = () => setTick((value) => value + 1);
    window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, onRuntimeUpdate);
    return () => window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, onRuntimeUpdate);
  }, []);

  const metadata = useMemo(() => getRewardsCatalogMetadata(new Date(), { cards }), [cards, tick]);
  if (!enabled || metadata.status === "fresh" || metadata.status === "current") return null;

  const tone = getTone(metadata.status);
  const shellStyle: CSSProperties = {
    minHeight: compact ? 28 : 32,
    padding: compact ? "0 9px" : "0 11px",
    borderRadius: 999,
    border: `1px solid ${tone.border}`,
    background: tone.bg,
    color: tone.color,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: compact ? 10 : 11,
    fontWeight: 850,
    cursor: "pointer",
    whiteSpace: "nowrap",
  };

  const sheet = open && typeof document !== "undefined"
    ? createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Rewards catalog freshness"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 10000,
          background: "rgba(0,0,0,0.48)",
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
            maxWidth: 430,
            borderRadius: T.radius.xl,
            border: `1px solid ${T.border.default}`,
            background: T.bg.elevated,
            boxShadow: T.shadow.elevated,
            padding: 18,
            display: "grid",
            gap: 13,
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", gap: 10, minWidth: 0 }}>
              <div style={{ width: 34, height: 34, borderRadius: 12, background: tone.bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <AlertTriangle size={17} color={tone.color} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 900, color: T.text.primary }}>{metadata.label}</div>
                <div style={{ marginTop: 4, fontSize: 12, lineHeight: 1.45, color: T.text.secondary }}>{metadata.detail}</div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close catalog freshness details"
              onClick={() => setOpen(false)}
              style={{
                width: 32,
                height: 32,
                borderRadius: T.radius.sm,
                border: `1px solid ${T.border.subtle}`,
                background: T.bg.card,
                color: T.text.secondary,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <X size={15} />
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {[
              ["Version", metadata.version || "Built-in"],
              ["Reviewed", formatDate(metadata.reviewedAt)],
              ["Synced", formatDate(metadata.syncedAt)],
              ["Quarter", metadata.currentQuarter || "Unknown"],
            ].map(([label, value]) => (
              <div key={label} style={{ borderRadius: T.radius.md, border: `1px solid ${T.border.subtle}`, background: T.bg.card, padding: "9px 10px", minWidth: 0 }}>
                <div style={{ fontSize: 9, color: T.text.muted, fontWeight: 800, textTransform: "uppercase" }}>{label}</div>
                <div style={{ marginTop: 3, fontSize: 11, color: T.text.primary, fontWeight: 750, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</div>
              </div>
            ))}
          </div>

          {metadata.rotatingGaps?.length ? (
            <div style={{ borderRadius: T.radius.md, border: `1px solid ${tone.border}`, background: tone.bg, padding: "10px 12px", fontSize: 11.5, color: tone.color, lineHeight: 1.45, fontWeight: 700 }}>
              Missing rotating data: {metadata.rotatingGaps.join(", ")}
            </div>
          ) : null}
        </div>
      </div>,
      document.body
    )
    : null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} style={shellStyle}>
        <AlertTriangle size={compact ? 12 : 14} />
        {metadata.label}
      </button>
      {sheet}
    </>
  );
}
