import { useEffect,useMemo,useState,type CSSProperties } from "react";
import { createPortal } from "react-dom";

import type { Card } from "../../types/index.js";
import { T } from "../constants.js";
import { formatIsoDateMmDdYyyy } from "../dateDisplay.js";
import { trackFreshnessBadgeTapped } from "../funnelAnalytics.js";
import { AlertTriangle, ShieldCheck, X } from "../icons";
import { getRewardsCatalogMetadata } from "../rewardsCatalog.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "../rewardsRuntime.js";

interface CatalogFreshnessPillProps {
  cards?: Card[];
  enabled?: boolean;
  compact?: boolean;
  micro?: boolean;
  showHealthy?: boolean;
}

let catalogUpdateToastShown = false;

export function getFreshnessDateValue(value: unknown) {
  const match = String(value || "").match(/\d{4}-\d{2}-\d{2}/);
  if (!match) return null;
  const date = new Date(`${match[0]}T00:00:00`);
  return Number.isFinite(date.getTime()) ? match[0] : null;
}

export function formatFreshnessDate(value: unknown) {
  const dateValue = getFreshnessDateValue(value);
  return dateValue ? formatIsoDateMmDdYyyy(dateValue, dateValue) : null;
}

export function getCatalogFreshnessDate(referenceDate = new Date(), cards: Card[] = []) {
  const metadata = getRewardsCatalogMetadata(referenceDate, { cards });
  return metadata.evidenceAuthoritative === true
    ? getFreshnessDateValue(metadata.reviewedAt)
    : null;
}

export function getCatalogEntryFreshnessLabel(entry: Record<string, unknown> | null | undefined, fallbackDate?: unknown) {
  const verifiedAt = entry?.evidenceStatus === "VERIFIED" && entry?.recordEvidenceBound === true
    ? formatFreshnessDate(entry?.verifiedAt)
    : null;
  if (verifiedAt) return `Verified ${verifiedAt}`;
  const reviewedAt = formatFreshnessDate(entry?.reviewedAt || entry?.lastReviewed);
  if (reviewedAt) return `Reviewed ${reviewedAt}`;
  const catalogDate = formatFreshnessDate(fallbackDate);
  return catalogDate ? `Catalog reference ${catalogDate}` : null;
}

function formatSheetDate(value: string | null | undefined) {
  return formatFreshnessDate(value) || "Not recorded";
}

function getTone(status: string) {
  if (status === "expired") return { color: T.status.red, bg: `${T.status.red}14`, border: `${T.status.red}40` };
  if (status === "offline" || status === "unknown") return { color: T.status.blue, bg: `${T.status.blue}12`, border: `${T.status.blue}35` };
  if (status === "fresh" || status === "current") return { color: T.status.green, bg: `${T.status.green}12`, border: `${T.status.green}35` };
  return { color: T.status.amber, bg: `${T.status.amber}14`, border: `${T.status.amber}40` };
}

function isHealthyStatus(status: string) {
  return status === "fresh" || status === "current";
}

function isDemoRewardsCard(card: Card) {
  return String((card as { id?: unknown } | null | undefined)?.id || "").startsWith("demo-");
}

