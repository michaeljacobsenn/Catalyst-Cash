import { resolveKnownCardProductIdentity } from "./cardProductIdentity.js";

export type IssuerBoostKey = "bank_of_america" | "us_bank";

export type IssuerBoostSelection =
  | { program: "bofa_preferred_rewards"; tier: "gold" | "platinum" | "platinum_honors" }
  | { program: "us_bank_smartly"; tier: "balance_10k" | "balance_50k" | "balance_100k" };

export type IssuerBoostSettings = Partial<Record<IssuerBoostKey, IssuerBoostSelection>>;

export interface IssuerBoostResolution {
  factor: number;
  tierLabel: string;
  programLabel: string;
  cap: number | null;
  capPeriod: string | null;
  capKey: string | null;
}

const BOFA_ELIGIBLE_CARD_NAMES = new Set([
  "bank of america customized cash rewards",
  "bank of america unlimited cash rewards",
  "bank of america travel rewards",
  "bank of america premium rewards",
  "bank of america premium rewards elite",
]);

// Bank of America legacy Preferred Rewards percentages:
// https://www.bankofamerica.com/preferred-rewards/increasing-preferred-rewards-with-credit-cards/
const BOFA_PREFERRED_REWARDS_TIERS = {
  gold: { factor: 1.25, label: "Gold" },
  platinum: { factor: 1.5, label: "Platinum" },
  platinum_honors: { factor: 1.75, label: "Platinum Honors" },
} as const;

// Current U.S. Bank Smartly earning tiers and shared $10,000 billing-cycle cap:
// https://rewards.usbank.com/benefits/card/SmartlySigBenefits/program-rules
const US_BANK_SMARTLY_TIERS = {
  balance_10k: { factor: 1.25, label: "$10k–$49,999" },
  balance_50k: { factor: 1.5, label: "$50k–$99,999" },
  balance_100k: { factor: 2, label: "$100k+" },
} as const;

const US_BANK_SMARTLY_EXCLUDED_CATEGORIES = new Set([
  "education",
  "school",
  "gift_card",
  "gift_cards",
  "insurance",
  "tax",
]);

let activeIssuerBoosts: IssuerBoostSettings = {};

function normalizeCardName(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(credit card|card)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sanitizeSelection(value: unknown): IssuerBoostSelection | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<IssuerBoostSelection>;
  if (
    candidate.program === "bofa_preferred_rewards" &&
    (candidate.tier === "gold" || candidate.tier === "platinum" || candidate.tier === "platinum_honors")
  ) {
    return { program: candidate.program, tier: candidate.tier };
  }
  if (
    candidate.program === "us_bank_smartly" &&
    (candidate.tier === "balance_10k" || candidate.tier === "balance_50k" || candidate.tier === "balance_100k")
  ) {
    return { program: candidate.program, tier: candidate.tier };
  }
  return null;
}

export function sanitizeIssuerBoosts(value: unknown): IssuerBoostSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Partial<Record<IssuerBoostKey, unknown>>;
  const bankOfAmerica = sanitizeSelection(source.bank_of_america);
  const usBank = sanitizeSelection(source.us_bank);
  return {
    ...(bankOfAmerica?.program === "bofa_preferred_rewards" ? { bank_of_america: bankOfAmerica } : {}),
    ...(usBank?.program === "us_bank_smartly" ? { us_bank: usBank } : {}),
  };
}

export function setActiveIssuerBoosts(value: unknown) {
  activeIssuerBoosts = sanitizeIssuerBoosts(value);
}

export function getActiveIssuerBoosts() {
  return activeIssuerBoosts;
}

export function getIssuerBoostKeyForCard(cardName: unknown, institution?: unknown): IssuerBoostKey | null {
  const knownIdentity = resolveKnownCardProductIdentity({ name: cardName, institution });
  const normalizedCard = normalizeCardName(knownIdentity?.catalogKey || cardName);
  const normalizedInstitution = normalizeCardName(institution);
  if (BOFA_ELIGIBLE_CARD_NAMES.has(normalizedCard) || normalizedInstitution === "bank of america") return "bank_of_america";
  if (normalizedCard === "u s bank smartly visa signature" || normalizedInstitution === "us bank" || normalizedInstitution === "u s bank") return "us_bank";
  return null;
}

function isSmartlyBonusEligible(category: unknown, merchantProfile: Record<string, unknown> = {}) {
  const normalizedCategory = String(category || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (US_BANK_SMARTLY_EXCLUDED_CATEGORIES.has(normalizedCategory)) return false;
  const merchantText = [merchantProfile.merchantName, merchantProfile.merchantBrand, merchantProfile.merchantType]
    .map((value) => String(value || "").toLowerCase())
    .join(" ");
  return !/\b(gift\s*card|tuition|school|insurance|tax|irs|plastiq|melio|bill\.com)\b/.test(merchantText);
}

export function resolveIssuerBoost({ cardName, category, merchantProfile, settings = activeIssuerBoosts }: {
  cardName: unknown;
  category: unknown;
  merchantProfile?: Record<string, unknown>;
  settings?: IssuerBoostSettings;
}): IssuerBoostResolution | null {
  const knownIdentity = resolveKnownCardProductIdentity({ name: cardName });
  const normalizedCard = normalizeCardName(knownIdentity?.catalogKey || cardName);
  if (BOFA_ELIGIBLE_CARD_NAMES.has(normalizedCard)) {
    const selection = settings.bank_of_america;
    if (selection?.program !== "bofa_preferred_rewards") return null;
    const tier = BOFA_PREFERRED_REWARDS_TIERS[selection.tier];
    return { factor: tier.factor, tierLabel: tier.label, programLabel: "Preferred Rewards", cap: null, capPeriod: null, capKey: null };
  }
  if (normalizedCard === "u s bank smartly visa signature") {
    const selection = settings.us_bank;
    if (selection?.program !== "us_bank_smartly" || !isSmartlyBonusEligible(category, merchantProfile)) return null;
    const tier = US_BANK_SMARTLY_TIERS[selection.tier];
    return { factor: tier.factor, tierLabel: tier.label, programLabel: "Smartly", cap: 10000, capPeriod: "statement", capKey: "issuer-boost" };
  }
  return null;
}

export function formatIssuerBoostAttribution(effectiveYield: number, boost: IssuerBoostResolution | null) {
  if (!boost) return null;
  const formattedYield = Number(effectiveYield).toFixed(Number(effectiveYield) % 1 === 0 ? 0 : 2);
  return `${formattedYield}% with ${boost.tierLabel}`;
}
