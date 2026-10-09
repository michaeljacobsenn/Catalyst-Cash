import { buildDecisionSnapshot } from "../../../../shared/decisionSnapshot.js";
import { buildDeterministicScenarioPacket } from "../../../../shared/financialScenarios.js";

import type { CompactFinancialBrief } from "./transport";

export type AskAiDataIntent = "unknown" | "broad" | "cash" | "debt" | "cards" | "recurring" | "investing" | "tax";

const SECTION_RULES: Record<Exclude<AskAiDataIntent, "unknown" | "broad">, string[]> = {
  cash: ["profile", "snapshot", "cash", "income", "bankAccounts", "nearTerm", "budget", "renewals", "debt", "credit"],
  debt: ["profile", "snapshot", "cash", "income", "credit", "debt", "cards", "bankAccounts", "nearTerm", "budget", "planning"],
  cards: ["credit", "debt", "cards", "cardReview", "ledger", "bankAccounts", "nearTerm", "rewards", "rewardsComparison"],
  recurring: ["cash", "bankAccounts", "nearTerm", "budget", "renewals", "detectedSubscriptions", "ledger"],
  investing: ["profile", "snapshot", "cash", "income", "credit", "debt", "bankAccounts", "nearTerm", "budget", "portfolio", "planning"],
  tax: ["profile", "cash", "income", "bankAccounts", "nearTerm", "budget", "portfolio", "planning"],
};

function classifyIntents(message: string): AskAiDataIntent[] {
  const text = String(message || "").toLowerCase().trim();
  if (!text) return ["unknown"];
  if (/\b(how am i|overall|everything|full picture|financial health|financial overview|what should i do)\b/.test(text)) return ["broad"];
  const intents: AskAiDataIntent[] = [];
  const rewardsChoice = /\b(?:which|what)\b.{0,80}\b(?:use|choose|pick|pay with)\b|\b(?:maximize|optim(?:al|ize))\b.{0,80}\b(?:earnings?|rewards?|points?|miles?|grocer\w*|dining|gas|travel|shopping)\b/.test(text);
  if (/\b(cash|checking|savings|available|afford|purchase|buy|runway|emergency fund|paycheck|budget)\b/.test(text)) intents.push("cash");
  if (/\b(debt|apr|payoff|loan|minimum payment|balance transfer|utilization)\b/.test(text)) intents.push("debt");
  if (rewardsChoice || /\b(card|reward|points|miles|annual fee|statement close|credit limit|promo)\b/.test(text)) intents.push("cards");
  if (/\b(subscriptions?|renew(?:al|als|ing|s)?|recurring|monthly bills?|cancel|merchant)\b/.test(text)) intents.push("recurring");
  if (/\b(invest|portfolio|roth|401k|401\(k\)|hsa|brokerage|retirement|allocation)\b/.test(text)) intents.push("investing");
  if (/\b(tax|withholding|quarterly|contractor|1099|filing|deduction)\b/.test(text)) intents.push("tax");
  return intents.length > 0 ? [...new Set(intents)] : ["unknown"];
}

function projectProfile(profile: CompactFinancialBrief["profile"], intents: AskAiDataIntent[]) {
  const broad = intents.includes("broad");
  const needsIncomeContext = broad || intents.some((intent) => ["cash", "debt", "investing", "tax"].includes(intent));
  const needsDemographics = broad || intents.includes("investing") || intents.includes("tax");
  return {
    preferredName: broad ? profile.preferredName : "",
    payFrequency: needsIncomeContext ? profile.payFrequency : "",
    incomeType: needsIncomeContext ? profile.incomeType : "",
    housingType: broad || intents.includes("cash") || intents.includes("tax") ? profile.housingType : "",
    intents: broad ? profile.intents : [],
    primaryIntent: broad ? profile.primaryIntent : null,
    moneyFeeling: broad ? profile.moneyFeeling : null,
    birthYear: needsDemographics ? profile.birthYear : null,
    age: needsDemographics ? profile.age : null,
    stateCode: broad || intents.includes("tax") ? profile.stateCode : "",
  };
}

