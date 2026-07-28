import type {
  AnnualFeeRecordBinding,
  AnnualFeeSource,
  Card,
} from "../types/index.js";
import { getCardAnnualFeeEvidence } from "./rewardsCatalog.js";

const HASH_PATTERN = /^[a-f0-9]{64}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const MAX_ANNUAL_FEE = 100_000;

interface AnnualFeeEvidence {
  eligible?: boolean;
  cardKey?: string | null;
  annualFee?: number | null;
  evidenceObservedAt?: string | null;
  rowFactHash?: string | null;
  claimSetHash?: string | null;
}

type AnnualFeeEvidenceResolver = (
  cardNameOrKey: string,
  referenceDate?: Date,
) => AnnualFeeEvidence;

export interface DecisionEligibleAnnualFee {
  amount: number;
  currencyCode: string;
  source: Exclude<AnnualFeeSource, "legacy_unknown">;
  cardKey: string | null;
}

export interface AnnualFeeDecisionOptions {
  currencyCode?: string | null | undefined;
  referenceDate?: Date;
  evidenceResolver?: AnnualFeeEvidenceResolver;
}

function cleanCurrencyCode(value: unknown) {
  const code = String(value || "").trim().toUpperCase();
  return CURRENCY_PATTERN.test(code) ? code : null;
}

function cleanIsoTimestamp(value: unknown) {
  const text = String(value || "").trim();
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === text
    ? text
    : null;
}

export function parseAnnualFeeAmount(value: unknown) {
  if (value == null) return null;
  const normalized = typeof value === "string"
    ? value.trim().replace(/[$,\s]/g, "")
    : value;
  if (normalized === "") return null;
  if (typeof normalized === "string" && !/^\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount >= 0 && amount <= MAX_ANNUAL_FEE
    ? Math.round(amount * 100) / 100
    : null;
}

function isAnnualFeeRecordBinding(value: unknown): value is AnnualFeeRecordBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const binding = value as Record<string, unknown>;
  return binding.surfaceId === "REWARDS_CATALOG"
    && typeof binding.cardKey === "string"
    && binding.cardKey.trim().length > 0
    && cleanIsoTimestamp(binding.observedAt) != null
    && HASH_PATTERN.test(String(binding.rowFactHash || ""))
    && HASH_PATTERN.test(String(binding.claimSetHash || ""));
}

function cleanAnnualFeeSource(value: unknown): AnnualFeeSource {
  if (value === "user_confirmed" || value === "record_bound") return value;
  return "legacy_unknown";
}

export function normalizeCardAnnualFeeProvenance(card: Card): Card {
  const source = cleanAnnualFeeSource(card?.annualFeeSource);
  const currencyCode = cleanCurrencyCode(card?.annualFeeCurrencyCode);
  if (source === "user_confirmed" && currencyCode) {
    return {
      ...card,
      annualFeeSource: "user_confirmed",
      annualFeeCurrencyCode: currencyCode,
      annualFeeRecordBinding: null,
    };
  }
  if (source === "record_bound"
    && currencyCode
    && isAnnualFeeRecordBinding(card?.annualFeeRecordBinding)) {
    return {
      ...card,
      annualFeeSource: "record_bound",
      annualFeeCurrencyCode: currencyCode,
      annualFeeRecordBinding: { ...card.annualFeeRecordBinding },
    };
  }
  return {
    ...card,
    annualFeeSource: "legacy_unknown",
    annualFeeCurrencyCode: null,
    annualFeeRecordBinding: null,
  };
}

export function normalizeCardsAnnualFeeProvenance(cards: Card[] = []) {
  return cards.map((card) => normalizeCardAnnualFeeProvenance(card));
}

export function setUserConfirmedAnnualFee(
  card: Card,
  annualFee: unknown,
  currencyCode = "USD",
): Card {
  return {
    ...card,
    annualFee: parseAnnualFeeAmount(annualFee),
    annualFeeSource: "user_confirmed",
    annualFeeCurrencyCode: cleanCurrencyCode(currencyCode),
    annualFeeRecordBinding: null,
  };
}

