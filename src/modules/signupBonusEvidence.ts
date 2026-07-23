import type {
  SignupBonus,
  SignupBonusManualSpendEvidence,
  SignupBonusPlannedSpendEvidence,
  SignupBonusTransaction,
} from "./signupBonusTypes.js";

const TERMS_FINGERPRINT_PATTERN = /^sb1-[0-9a-f]{16}$/;
const SAFE_CATALOG_VERSION_PATTERN = /^[A-Za-z0-9._:-]{1,80}$/;

function toFiniteNumber(value: unknown) {
  const parsed = typeof value === "string" ? Number(value.replace(/[^0-9.-]/g, "")) : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundMoney(value: unknown) {
  return Math.round(Math.max(0, toFiniteNumber(value)) * 100) / 100;
}

export function normalizeSignupBonusEvidenceDate(value: unknown) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year = 0, month = 0, day = 0] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return Number.isFinite(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? text
    : null;
}

export function signupBonusDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDaysToSignupBonusDate(dateKey: string, days: number) {
  const normalized = normalizeSignupBonusEvidenceDate(dateKey);
  if (!normalized) return null;
  const date = new Date(`${normalized}T12:00:00`);
  date.setDate(date.getDate() + days);
  return signupBonusDateKey(date);
}

function canonicalText(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function stableFingerprint(parts: unknown[]) {
  const text = parts.map((part) => String(part ?? "").trim()).join("\u001f");
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `sb1-${hash.toString(16).padStart(16, "0")}`;
}

export function isSignupBonusFingerprint(value: unknown): value is string {
  return TERMS_FINGERPRINT_PATTERN.test(String(value || "").trim());
}

export function buildSignupBonusTermsFingerprint({
  cardId,
  rewardAmount,
  rewardCurrency,
  spendRequired,
  startDate,
  endDate,
}: Pick<SignupBonus, "cardId" | "rewardAmount" | "rewardCurrency" | "spendRequired" | "startDate" | "endDate">) {
  return stableFingerprint([
    "approved-terms",
    String(cardId || "").trim(),
    roundMoney(rewardAmount).toFixed(2),
    String(rewardCurrency || "CASH").trim().toUpperCase(),
    roundMoney(spendRequired).toFixed(2),
    normalizeSignupBonusEvidenceDate(startDate) || "",
    normalizeSignupBonusEvidenceDate(endDate) || "",
  ]);
}

export function buildSignupBonusCatalogTermsFingerprint({
  id,
  rewardAmount,
  rewardCurrency,
  spendRequired,
  spendWindowDays,
  verifiedAt,
  source,
  catalogVersion,
}: {
  id: unknown;
  rewardAmount: unknown;
  rewardCurrency: unknown;
  spendRequired: unknown;
  spendWindowDays: unknown;
  verifiedAt: unknown;
  source: unknown;
  catalogVersion: unknown;
}) {
  return stableFingerprint([
    "catalog-reference",
    String(id || "").trim(),
    roundMoney(rewardAmount).toFixed(2),
    String(rewardCurrency || "CASH").trim().toUpperCase(),
    roundMoney(spendRequired).toFixed(2),
    Math.max(0, Math.round(toFiniteNumber(spendWindowDays))),
    normalizeSignupBonusEvidenceDate(verifiedAt) || "",
    normalizeSignupBonusSourceUrl(source) || "",
    normalizeSignupBonusCatalogVersion(catalogVersion) || "",
  ]);
}

export function normalizeSignupBonusSourceUrl(value: unknown) {
  const text = String(value || "").trim();
  if (!text || text.length > 500) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function normalizeSignupBonusCatalogVersion(value: unknown) {
  const text = String(value || "").trim();
  return SAFE_CATALOG_VERSION_PATTERN.test(text) ? text : null;
}

export function buildSignupBonusManualSpendEvidence({
  cardId,
  amount,
  transactionDate,
  merchant,
  recordedAt,
}: {
  cardId: unknown;
  amount: unknown;
  transactionDate: unknown;
  merchant: unknown;
  recordedAt: unknown;
}): SignupBonusManualSpendEvidence | null {
  const normalizedAmount = roundMoney(amount);
  const normalizedDate = normalizeSignupBonusEvidenceDate(transactionDate);
  const normalizedRecordedAt = normalizeSignupBonusEvidenceDate(recordedAt);
  const normalizedMerchant = String(merchant || "").trim().slice(0, 120);
  if (!String(cardId || "").trim() ||
      normalizedAmount <= 0 ||
      !normalizedDate ||
      !normalizedRecordedAt ||
      normalizedRecordedAt < normalizedDate ||
      !canonicalText(normalizedMerchant)) {
    return null;
  }
  return {
    amount: normalizedAmount,
    transactionDate: normalizedDate,
    merchant: normalizedMerchant,
    recordedAt: normalizedRecordedAt,
    fingerprint: stableFingerprint([
      "manual-spend",
      String(cardId || "").trim(),
      normalizedAmount.toFixed(2),
      normalizedDate,
      canonicalText(normalizedMerchant),
    ]),
  };
}

export function normalizeSignupBonusManualSpendEvidence(
  value: unknown,
  context: { cardId: unknown; manualSpent: unknown },
) {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const normalized = buildSignupBonusManualSpendEvidence({
    cardId: context.cardId,
    amount: raw.amount,
    transactionDate: raw.transactionDate,
    merchant: raw.merchant,
    recordedAt: raw.recordedAt,
  });
  if (!normalized || normalized.amount !== roundMoney(context.manualSpent)) return null;
  return raw.fingerprint === normalized.fingerprint ? normalized : null;
}

export function buildSignupBonusPlannedSpendEvidence({
  cardId,
  amount,
  recordedAt,
  countedSpendAtRecord,
  termsFingerprint,
  manualSpendFingerprintAtRecord,
}: {
  cardId: unknown;
  amount: unknown;
  recordedAt: unknown;
  countedSpendAtRecord: unknown;
  termsFingerprint: unknown;
  manualSpendFingerprintAtRecord?: unknown;
}): SignupBonusPlannedSpendEvidence | null {
  const normalizedCardId = String(cardId || "").trim();
  const normalizedAmount = roundMoney(amount);
  const normalizedRecordedAt = normalizeSignupBonusEvidenceDate(recordedAt);
  const normalizedCountedSpend = roundMoney(countedSpendAtRecord);
  const normalizedTermsFingerprint = String(termsFingerprint || "").trim();
  const normalizedManualFingerprint = manualSpendFingerprintAtRecord == null || manualSpendFingerprintAtRecord === ""
    ? null
    : String(manualSpendFingerprintAtRecord).trim();
  if (
    !normalizedCardId ||
    normalizedAmount <= 0 ||
    !normalizedRecordedAt ||
    !isSignupBonusFingerprint(normalizedTermsFingerprint) ||
    (normalizedManualFingerprint !== null && !isSignupBonusFingerprint(normalizedManualFingerprint))
  ) {
    return null;
  }
  return {
    version: 1,
    amount: normalizedAmount,
    recordedAt: normalizedRecordedAt,
    countedSpendAtRecord: normalizedCountedSpend,
    termsFingerprint: normalizedTermsFingerprint,
    manualSpendFingerprintAtRecord: normalizedManualFingerprint,
    fingerprint: stableFingerprint([
      "planned-spend",
      normalizedCardId,
      normalizedAmount.toFixed(2),
      normalizedRecordedAt,
      normalizedCountedSpend.toFixed(2),
      normalizedTermsFingerprint,
      normalizedManualFingerprint || "none",
    ]),
  };
}

export function normalizeSignupBonusPlannedSpendEvidence(
  value: unknown,
  context: {
    cardId: unknown;
    plannedEligibleSpend: unknown;
    spendRequired: unknown;
    approvedTermsFingerprint: unknown;
    manualSpendEvidence?: SignupBonusManualSpendEvidence | null;
  },
) {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1) return null;
  const normalized = buildSignupBonusPlannedSpendEvidence({
    cardId: context.cardId,
    amount: raw.amount,
    recordedAt: raw.recordedAt,
    countedSpendAtRecord: raw.countedSpendAtRecord,
    termsFingerprint: raw.termsFingerprint,
    manualSpendFingerprintAtRecord: raw.manualSpendFingerprintAtRecord,
  });
  const plannedEligibleSpend = roundMoney(context.plannedEligibleSpend);
  const spendRequired = roundMoney(context.spendRequired);
  const currentTermsFingerprint = String(context.approvedTermsFingerprint || "").trim();
  const currentManualFingerprint = context.manualSpendEvidence?.fingerprint || null;
  if (
    !normalized ||
    normalized.amount !== plannedEligibleSpend ||
    normalized.countedSpendAtRecord > spendRequired + 0.01 ||
    normalized.termsFingerprint !== currentTermsFingerprint ||
    normalized.manualSpendFingerprintAtRecord !== currentManualFingerprint ||
    raw.fingerprint !== normalized.fingerprint
  ) {
    return null;
  }
  return normalized;
}

export function getSignupBonusTransactionMerchantKey(transaction: SignupBonusTransaction) {
  return canonicalText(transaction.merchantName || transaction.name || transaction.description);
}

export function transactionMatchesSignupBonusManualEvidence(
  transaction: SignupBonusTransaction,
  evidence: SignupBonusManualSpendEvidence,
) {
  return normalizeSignupBonusEvidenceDate(transaction.date) === evidence.transactionDate &&
    roundMoney(Math.abs(toFiniteNumber(transaction.amount))) === evidence.amount &&
    getSignupBonusTransactionMerchantKey(transaction) === canonicalText(evidence.merchant);
}

export function refundMatchesSignupBonusManualEvidence(
  transaction: SignupBonusTransaction,
  evidence: SignupBonusManualSpendEvidence,
) {
  const transactionDate = normalizeSignupBonusEvidenceDate(transaction.date);
  return Boolean(transactionDate && transactionDate >= evidence.transactionDate) &&
    roundMoney(Math.abs(toFiniteNumber(transaction.amount))) === evidence.amount &&
    getSignupBonusTransactionMerchantKey(transaction) === canonicalText(evidence.merchant);
}
