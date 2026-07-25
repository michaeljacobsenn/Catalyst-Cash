import type { Card } from "../types/index.js";

export type CardBenefitCadence = "monthly" | "quarterly" | "semiannual" | "annual" | "one_time";
export type CardBenefitStatus = "active" | "used" | "expired" | "paused";

export interface CardBenefitCredit {
  id: string;
  cardId?: string | null;
  cardName: string;
  name: string;
  amount: number;
  usedAmount: number;
  cadence: CardBenefitCadence;
  nextReset?: string | null;
  expiresAt?: string | null;
  merchantName?: string | null;
  category?: string | null;
  notes?: string | null;
  source?: "manual" | "template" | "issuer" | null;
  status: CardBenefitStatus;
}

export const CARD_BENEFITS_KEY = "card-benefit-credits";

function cleanText(value: unknown) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text || null;
}

function cleanMoney(value: unknown) {
  const number = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : 0;
}

function cleanDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) ? text : null;
}

function cleanCadence(value: unknown): CardBenefitCadence {
  if (value === "monthly" || value === "quarterly" || value === "semiannual" || value === "one_time") return value;
  return "annual";
}

function cleanStatus(value: unknown): CardBenefitStatus {
  if (value === "used" || value === "expired" || value === "paused") return value;
  return "active";
}

function fallbackId(index: number, cardName: string, name: string) {
  const seed = `${cardName}-${name}-${index}`.toLowerCase();
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `benefit-${hash.toString(36)}`;
}

export function normalizeCardBenefitCredits(value: unknown): CardBenefitCredit[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    const cardName = cleanText(raw.cardName);
    const name = cleanText(raw.name);
    if (!cardName || !name) return [];

    const amount = cleanMoney(raw.amount);
    const usedAmount = Math.min(amount, cleanMoney(raw.usedAmount));
    return [{
      id: cleanText(raw.id) || fallbackId(index, cardName, name),
      cardId: cleanText(raw.cardId),
      cardName,
      name,
      amount,
      usedAmount,
      cadence: cleanCadence(raw.cadence),
      nextReset: cleanDate(raw.nextReset),
      expiresAt: cleanDate(raw.expiresAt),
      merchantName: cleanText(raw.merchantName),
      category: cleanText(raw.category),
      notes: cleanText(raw.notes),
      source: raw.source === "issuer" || raw.source === "template" || raw.source === "manual" ? raw.source : "manual",
      status: cleanStatus(raw.status),
    }];
  });
}

export interface CardBenefitAggregate {
  totalValue: number;
  usedValue: number;
  remainingValue: number;
  benefits: CardBenefitCredit[];
}

/**
 * Groups benefit credits per card, keyed by both card id and lowercased card name
 * so callers can match whichever they hold. Credits are what offset an annual fee,
 * so chat and audits must aggregate them identically or the same card can produce
 * different keep/close verdicts on each surface.
 *
 * Expired credits are excluded: they cannot offset an upcoming fee.
 */
export function aggregateCardBenefitCreditsByCard(value: unknown): Map<string, CardBenefitAggregate> {
  const byKey = new Map<string, CardBenefitAggregate>();
  for (const benefit of normalizeCardBenefitCredits(value)) {
    if (benefit.status === "expired") continue;
    const keys = [benefit.cardId ? String(benefit.cardId) : "", String(benefit.cardName || "").toLowerCase()];
    for (const key of keys) {
      if (!key) continue;
      const current = byKey.get(key) || { totalValue: 0, usedValue: 0, remainingValue: 0, benefits: [] };
      current.totalValue = Math.round((current.totalValue + benefit.amount) * 100) / 100;
      current.usedValue = Math.round((current.usedValue + benefit.usedAmount) * 100) / 100;
      current.remainingValue = Math.round(Math.max(0, current.totalValue - current.usedValue) * 100) / 100;
      current.benefits.push(benefit);
      byKey.set(key, current);
    }
  }
  return byKey;
}

export function summarizeCardBenefitCredits(value: unknown, referenceDate = new Date()) {
  const benefits = normalizeCardBenefitCredits(value);
  const today = referenceDate.toISOString().slice(0, 10);
  const active = benefits.filter((benefit) => benefit.status === "active" && (!benefit.expiresAt || benefit.expiresAt >= today));
  const totalAvailable = active.reduce((sum, benefit) => sum + Math.max(0, benefit.amount - benefit.usedAmount), 0);
  const nextExpiring = [...active]
    .filter((benefit) => benefit.expiresAt)
    .sort((a, b) => String(a.expiresAt).localeCompare(String(b.expiresAt)))[0] || null;

  return {
    total: benefits.length,
    active: active.length,
    totalAvailable: Math.round(totalAvailable * 100) / 100,
    nextExpiring,
    hasCreditsToUse: totalAvailable > 0,
  };
}

export function suggestBenefitTemplatesForCard(card: Card): CardBenefitCredit[] {
  const name = cleanText(card?.name) || "";
  const id = cleanText(card?.id);
  const templates: Array<Pick<CardBenefitCredit, "name" | "amount" | "cadence" | "category" | "notes">> = [];

  if (/sapphire reserve/i.test(name)) {
    templates.push({
      name: "Travel credit",
      amount: 300,
      cadence: "annual",
      category: "travel",
      notes: "Verify current issuer terms before relying on this credit.",
    });
  }
  if (/platinum card/i.test(name) && /american express/i.test(name)) {
    templates.push({
      name: "Issuer statement credits",
      amount: 0,
      cadence: "monthly",
      category: "travel",
      notes: "Add each credit you actually use; Amex credits vary by enrollment and merchant.",
    });
  }
  if (/gold/i.test(name) && /american express/i.test(name)) {
    templates.push({
      name: "Dining and rideshare credits",
      amount: 0,
      cadence: "monthly",
      category: "dining",
      notes: "Add only enrolled credits that match your issuer terms.",
    });
  }

  return templates.map((template, index) => ({
    id: fallbackId(index, name, template.name),
    cardId: id,
    cardName: name,
    name: template.name,
    amount: template.amount,
    usedAmount: 0,
    cadence: template.cadence,
    nextReset: null,
    expiresAt: null,
    merchantName: null,
    category: template.category || null,
    notes: template.notes || null,
    source: "template",
    status: "active",
  }));
}
