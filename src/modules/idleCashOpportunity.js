import { IDLE_CASH_RATE_POLICY } from "./bankCatalog.js";

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDateKey(value) {
  if (!value) return null;
  const parsed = new Date(`${String(value).slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function daysBetween(left, right) {
  return Math.round((right.getTime() - left.getTime()) / DAY_MS);
}

function cleanNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function accountBalanceCents(account) {
  const dollars = cleanNumber(account?._plaidAvailable ?? account?._plaidBalance ?? account?.balance ?? account?.amount);
  return dollars && dollars > 0 ? Math.round(dollars * 100) : 0;
}

function accountApy(account) {
  const apy = cleanNumber(account?.apy);
  return apy !== null && apy >= 0 ? apy : null;
}

function isCashAccount(account) {
  const type = String(account?.accountType || account?.type || "").toLowerCase();
  return type === "checking" || type === "savings" || type === "money market";
}

export function getFreshIdleCashBenchmark(referenceDate = new Date().toISOString().slice(0, 10), policy = IDLE_CASH_RATE_POLICY) {
  const reference = parseDateKey(referenceDate);
  if (!reference) return null;
  const maxAgeDays = Math.max(0, Number(policy?.maxAgeDays) || 0);
  const freshRates = (Array.isArray(policy?.benchmarkRates) ? policy.benchmarkRates : [])
    .map((rate) => ({ ...rate, asOfDate: parseDateKey(rate?.asOf) }))
    .filter((rate) => {
      if (!rate.asOfDate || !Number.isFinite(Number(rate.apy))) return false;
      const ageDays = daysBetween(rate.asOfDate, reference);
      return ageDays >= 0 && ageDays <= maxAgeDays;
    })
    .sort((left, right) => Number(right.apy) - Number(left.apy));
  return freshRates[0] || null;
}

export function buildIdleCashYieldOpportunity({ accounts = [], referenceDate, policy = IDLE_CASH_RATE_POLICY } = {}) {
  const benchmark = getFreshIdleCashBenchmark(referenceDate, policy);
  if (!benchmark) return null;

  const eligibleAccounts = (Array.isArray(accounts) ? accounts : [])
    .filter(isCashAccount)
    .map((account) => {
      const balanceCents = accountBalanceCents(account);
      const currentApy = accountApy(account);
      if (!balanceCents || currentApy === null) return null;
      const deltaApy = Number(benchmark.apy) - currentApy;
      const annualDeltaCents = deltaApy > 0 ? Math.round((balanceCents * deltaApy) / 100) : 0;
      return {
        id: account?.id || account?._plaidAccountId || account?.name || "cash-account",
        balanceCents,
        currentApy,
        annualDeltaCents,
      };
    })
    .filter(Boolean)
    .filter((account) => account.annualDeltaCents > 0);

  const annualDeltaCents = eligibleAccounts.reduce((sum, account) => sum + account.annualDeltaCents, 0);
  const threshold = Math.max(0, Number(policy?.minAnnualDeltaCents) || 0);
  if (annualDeltaCents < threshold) return null;

  const balanceCents = eligibleAccounts.reduce((sum, account) => sum + account.balanceCents, 0);
  const weightedApy = balanceCents > 0
    ? eligibleAccounts.reduce((sum, account) => sum + account.currentApy * account.balanceCents, 0) / balanceCents
    : null;

  return {
    id: "idle-cash-yield",
    annualDeltaCents,
    balanceCents,
    accountCount: eligibleAccounts.length,
    currentWeightedApy: weightedApy,
    benchmarkApy: Number(benchmark.apy),
    benchmarkName: benchmark.name,
    benchmarkBank: benchmark.bank,
    asOf: benchmark.asOf,
    sourceUrls: benchmark.sourceUrls || [],
  };
}
