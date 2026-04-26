import { useEffect, useMemo, useState } from "react";

import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import { getShortCardLabel } from "../cards.js";
import { T } from "../constants.js";
import { haptic } from "../haptics.js";
import type { SignupBonus } from "../signupBonuses.js";
import { buildSignupBonusProgressList, normalizeSignupBonuses } from "../signupBonuses.js";
import { shouldShowGating } from "../subscription.js";
import { Card } from "../ui.js";
import { db } from "../utils.js";

const BONUS_CURRENCIES = [
  { id: "CASH", label: "$ cash" },
  { id: "CHASE_UR", label: "Chase UR" },
  { id: "AMEX_MR", label: "Amex MR" },
  { id: "CAPITAL_ONE", label: "Capital One" },
  { id: "CITI_TYP", label: "Citi TYP" },
  { id: "BILT", label: "Bilt" },
  { id: "DELTA_SKYMILES", label: "Delta" },
  { id: "UNITED_MILES", label: "United" },
  { id: "AA_AADVANTAGE", label: "AA" },
  { id: "SOUTHWEST_RR", label: "Southwest" },
  { id: "HYATT_POINTS", label: "Hyatt" },
  { id: "MARRIOTT_BONVOY", label: "Marriott" },
  { id: "HILTON_HONORS", label: "Hilton" },
];

interface SignupBonusPanelProps {
  activeCreditCards: PortfolioCard[];
  bonuses: SignupBonus[];
  transactions: unknown[];
  customValuations?: CustomValuations;
  isNarrowPhone: boolean;
  proEnabled?: boolean;
  onChange: (bonuses: SignupBonus[]) => void;
  onUpgrade?: () => void;
}

const SIGNUP_BONUS_NOTIFIED_KEY = "cw-signup-bonus-notified";

function formatMoney(value: number) {
  return `$${Math.round(Number(value) || 0).toLocaleString("en-US")}`;
}

function formatRewardAmount(amount: number, currency: string) {
  if (currency === "CASH") return formatMoney(amount);
  return `${Math.round(amount).toLocaleString("en-US")} pts`;
}