export function bindCurrentCatalogAnnualFee(
  card: Card,
  options: {
    referenceDate?: Date;
    evidenceResolver?: AnnualFeeEvidenceResolver;
  } = {},
): Card | null {
  const referenceDate = options.referenceDate || new Date();
  const resolver = options.evidenceResolver || getCardAnnualFeeEvidence;
  const evidence = resolver(String(card?.name || ""), referenceDate);
  const amount = parseAnnualFeeAmount(evidence?.annualFee);
  const observedAt = cleanIsoTimestamp(evidence?.evidenceObservedAt);
  if (!evidence?.eligible
    || !evidence.cardKey
    || amount == null
    || !observedAt
    || !HASH_PATTERN.test(String(evidence.rowFactHash || ""))
    || !HASH_PATTERN.test(String(evidence.claimSetHash || ""))) {
    return null;
  }
  return {
    ...card,
    annualFee: amount,
    annualFeeSource: "record_bound",
    annualFeeCurrencyCode: "USD",
    annualFeeRecordBinding: {
      surfaceId: "REWARDS_CATALOG",
      cardKey: evidence.cardKey,
      observedAt,
      rowFactHash: String(evidence.rowFactHash),
      claimSetHash: String(evidence.claimSetHash),
    },
  };
}

export function getDecisionEligibleAnnualFee(
  card: Card,
  options: AnnualFeeDecisionOptions = {},
): DecisionEligibleAnnualFee | null {
  const amount = parseAnnualFeeAmount(card?.annualFee);
  const source = cleanAnnualFeeSource(card?.annualFeeSource);
  const storedCurrency = cleanCurrencyCode(card?.annualFeeCurrencyCode);
  const requestedCurrency = cleanCurrencyCode(options.currencyCode);
  if (amount == null
    || !storedCurrency
    || !requestedCurrency
    || storedCurrency !== requestedCurrency
    || source === "legacy_unknown") {
    return null;
  }

  if (source === "user_confirmed") {
    return {
      amount,
      currencyCode: storedCurrency,
      source,
      cardKey: null,
    };
  }

  const binding = card?.annualFeeRecordBinding;
  if (!isAnnualFeeRecordBinding(binding) || storedCurrency !== "USD") return null;
  const referenceDate = options.referenceDate || new Date();
  const resolver = options.evidenceResolver || getCardAnnualFeeEvidence;
  const evidence = resolver(String(card?.name || ""), referenceDate);
  const currentAmount = parseAnnualFeeAmount(evidence?.annualFee);
  if (!evidence?.eligible
    || evidence.cardKey !== binding.cardKey
    || currentAmount !== amount
    || evidence.evidenceObservedAt !== binding.observedAt
    || evidence.rowFactHash !== binding.rowFactHash
    || evidence.claimSetHash !== binding.claimSetHash) {
    return null;
  }
  return {
    amount,
    currencyCode: storedCurrency,
    source,
    cardKey: binding.cardKey,
  };
}

function annualFeeProvenanceRank(card: Card) {
  const normalized = normalizeCardAnnualFeeProvenance(card);
  const decision = getDecisionEligibleAnnualFee(normalized, {
    currencyCode: normalized.annualFeeCurrencyCode,
  });
  if (decision?.source === "user_confirmed") return 3;
  if (decision?.source === "record_bound") return 2;
  return normalized.annualFee != null ? 1 : 0;
}

export function mergeCardAnnualFeeProvenance(
  preferred: Card,
  incoming: Card,
): Pick<Card, "annualFee" | "annualFeeSource" | "annualFeeCurrencyCode" | "annualFeeRecordBinding"> {
  const normalizedPreferred = normalizeCardAnnualFeeProvenance(preferred);
  const normalizedIncoming = normalizeCardAnnualFeeProvenance(incoming);
  const selected = annualFeeProvenanceRank(normalizedIncoming) > annualFeeProvenanceRank(normalizedPreferred)
    ? normalizedIncoming
    : normalizedPreferred;
  return {
    annualFee: selected.annualFee ?? null,
    annualFeeSource: selected.annualFeeSource ?? "legacy_unknown",
    annualFeeCurrencyCode: selected.annualFeeCurrencyCode ?? null,
    annualFeeRecordBinding: selected.annualFeeRecordBinding ?? null,
  };
}