function buildBriefSnapshot(brief: Partial<CompactFinancialBrief> & Pick<CompactFinancialBrief, "generatedAt" | "currencyCode">) {
  type SnapshotField = {
    key: string;
    value: unknown;
    unit?: string | null;
    source?: string;
    observedAt?: string | null;
    verifiedAt?: string | null;
    confidence?: string;
    maxAgeDays?: number;
  };
  const fields: SnapshotField[] = [];
  const add = (key: string, value: unknown, options: Omit<SnapshotField, "key" | "value"> = {}) => {
    if (value == null || value === "") return;
    fields.push({ key, value, ...options });
  };
  const snapshotObservedAt = brief.snapshotDate || brief.generatedAt;
  add("cash.checking", brief.cash?.checking, { unit: brief.currencyCode, source: "audit", observedAt: snapshotObservedAt });
  add("cash.available", brief.cash?.available, { unit: brief.currencyCode, source: "derived", observedAt: snapshotObservedAt });
  add("cash.emergencyFloor", brief.cash?.emergencyFloor, { unit: brief.currencyCode, source: "user", observedAt: snapshotObservedAt });
  add("debt.total", brief.debt?.totalDebt, { unit: brief.currencyCode, source: "derived", observedAt: snapshotObservedAt });
  add("credit.overallUtilization", brief.credit?.overallUtilization, { unit: "percent", source: "derived", observedAt: snapshotObservedAt });
  add("portfolio.totalTrackedInvestments", brief.portfolio?.totalTrackedInvestments, { unit: brief.currencyCode, source: "derived", observedAt: snapshotObservedAt });

  for (const account of brief.bankAccounts || []) {
    add(`bank.${account.id}.balance`, account.balance, {
      unit: brief.currencyCode,
      source: account.reconnectRequired ? "user_reconnect_fallback" : account.plaidLinked ? "plaid" : "user",
      observedAt: account.observedAt || null,
      confidence: account.reconnectRequired ? "low" : "high",
    });
  }
  for (const card of brief.cards || []) {
    add(`card.${card.id}.balance`, card.balance, {
      unit: brief.currencyCode,
      source: card.reconnectRequired ? "user_reconnect_fallback" : card.plaidLinked ? "plaid" : "user",
      observedAt: card.balanceObservedAt || null,
      confidence: card.reconnectRequired ? "low" : "high",
    });
    add(`card.${card.id}.promoExpiresAt`, card.promoAprExp, {
      source: "user",
      observedAt: snapshotObservedAt,
    });
  }
  const policy = brief.planning?.policy;
  add("policy.taxYear", policy?.taxYear, {
    source: "policy_catalog",
    verifiedAt: policy?.verifiedAt || null,
    confidence: policy?.status === "verified" ? "high" : "low",
  });

  return buildDecisionSnapshot({
    asOf: brief.generatedAt,
    currencyCode: brief.currencyCode,
    fields,
  });
}

export function projectFinancialBriefForIntent(brief: CompactFinancialBrief, latestUserMessage: string): CompactFinancialBrief {
  const intents = classifyIntents(latestUserMessage);
  const allSections = Object.keys(brief).filter((key) => !["generatedAt", "snapshotDate", "currencyCode"].includes(key));
  const included = intents.includes("broad")
    ? allSections
    : intents.includes("unknown")
      ? []
      : [...new Set(intents.flatMap((intent) => intent === "unknown" || intent === "broad" ? [] : SECTION_RULES[intent]))]
          .filter((section) => section in brief);
  if ("rewardsComparison" in brief && !included.includes("rewardsComparison")) {
    included.push("rewardsComparison");
  }
  const projected: Record<string, unknown> = {
    generatedAt: brief.generatedAt,
    snapshotDate: brief.snapshotDate,
    currencyCode: brief.currencyCode,
  };
  for (const section of included) projected[section] = brief[section as keyof CompactFinancialBrief];
  if (included.includes("profile")) projected.profile = projectProfile(brief.profile, intents);
  const omitted = allSections.filter((section) => !included.includes(section));
  const requiresClarification = intents.includes("unknown");
  projected.dataUse = {
    intent: intents.join("+"),
    includedSections: [...new Set(included)].sort(),
    omittedSections: omitted.sort(),
    requiresClarification,
    disclosure: requiresClarification
      ? "Only rewards authorization status was sent because the request was not recognized; ask a clarifying question."
      : `Used ${included.length} relevant financial sections; omitted ${omitted.length} unrelated sections.`,
  };
  if (!requiresClarification) {
    projected.decisionSnapshot = buildBriefSnapshot(projected as unknown as CompactFinancialBrief);
    if (intents.some((intent) => ["broad", "cash", "debt", "cards", "investing", "tax"].includes(intent))) {
      projected.scenarios = buildDeterministicScenarioPacket(projected);
    }
  }
  return projected as unknown as CompactFinancialBrief;
}