export default function SignupBonusPanel({ activeCreditCards, bonuses, transactions, customValuations, isNarrowPhone, proEnabled = false, onChange, onUpgrade }: SignupBonusPanelProps) {
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    cardId: "",
    rewardAmount: "",
    rewardCurrency: "CHASE_UR",
    spendRequired: "",
    startDate: "",
    endDate: "",
    manualSpent: "",
    notes: "",
  });

  const progressList = useMemo(
    () => buildSignupBonusProgressList({
      bonuses,
      cards: activeCreditCards,
      transactions: transactions as never[],
      ...(customValuations ? { customValuations } : {}),
    }),
    [activeCreditCards, bonuses, customValuations, transactions]
  );
  const activeCount = progressList.filter((item) => item.status !== "completed" && item.status !== "expired").length;
  const trackerLocked = shouldShowGating() && !proEnabled;

  useEffect(() => {
    if (trackerLocked || progressList.length === 0) return undefined;
    let cancelled = false;
    (async () => {
      const completed = progressList.filter((item) => item.status === "completed");
      if (completed.length === 0) return;
      const saved = await db.get(SIGNUP_BONUS_NOTIFIED_KEY);
      const notified = saved && typeof saved === "object" ? { ...(saved as Record<string, number>) } : {};
      const freshCompletions = completed.filter((item) => !notified[item.bonus.id]);
      if (freshCompletions.length === 0) return;
      const { scheduleSignupBonusCompletionNotification } = await import("../signupBonusNotifications.js");
      for (const item of freshCompletions) {
        if (cancelled) return;
        const cardName = item.card ? getShortCardLabel(activeCreditCards, item.card) || item.card.name : item.bonus.cardName || "your card";
        const rewardLabel = formatRewardAmount(item.bonus.rewardAmount, item.bonus.rewardCurrency);
        window.toast?.success?.(`${cardName} welcome bonus target hit. Confirm the bonus posts with your issuer.`);
        await scheduleSignupBonusCompletionNotification({ id: item.bonus.id, cardName, rewardLabel });
        notified[item.bonus.id] = Date.now();
      }
      if (!cancelled) await db.set(SIGNUP_BONUS_NOTIFIED_KEY, notified);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCreditCards, progressList, trackerLocked]);

  const saveBonus = () => {
    const card = activeCreditCards.find((candidate) => String(candidate.id) === form.cardId);
    const normalized = normalizeSignupBonuses([{
      id: `signup-bonus-${Date.now()}`,
      cardId: form.cardId,
      cardName: card?.name || null,
      rewardAmount: form.rewardAmount,
      rewardCurrency: form.rewardCurrency,
      spendRequired: form.spendRequired,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      manualSpent: form.manualSpent,
      notes: form.notes.trim() || null,
    }])[0];
    if (!normalized) return;
    onChange([normalized, ...bonuses].slice(0, 20));
    setForm({ cardId: "", rewardAmount: "", rewardCurrency: "CHASE_UR", spendRequired: "", startDate: "", endDate: "", manualSpent: "", notes: "" });
    setShowForm(false);
    haptic.success();
  };

  if (trackerLocked) {
    return (
      <Card
        variant="glass"
        className="fade-in"
        style={{
          padding: isNarrowPhone ? "16px 14px" : "18px",
          borderRadius: 24,
          display: "grid",
          gap: 12,
          border: `1px solid ${T.status.purple}24`,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6 }}>
              Pro rewards tracker
            </div>
            <div style={{ fontSize: 14, fontWeight: 900, color: T.text.primary, lineHeight: 1.2 }}>
              Track welcome bonuses from linked-card spend
            </div>
            <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 5, maxWidth: 560 }}>
              Catalyst can monitor required spend, deadline pace, bonus value, and completion alerts when Pro is active.
            </div>
          </div>
          <button type="button" onClick={() => { haptic.selection(); onUpgrade?.(); }} style={pillButtonStyle}>
            Upgrade
          </button>
        </div>
      </Card>
    );
  }

  return (
    <Card
      variant="glass"
      className="fade-in"
      style={{
        padding: isNarrowPhone ? "16px 14px" : "18px",
        borderRadius: 24,
        display: "grid",
        gap: 12,
        border: `1px solid ${activeCount > 0 ? `${T.status.purple}28` : T.border.subtle}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 6 }}>
            Sign-up bonuses
          </div>
          <div style={{ fontSize: 14, fontWeight: 900, color: T.text.primary, lineHeight: 1.2 }}>
            {activeCount > 0 ? `${activeCount} active ${activeCount === 1 ? "bonus" : "bonuses"} tracked` : "Track welcome offers by deadline"}
          </div>
          <div style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.5, marginTop: 5, maxWidth: 560 }}>
            Add the required spend and deadline. Catalyst auto-updates from linked-card purchases and ranks active bonuses against normal rewards.
          </div>
        </div>
        <button type="button" onClick={() => { setShowForm(!showForm); haptic.selection(); }} style={pillButtonStyle}>
          {showForm ? "Close" : "Add bonus"}
        </button>
      </div>

      {showForm && (
        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1.2fr) repeat(2, minmax(0, 0.8fr))", gap: 10 }}>
            <select data-unstyled="true" value={form.cardId} onChange={(event) => setForm((prev) => ({ ...prev, cardId: event.target.value }))} aria-label="Bonus card" style={inputStyle}>
              <option value="">Choose card</option>
              {activeCreditCards.map((card) => <option key={card.id} value={card.id}>{getShortCardLabel(activeCreditCards, card) || card.name}</option>)}
            </select>
            <input type="number" inputMode="decimal" value={form.rewardAmount} onChange={(event) => setForm((prev) => ({ ...prev, rewardAmount: event.target.value }))} placeholder="Bonus amount" aria-label="Bonus amount" style={inputStyle} />
            <select data-unstyled="true" value={form.rewardCurrency} onChange={(event) => setForm((prev) => ({ ...prev, rewardCurrency: event.target.value }))} aria-label="Bonus currency" style={inputStyle}>
              {BONUS_CURRENCIES.map((currency) => <option key={currency.id} value={currency.id}>{currency.label}</option>)}
            </select>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))", gap: 10 }}>
            <input type="number" inputMode="decimal" value={form.spendRequired} onChange={(event) => setForm((prev) => ({ ...prev, spendRequired: event.target.value }))} placeholder="Spend required" aria-label="Spend required" style={inputStyle} />
            <input type="date" value={form.startDate} onChange={(event) => setForm((prev) => ({ ...prev, startDate: event.target.value }))} aria-label="Bonus start date" style={inputStyle} />
            <input type="date" value={form.endDate} onChange={(event) => setForm((prev) => ({ ...prev, endDate: event.target.value }))} aria-label="Bonus deadline" style={inputStyle} />
            <input type="number" inputMode="decimal" value={form.manualSpent} onChange={(event) => setForm((prev) => ({ ...prev, manualSpent: event.target.value }))} placeholder="Manual spent" aria-label="Manual spent" style={inputStyle} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "minmax(0, 1fr) auto", gap: 10 }}>
            <input value={form.notes} onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))} placeholder="Optional note" aria-label="Bonus note" style={inputStyle} />
            <button type="button" onClick={saveBonus} style={{ minHeight: 44, padding: "0 16px", borderRadius: 14, border: "none", background: T.accent.primary, color: "#fff", fontSize: 13, fontWeight: 900, cursor: "pointer" }}>
              Save bonus
            </button>
          </div>
        </div>
      )}

      {progressList.length > 0 && (
        <div style={{ display: "grid", gap: 10 }}>
          {progressList.slice(0, 3).map((item) => {
            const tone = item.status === "expired" ? T.status.red : item.status === "behind" ? T.status.amber : item.status === "completed" ? T.status.green : T.status.purple;
            const statusLabel = item.status === "completed" ? "Goal hit" : item.status === "expired" ? "Expired" : item.status === "behind" ? "Needs more spend" : "On track";
            return (
              <div key={item.bonus.id} style={{ padding: 12, borderRadius: 16, border: `1px solid ${tone}24`, background: `${tone}10`, display: "grid", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 900, color: T.text.primary, lineHeight: 1.2 }}>
                      {item.card ? getShortCardLabel(activeCreditCards, item.card) || item.card.name : item.bonus.cardName || "Card bonus"}
                    </div>
                    <div style={{ fontSize: 11, fontWeight: 750, color: T.text.secondary, marginTop: 3 }}>
                      {formatRewardAmount(item.bonus.rewardAmount, item.bonus.rewardCurrency)} after {formatMoney(item.bonus.spendRequired)}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    <span style={{ padding: "4px 8px", borderRadius: 999, background: `${tone}18`, color: tone, fontSize: 10, fontWeight: 900, whiteSpace: "nowrap" }}>
                      {statusLabel}
                    </span>
                    <button type="button" onClick={() => onChange(bonuses.filter((bonus) => bonus.id !== item.bonus.id))} style={{ border: "none", background: "transparent", color: T.text.dim, fontSize: 11, fontWeight: 850, cursor: "pointer" }}>
                      Remove
                    </button>
                  </div>
                </div>
                <div style={{ height: 8, borderRadius: 999, background: T.bg.surface, overflow: "hidden", border: `1px solid ${T.border.subtle}` }}>
                  <div style={{ width: `${item.progressPct}%`, height: "100%", background: tone }} />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: isNarrowPhone ? "1fr" : "repeat(4, minmax(0, 1fr))", gap: 8 }}>
                  <MiniStat label="Spent" value={formatMoney(item.totalSpend)} />
                  <MiniStat label="Left" value={formatMoney(item.remainingSpend)} />
                  <MiniStat label="Pace" value={item.daysLeft === null ? "No deadline" : `${formatMoney(item.requiredDailySpend)}/day`} />
                  <MiniStat label="Bonus yield" value={`${item.bonusYield}%`} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 9, fontWeight: 800, color: T.text.dim, textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</div>
      <div style={{ fontSize: 12, fontWeight: 900, color: T.text.primary, marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</div>
    </div>
  );
}

const inputStyle = {
  minHeight: 44,
  borderRadius: 14,
  border: `1px solid ${T.border.default}`,
  background: T.bg.surface,
  color: T.text.primary,
  padding: "0 12px",
  fontSize: 13,
  fontWeight: 800,
} as const;

const pillButtonStyle = {
  minHeight: 38,
  padding: "0 14px",
  borderRadius: 999,
  border: `1px solid ${T.status.purple}30`,
  background: `${T.status.purple}12`,
  color: T.status.purple,
  fontSize: 12,
  fontWeight: 900,
  cursor: "pointer",
} as const;
