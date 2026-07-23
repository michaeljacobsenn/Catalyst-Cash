export const IDLE_CASH_MAX_POLICY_AGE_DAYS = 7;
export const IDLE_CASH_MAX_ACCOUNT_EVIDENCE_AGE_DAYS = 7;
export const IDLE_CASH_MIN_ANNUAL_DELTA_CENTS = 10_000;
export const IDLE_CASH_MAX_BENCHMARKS = 8;
export const FDIC_STANDARD_COVERAGE_LIMIT_CENTS = 25_000_000;
export const FDIC_STANDARD_COVERAGE_BASIS = "per_depositor_per_insured_bank_per_ownership_category";

export const FDIC_STANDARD_DEPOSIT_INSURANCE = Object.freeze({
  agency: "FDIC",
  coverageLimitCents: FDIC_STANDARD_COVERAGE_LIMIT_CENTS,
  coverageBasis: FDIC_STANDARD_COVERAGE_BASIS,
  insuredBank: "Goldman Sachs Bank USA",
  asOf: "2026-07-22",
  sourceUrl: "https://www.fdic.gov/resources/deposit-insurance/understanding-deposit-insurance",
});

export const MARCUS_SAVINGS_BENCHMARK = Object.freeze({
  bank: "Marcus (Goldman Sachs)",
  name: "Marcus Online Savings Account",
  maxEligibleBalanceCents: 100_000_000,
  sourceUrl: "https://www.marcus.com/us/en/savings/high-yield-savings",
  termsUrl: "https://www.marcus.com/content/dam/marcus/us/en/pdfs/Marcus_Deposit_Account_Agreement1.pdf",
});

const SUPPORTED_BENCHMARKS = new Map([
  [`${MARCUS_SAVINGS_BENCHMARK.bank}\u0000${MARCUS_SAVINGS_BENCHMARK.name}`, MARCUS_SAVINGS_BENCHMARK],
]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value, expectedKeys) {
  const actualKeys = Object.keys(value).sort();
  const sortedExpected = [...expectedKeys].sort();
  return actualKeys.length === sortedExpected.length &&
    actualKeys.every((key, index) => key === sortedExpected[index]);
}

function strictText(value, maxLength) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value
    ? value
    : null;
}

export function strictIdleCashDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) return null;
  return value;
}

function exactOfficialUrl(value, expected) {
  if (typeof value !== "string" || value !== expected) return null;
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) return null;
    return parsed.toString() === expected ? value : null;
  } catch {
    return null;
  }
}

export function normalizeIdleCashDepositInsurance(value) {
  if (!isPlainObject(value)) return null;
  if (!hasExactKeys(value, [
    "agency",
    "coverageLimitCents",
    "coverageBasis",
    "insuredBank",
    "asOf",
    "sourceUrl",
  ])) return null;
  if (
    value.agency !== FDIC_STANDARD_DEPOSIT_INSURANCE.agency ||
    value.coverageLimitCents !== FDIC_STANDARD_DEPOSIT_INSURANCE.coverageLimitCents ||
    value.coverageBasis !== FDIC_STANDARD_DEPOSIT_INSURANCE.coverageBasis ||
    value.insuredBank !== FDIC_STANDARD_DEPOSIT_INSURANCE.insuredBank ||
    value.asOf !== FDIC_STANDARD_DEPOSIT_INSURANCE.asOf ||
    !exactOfficialUrl(value.sourceUrl, FDIC_STANDARD_DEPOSIT_INSURANCE.sourceUrl)
  ) return null;
  return {
    agency: FDIC_STANDARD_DEPOSIT_INSURANCE.agency,
    coverageLimitCents: FDIC_STANDARD_DEPOSIT_INSURANCE.coverageLimitCents,
    coverageBasis: FDIC_STANDARD_DEPOSIT_INSURANCE.coverageBasis,
    insuredBank: FDIC_STANDARD_DEPOSIT_INSURANCE.insuredBank,
    asOf: FDIC_STANDARD_DEPOSIT_INSURANCE.asOf,
    sourceUrl: FDIC_STANDARD_DEPOSIT_INSURANCE.sourceUrl,
  };
}

