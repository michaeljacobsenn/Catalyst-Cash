import {
  getIdleCashRatePolicy,
  isIdleCashRatePolicyDecisionReady,
} from "./idleCashRatePolicy.js";
import { isYieldEligibleSavingsAccount } from "./savingsAccountEligibility.js";
import {
  FDIC_STANDARD_COVERAGE_LIMIT_CENTS,
  FDIC_STANDARD_DEPOSIT_INSURANCE,
  IDLE_CASH_MIN_ANNUAL_DELTA_CENTS,
} from "../../shared/idleCashRatePolicy.js";

export { isYieldEligibleSavingsAccount } from "./savingsAccountEligibility.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDateKey(value) {
  const key = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const year = Number(key.slice(0, 4));
  const month = Number(key.slice(5, 7));
  const day = Number(key.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed;
}

function addDaysToDateKey(value, days) {
  const parsed = parseDateKey(value);
  if (!parsed) return null;
  parsed.setUTCDate(parsed.getUTCDate() + Math.max(0, Number(days) || 0));
  return parsed.toISOString().slice(0, 10);
}

function daysBetween(left, right) {
  return Math.round((right.getTime() - left.getTime()) / DAY_MS);
}

function hasFreshEvidence(value, reference, maxAgeDays) {
  const observedAt = parseDateKey(value);
  if (!observedAt || !reference) return false;
  const ageDays = daysBetween(observedAt, reference);
  return ageDays >= 0 && ageDays <= maxAgeDays;
}

function cleanNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function accountBalanceCents(account) {
  const rawBalance = account?._plaidManualFallback === true
    ? account?.balance ?? account?.amount
    : account?._plaidAvailable ?? account?._plaidBalance ?? account?.balance ?? account?.amount;
  const dollars = cleanNumber(rawBalance);
  return dollars && dollars > 0 ? Math.round(dollars * 100) : 0;
}

function accountApy(account) {
  const rawApy = account?.apy;
  if (rawApy === null || rawApy === undefined || String(rawApy).trim() === "") return null;
  const apy = cleanNumber(rawApy);
  return apy !== null && apy >= 0 ? apy : null;
}

function accountId(account) {
  return String(account?.id || account?._plaidAccountId || "").trim() || null;
}

function accountBalanceObservedAt(account) {
  return account?._plaidAccountId && account?._plaidManualFallback !== true
    ? account?._plaidBalanceObservedAt
    : account?.balanceObservedAt;
}

function isBenchmarkBankAccount(account) {
  const institution = [
    account?.bank,
    account?.institution,
    account?.institutionName,
    account?.bankName,
  ].map((value) => String(value || "").toLowerCase()).join(" ");
  return /\bmarcus\b/.test(institution) || /\bgoldman\s+sachs\b/.test(institution);
}

export function getFreshIdleCashBenchmark(referenceDate = new Date().toISOString().slice(0, 10), policy = getIdleCashRatePolicy()) {
  const reference = parseDateKey(referenceDate);
  if (!reference) return null;
  const maxAgeDays = Math.max(0, Number(policy?.maxAgeDays) || 0);
  const freshRates = (Array.isArray(policy?.benchmarkRates) ? policy.benchmarkRates : [])
    .map((rate) => ({ ...rate, asOfDate: parseDateKey(rate?.asOf) }))
    .filter((rate) => {
      if (
        !rate.asOfDate ||
        !Number.isFinite(Number(rate.apy)) ||
        !Number.isFinite(Number(rate.maxEligibleBalanceCents)) ||
        Number(rate.maxEligibleBalanceCents) <= 0 ||
        !/^https:\/\//.test(String(rate.sourceUrl || "")) ||
        !/^https:\/\//.test(String(rate.termsUrl || ""))
      ) return false;
      const ageDays = daysBetween(rate.asOfDate, reference);
      return ageDays >= 0 && ageDays <= maxAgeDays;
    })
    .sort((left, right) => Number(right.apy) - Number(left.apy));
  return freshRates[0] || null;
}

