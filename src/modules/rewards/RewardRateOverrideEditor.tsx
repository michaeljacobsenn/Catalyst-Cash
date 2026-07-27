import type { CSSProperties } from "react";
import { useEffect, useState } from "react";

import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import {
  REWARD_RATE_OVERRIDE_CATEGORIES,
  sanitizeRewardRateOverrides,
  type RewardRateOverrides,
} from "../rewardRateOverrides.js";
import { db } from "../utils.js";

interface RewardRateOverrideEditorProps {
  cardName: string;
  value: RewardRateOverrides;
  onChange: (next: RewardRateOverrides) => void;
  compact?: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  dining: "Dining",
  groceries: "Groceries",
  gas: "Gas",
  travel: "Travel",
  transit: "Transit",
  online_shopping: "Online",
  streaming: "Streaming",
  wholesale_clubs: "Wholesale",
  drugstores: "Pharmacy",
  home_improvement: "Home",
  utilities: "Utilities",
  shipping: "Shipping",
  "catch-all": "Everywhere",
};

function labelForCategory(category: string) {
  return CATEGORY_LABELS[category] || category.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function cleanRateInput(value: string) {
  return value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 5);
}

export default function RewardRateOverrideEditor({
  cardName,
  value,
  onChange,
  compact = false,
}: RewardRateOverrideEditorProps) {
  const overrides = sanitizeRewardRateOverrides(value);
  const [catalogRates, setCatalogRates] = useState<Record<string, number | null>>({});

  useEffect(() => {
    let active = true;
    import("../rewardsCatalog.js")
      .then(({ getVerifiedCardMultiplier }) => {
        if (!active) return;
        setCatalogRates(Object.fromEntries(
          REWARD_RATE_OVERRIDE_CATEGORIES.map((category) => {
            const info = getVerifiedCardMultiplier(cardName, category);
            return [category, info ? Number(info.multiplier) || null : null];
          })
        ) as Record<string, number | null>);
      })
      .catch(() => {
        if (active) setCatalogRates({});
      });
    return () => {
      active = false;
    };
  }, [cardName]);

  const updateOverride = (category: string, rawValue: string) => {
    const cleaned = cleanRateInput(rawValue);
    const next = { ...overrides };
    if (!cleaned) delete next[category];
    else next[category] = Number(cleaned);
    onChange(sanitizeRewardRateOverrides(next));
  };

  const resetOverride = (category: string) => {
    const next = { ...overrides };
    delete next[category];
    onChange(sanitizeRewardRateOverrides(next));
  };

  const queueRewardRateOverrideReport = async (category: string, catalogRate: number, observedRate: number) => {
    const {
      REWARD_RATE_CORRECTIONS_KEY,
      buildRewardRateCorrectionReport,
      normalizeRewardRateCorrectionReports,
    } = await import("../rewardRateCorrections.js");
    const report = buildRewardRateCorrectionReport({
      cardName,
      category,
      expectedRate: catalogRate,
      observedRate,
      notes: "Local earn-rate override differs from the current receipt-backed catalog.",
      now: new Date(),
    });
    if (!report) return;

    const existing = normalizeRewardRateCorrectionReports(await db.get(REWARD_RATE_CORRECTIONS_KEY).catch(() => []));
    const duplicate = existing.some((item) =>
      item.cardName === report.cardName &&
      item.category === report.category &&
      item.observedRate === report.observedRate &&
      item.status === "queued"
    );
    await db.set(REWARD_RATE_CORRECTIONS_KEY, duplicate ? existing : [report, ...existing].slice(0, 50));
    void import("../funnelAnalytics.js").then(({ trackInteraction }) => trackInteraction("reward_rate_override_report_queued", {
      surface: "card_edit",
      action: duplicate ? "duplicate" : "queue",
      category,
    })).catch(() => false);
    haptic.success();
    window.toast?.success?.(duplicate ? "Already queued for catalog review" : "Queued for catalog review");
  };

  const shellStyle: CSSProperties = {
    borderRadius: compact ? T.radius.md : T.radius.lg,
    border: `1px solid ${T.border.subtle}`,
    background: T.bg.elevated,
    overflow: "hidden",
  };

  return (
    <div style={shellStyle}>
      <div style={{ padding: compact ? "9px 10px" : "11px 14px", borderBottom: `1px solid ${T.border.subtle}`, background: `${T.status.green}0F` }}>
        <div style={{ fontSize: 11, fontWeight: 850, color: T.text.primary, letterSpacing: "0.04em", textTransform: "uppercase" }}>
          Local earn rates
        </div>
        <div style={{ marginTop: 4, fontSize: 10.5, lineHeight: 1.45, color: T.text.secondary }}>
          Overrides are manual estimates. A baseline appears only when current catalog evidence is available.
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 0 }}>
        {REWARD_RATE_OVERRIDE_CATEGORIES.map((category, index) => {
          const override = overrides[category];
          const catalogRate = catalogRates[category] ?? null;
          const active = override != null;
          return (
            <div
              key={category}
              style={{
                padding: compact ? "9px 10px" : "10px 12px",
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) auto",
                alignItems: "center",
                gap: 8,
                borderBottom: index === REWARD_RATE_OVERRIDE_CATEGORIES.length - 1 ? "none" : `1px solid ${T.border.subtle}`,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, color: active ? T.accent.primary : T.text.primary }}>
                  {labelForCategory(category)}
                </div>
                <div style={{ marginTop: 2, fontSize: 9.5, color: T.text.muted, fontFamily: T.font.mono }}>
                  {catalogRate == null
                    ? "Catalog evidence unavailable"
                    : "Verified catalog " + catalogRate.toFixed(catalogRate % 1 === 0 ? 0 : 2) + "x"}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="text"
                  inputMode="decimal"
                  enterKeyHint="done"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-label={`${labelForCategory(category)} earn-rate override`}
                  value={override == null ? "" : String(override)}
                  placeholder={catalogRate == null ? "Manual" : String(catalogRate)}
                  onChange={(event) => updateOverride(category, event.target.value)}
                  style={{
                    width: 54,
                    minHeight: 30,
                    padding: "5px 16px 5px 6px",
                    borderRadius: 0,
                    border: "none",
                    borderBottom: `1px solid ${active ? T.accent.primary : T.border.subtle}`,
                    background: "transparent",
                    color: T.text.primary,
                    fontSize: 12,
                    fontWeight: 850,
                    textAlign: "center",
                    outline: "none",
                  }}
                />
                <span style={{ marginLeft: -17, fontSize: 9.5, color: T.text.dim, pointerEvents: "none" }}>x</span>
                {active ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      resetOverride(category);
                    }}
                    style={{ background: "transparent", border: "none", color: T.text.dim, fontSize: 9.5, fontWeight: 800, cursor: "pointer", padding: 2 }}
                  >
                    Reset
                  </button>
                ) : null}
                {active && catalogRate != null && Math.abs((override || 0) - catalogRate) > 0.001 ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      void queueRewardRateOverrideReport(category, catalogRate, override || 0);
                    }}
                    style={{ background: "transparent", border: "none", color: T.accent.primary, fontSize: 9.5, fontWeight: 850, cursor: "pointer", padding: 2 }}
                  >
                    Review
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