export default function CatalogFreshnessPill({ cards = [], enabled = true, compact = false, micro = false, showHealthy = true }: CatalogFreshnessPillProps) {
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onRuntimeUpdate = (event: Event) => {
      setTick((value) => value + 1);
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!detail?.catalogHotApplied || catalogUpdateToastShown) return;
      const verifiedAt = formatFreshnessDate(getCatalogFreshnessDate(new Date(), cards));
      if (!verifiedAt) return;
      catalogUpdateToastShown = true;
      window.toast?.success?.(`Card rates updated (verified ${verifiedAt})`);
    };
    window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, onRuntimeUpdate);
    return () => window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, onRuntimeUpdate);
  }, [cards]);

  const metadata = useMemo(() => getRewardsCatalogMetadata(new Date(), { cards }), [cards, tick]);
  const authoritative = metadata.evidenceAuthoritative === true;
  const verifiedDate = authoritative ? formatFreshnessDate(metadata.reviewedAt) : null;
  const healthy = authoritative && isHealthyStatus(metadata.status);
  const demoActive = cards.some(isDemoRewardsCard);

  const handleOpen = () => {
    if (!open && !demoActive) {
      void trackFreshnessBadgeTapped({
        healthy,
        status: metadata.status,
        surface: "rewards_catalog",
        variant: micro ? "micro" : compact ? "compact" : "default",
      });
    }
    setOpen(true);
  };

  if (!enabled) return null;
  if (healthy && (!showHealthy || !verifiedDate)) return null;
  if (!healthy && !metadata.isStale && !metadata.rotatingGaps?.length && !verifiedDate) return null;

  const tone = getTone(metadata.status);
  const label = healthy && verifiedDate ? `${micro ? "Verified" : "Rates verified"} ${verifiedDate}` : metadata.label;
  const sheetTitle = healthy ? "Your rewards data is current" : "Rewards data needs attention";
  const sheetDetail = healthy && verifiedDate
    ? `Checked ${verifiedDate}. Best Card picks, reward estimates, and tracked offers are using reviewed catalog data.`
    : metadata.detail;
  const sheetStatus = healthy ? "Up to date" : metadata.label;
  const reviewPeriod = String(metadata.currentQuarter || "Current").replace(/^(\d{4})-Q([1-4])$/i, "Q$2 $1");
  const Icon = healthy ? ShieldCheck : AlertTriangle;
  const shellStyle: CSSProperties = {
    minHeight: micro ? 18 : compact ? 22 : 24,
    padding: micro ? "0 1px 2px" : "0 2px 3px",
    borderRadius: 0,
    border: "none",
    borderBottom: `1px solid ${tone.border}`,
    background: "transparent",
    color: tone.color,
    display: "inline-flex",
    alignItems: "center",
    gap: micro ? 4 : 6,
    fontSize: micro ? 8.5 : compact ? 10 : 11,
    fontWeight: 850,
    fontFamily: T.font.mono,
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
                <Icon size={17} color={tone.color} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 900, color: T.text.primary }}>{sheetTitle}</div>
                <div style={{ marginTop: 4, fontSize: 12, lineHeight: 1.45, color: T.text.secondary }}>
                  {sheetDetail}
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close catalog freshness details"
              onClick={() => setOpen(false)}
              style={{
                width: 44,
                height: 44,
                borderRadius: 999,
                border: "none",
                background: "transparent",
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

          <div
            data-catalog-freshness-facts="true"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              borderTop: `1px solid ${T.border.subtle}`,
              borderBottom: `1px solid ${T.border.subtle}`,
            }}
          >
            {[
              ["Evidence date", authoritative ? formatSheetDate(metadata.reviewedAt) : "Not established"],
              ["Review period", reviewPeriod],
              ["Status", sheetStatus],
            ].map(([factLabel, value], index) => (
              <div key={factLabel} style={{ padding: "10px 8px", minWidth: 0, borderLeft: index === 0 ? "none" : `1px solid ${T.border.subtle}` }}>
                <div style={{ fontSize: 8.5, color: T.text.muted, fontWeight: 800, textTransform: "uppercase" }}>{factLabel}</div>
                <div style={{ marginTop: 4, fontSize: 10.5, color: index === 2 ? tone.color : T.text.primary, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</div>
              </div>
            ))}
          </div>

          {metadata.rotatingGaps?.length ? (
            <div style={{ borderRadius: T.radius.md, border: `1px solid ${tone.border}`, background: tone.bg, padding: "10px 12px", fontSize: 11.5, color: tone.color, lineHeight: 1.45, fontWeight: 700 }}>
              Unverified rotating data: {metadata.rotatingGaps.join(", ")}
            </div>
          ) : null}
          <div data-catalog-freshness-details="true" style={{ fontSize: 11.5, color: T.text.secondary, lineHeight: 1.45 }}>
            <strong style={{ color: T.text.primary }}>Automatic use:</strong> Only exact, current, receipt-backed records may affect monetary guidance. <strong style={{ color: T.text.primary }}>Evidence debt:</strong> Unverified catalog rows remain visible to maintenance tooling but are withheld from calculations. <strong style={{ color: T.text.primary }}>Issuer terms:</strong> Confirm final details in your card app before applying or activating.
          </div>
        </div>
      </div>,
      document.body
    )
    : null;

  return (
    <>
      <button type="button" onClick={handleOpen} style={shellStyle}>
        <Icon size={micro ? 10 : compact ? 12 : 14} />
        {label}
      </button>
      {sheet}
    </>
  );
}