function buildIdleCashYieldOpportunityInternal({ accounts = [], referenceDate, policy = getIdleCashRatePolicy() } = {}) {
  const benchmark = getFreshIdleCashBenchmark(referenceDate, policy);
  if (!benchmark) return null;
  const reference = parseDateKey(referenceDate);
  const accountEvidenceMaxAgeDays = Math.max(
    0,
    Number(policy?.accountEvidenceMaxAgeDays ?? policy?.maxAgeDays) || 0
  );
  if (!reference || accountEvidenceMaxAgeDays <= 0) return null;

  const accountList = Array.isArray(accounts) ? accounts : [];
  const benchmarkBankAccounts = accountList.filter(isBenchmarkBankAccount);
  if (benchmarkBankAccounts.some((account) =>
    accountBalanceCents(account) > 0 &&
    !hasFreshEvidence(accountBalanceObservedAt(account), reference, accountEvidenceMaxAgeDays)
  )) return null;
  const existingBenchmarkDepositCents = benchmarkBankAccounts.reduce(
    (sum, account) => sum + accountBalanceCents(account),
    0
  );
  const configuredCoverageLimitCents = Number(policy?.depositInsurance?.coverageLimitCents);
  const standardCoverageLimitCents = Math.min(
    FDIC_STANDARD_COVERAGE_LIMIT_CENTS,
    Number.isFinite(configuredCoverageLimitCents) && configuredCoverageLimitCents > 0
      ? Math.round(configuredCoverageLimitCents)
      : FDIC_STANDARD_COVERAGE_LIMIT_CENTS
  );
  const insuredCapacityCents = Math.max(0, standardCoverageLimitCents - existingBenchmarkDepositCents);
  const insuranceSourceUrl = /^https:\/\//.test(String(policy?.depositInsurance?.sourceUrl || ""))
    ? String(policy.depositInsurance.sourceUrl)
    : FDIC_STANDARD_DEPOSIT_INSURANCE.sourceUrl;
  const insuredBank = String(policy?.depositInsurance?.insuredBank || FDIC_STANDARD_DEPOSIT_INSURANCE.insuredBank);
  const insuranceCoverageBasis = String(
    policy?.depositInsurance?.coverageBasis || FDIC_STANDARD_DEPOSIT_INSURANCE.coverageBasis
  );
  if (insuredCapacityCents <= 0) return null;

  const eligibleAccounts = accountList
    .filter(isYieldEligibleSavingsAccount)
    .filter((account) => !isBenchmarkBankAccount(account))
    .map((account) => {
      const id = accountId(account);
      const balanceCents = accountBalanceCents(account);
      const currentApy = accountApy(account);
      const balanceObservedAt = accountBalanceObservedAt(account);
      if (
        !id ||
        !balanceCents ||
        currentApy === null ||
        !hasFreshEvidence(balanceObservedAt, reference, accountEvidenceMaxAgeDays) ||
        !hasFreshEvidence(account?.apyObservedAt, reference, accountEvidenceMaxAgeDays)
      ) return null;
      const deltaApy = Number(benchmark.apy) - currentApy;
      return {
        id,
        balanceCents,
        currentApy,
        deltaApy,
        balanceObservedAt: String(balanceObservedAt).slice(0, 10),
        apyObservedAt: String(account.apyObservedAt).slice(0, 10),
      };
    })
    .filter(Boolean)
    .filter((account) => account.deltaApy > 0)
    .sort((left, right) => right.deltaApy - left.deltaApy || left.id.localeCompare(right.id));

  const sourceEligibleBalanceCents = eligibleAccounts.reduce((sum, account) => sum + account.balanceCents, 0);
  const benchmarkMaxEligibleBalanceCents = Math.max(0, Math.round(Number(benchmark.maxEligibleBalanceCents)));
  let remainingBenchmarkCapacityCents = Math.min(benchmarkMaxEligibleBalanceCents, insuredCapacityCents);
  const modeledAccounts = eligibleAccounts
    .map((account) => {
      const modeledBalanceCents = Math.min(account.balanceCents, remainingBenchmarkCapacityCents);
      remainingBenchmarkCapacityCents -= modeledBalanceCents;
      return {
        ...account,
        modeledBalanceCents,
        annualDeltaCents: Math.round((modeledBalanceCents * account.deltaApy) / 100),
      };
    })
    .filter((account) => account.modeledBalanceCents > 0 && account.annualDeltaCents > 0);

  const annualDeltaCents = modeledAccounts.reduce((sum, account) => sum + account.annualDeltaCents, 0);
  const threshold = Math.max(
    IDLE_CASH_MIN_ANNUAL_DELTA_CENTS,
    Number(policy?.minAnnualDeltaCents) || 0
  );
  if (annualDeltaCents < threshold) return null;

  const balanceCents = modeledAccounts.reduce((sum, account) => sum + account.modeledBalanceCents, 0);
  const weightedApy = balanceCents > 0
    ? modeledAccounts.reduce((sum, account) => sum + account.currentApy * account.modeledBalanceCents, 0) / balanceCents
    : null;
  const expiresAt = addDaysToDateKey(benchmark.asOf, policy?.maxAgeDays);
  if (!expiresAt) return null;

  return {
    id: "idle-cash-yield",
    annualDeltaCents,
    balanceCents,
    sourceEligibleBalanceCents,
    capacityLimited: sourceEligibleBalanceCents > balanceCents,
    insuranceLimited: insuredCapacityCents < benchmarkMaxEligibleBalanceCents,
    accountCount: modeledAccounts.length,
    eligibleAccountIds: modeledAccounts.map((account) => account.id).sort(),
    currentWeightedApy: weightedApy,
    benchmarkApy: Number(benchmark.apy),
    benchmarkName: benchmark.name,
    benchmarkBank: benchmark.bank,
    benchmarkMaxEligibleBalanceCents,
    standardCoverageLimitCents,
    insuredCapacityCents,
    existingBenchmarkDepositCents,
    insuredBank,
    insuranceCoverageBasis,
    insuranceSourceUrl,
    asOf: benchmark.asOf,
    sourceUrl: benchmark.sourceUrl,
    termsUrl: benchmark.termsUrl,
    expiresAt,
  };
}

export function buildIdleCashYieldOpportunity(input = {}) {
  const policy = input?.policy || getIdleCashRatePolicy();
  if (!isIdleCashRatePolicyDecisionReady(policy)) return null;
  return buildIdleCashYieldOpportunityInternal({ ...input, policy });
}

export function buildIdleCashYieldOpportunityForManualPreview(input = {}) {
  return buildIdleCashYieldOpportunityInternal(input);
}