export function normalizeIdleCashRatePolicy(value) {
  if (!isPlainObject(value)) return null;
  if (!hasExactKeys(value, [
    "lastUpdated",
    "maxAgeDays",
    "accountEvidenceMaxAgeDays",
    "minAnnualDeltaCents",
    "depositInsurance",
    "benchmarkRates",
  ])) return null;
  const {
    lastUpdated,
    maxAgeDays,
    accountEvidenceMaxAgeDays,
    minAnnualDeltaCents,
    depositInsurance,
    benchmarkRates,
  } = value;
  const normalizedDepositInsurance = normalizeIdleCashDepositInsurance(depositInsurance);
  if (
    !strictIdleCashDateKey(lastUpdated) ||
    typeof maxAgeDays !== "number" ||
    !Number.isInteger(maxAgeDays) ||
    maxAgeDays < 1 ||
    maxAgeDays > IDLE_CASH_MAX_POLICY_AGE_DAYS ||
    typeof accountEvidenceMaxAgeDays !== "number" ||
    !Number.isInteger(accountEvidenceMaxAgeDays) ||
    accountEvidenceMaxAgeDays < 1 ||
    accountEvidenceMaxAgeDays > IDLE_CASH_MAX_ACCOUNT_EVIDENCE_AGE_DAYS ||
    typeof minAnnualDeltaCents !== "number" ||
    !Number.isInteger(minAnnualDeltaCents) ||
    minAnnualDeltaCents < IDLE_CASH_MIN_ANNUAL_DELTA_CENTS ||
    minAnnualDeltaCents > 100_000 ||
    !normalizedDepositInsurance ||
    !Array.isArray(benchmarkRates) ||
    benchmarkRates.length < 1 ||
    benchmarkRates.length > IDLE_CASH_MAX_BENCHMARKS
  ) return null;

  const seenProducts = new Set();
  const normalizedRates = [];
  for (const row of benchmarkRates) {
    if (!isPlainObject(row)) return null;
    if (!hasExactKeys(row, [
      "bank",
      "name",
      "apy",
      "maxEligibleBalanceCents",
      "asOf",
      "sourceUrl",
      "termsUrl",
    ])) return null;
    const bank = strictText(row.bank, 120);
    const name = strictText(row.name, 160);
    const supported = bank && name ? SUPPORTED_BENCHMARKS.get(`${bank}\u0000${name}`) : null;
    if (!supported || seenProducts.has(`${bank}\u0000${name}`)) return null;
    if (
      typeof row.apy !== "number" ||
      !Number.isFinite(row.apy) ||
      row.apy <= 0 ||
      row.apy > 10 ||
      typeof row.maxEligibleBalanceCents !== "number" ||
      !Number.isInteger(row.maxEligibleBalanceCents) ||
      row.maxEligibleBalanceCents !== supported.maxEligibleBalanceCents ||
      !strictIdleCashDateKey(row.asOf) ||
      !exactOfficialUrl(row.sourceUrl, supported.sourceUrl) ||
      !exactOfficialUrl(row.termsUrl, supported.termsUrl)
    ) return null;
    seenProducts.add(`${bank}\u0000${name}`);
    normalizedRates.push({
      bank,
      name,
      apy: row.apy,
      maxEligibleBalanceCents: row.maxEligibleBalanceCents,
      asOf: row.asOf,
      sourceUrl: row.sourceUrl,
      termsUrl: row.termsUrl,
    });
  }

  const newestAsOf = normalizedRates.reduce(
    (newest, row) => row.asOf > newest ? row.asOf : newest,
    "0000-00-00"
  );
  if (lastUpdated !== newestAsOf) return null;

  return {
    lastUpdated,
    maxAgeDays,
    accountEvidenceMaxAgeDays,
    minAnnualDeltaCents,
    depositInsurance: normalizedDepositInsurance,
    benchmarkRates: normalizedRates,
  };
}

export function idleCashPolicyAgeDays(asOf, referenceDate) {
  const sourceKey = strictIdleCashDateKey(asOf);
  const referenceKey = strictIdleCashDateKey(referenceDate);
  if (!sourceKey || !referenceKey) return null;
  const sourceMs = Date.parse(`${sourceKey}T12:00:00.000Z`);
  const referenceMs = Date.parse(`${referenceKey}T12:00:00.000Z`);
  const ageDays = (referenceMs - sourceMs) / 86_400_000;
  return Number.isInteger(ageDays) ? ageDays : null;
}

export function reviewIdleCashRatePolicy(value, referenceDate) {
  const normalized = normalizeIdleCashRatePolicy(value);
  const referenceKey = strictIdleCashDateKey(referenceDate);
  if (!normalized || !referenceKey) {
    return {
      valid: false,
      present: Boolean(value),
      newestAsOf: null,
      oldestAsOf: null,
      ageDays: null,
      maxAgeDays: IDLE_CASH_MAX_POLICY_AGE_DAYS,
      rowCount: 0,
      staleRows: 0,
      futureRows: 0,
      needsReview: 1,
    };
  }

  const rowAges = normalized.benchmarkRates.map((row) => idleCashPolicyAgeDays(row.asOf, referenceKey));
  const invalidAge = rowAges.some((age) => age === null);
  const staleRows = rowAges.filter((age) => age !== null && age > normalized.maxAgeDays).length;
  const futureRows = rowAges.filter((age) => age !== null && age < 0).length;
  const sortedDates = normalized.benchmarkRates.map((row) => row.asOf).sort();
  const finiteAges = rowAges.filter((age) => age !== null);
  return {
    valid: !invalidAge,
    present: true,
    newestAsOf: sortedDates.at(-1) || null,
    oldestAsOf: sortedDates[0] || null,
    ageDays: finiteAges.length > 0 ? Math.max(...finiteAges) : null,
    maxAgeDays: normalized.maxAgeDays,
    rowCount: normalized.benchmarkRates.length,
    staleRows,
    futureRows,
    needsReview: invalidAge || staleRows > 0 || futureRows > 0 ? 1 : 0,
  };
}
