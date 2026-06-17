import type { AuditConsistencyInfo, AuditRecord, InvestmentsSummary } from "../../../types/index.js";

import { normalizeInvestmentBucket } from "../../investmentHoldings.js";
import { fmtMoney, parseCurrency } from "../../utils/formatting.js";

function hasSubmittedInvestmentRowData(investment: unknown) {
  if (!investment || typeof investment !== "object") return false;
  const row = investment as Record<string, unknown>;
  return Boolean(
    String(row.name || row.bucket || "").trim() ||
    parseCurrency(row.amount) != null ||
    parseCurrency(row.value) != null
  );
}

function hasAuditDebtOrFloorPressure(audit: AuditRecord | null) {
  const form = audit?.form;
  const hasDebtBalance = (Array.isArray(form?.debts) ? form.debts : []).some((debt) => {
    const balance = parseCurrency(debt?.balance ?? debt?.amount);
    return balance != null && balance > 0;
  });
  if (hasDebtBalance) return true;

  const consistency = (audit?.parsed?.consistency || {}) as AuditConsistencyInfo & Record<string, unknown>;
  if ((parseCurrency(consistency.protectedGapNow) || 0) > 0) return true;
  if ((parseCurrency(consistency.requiredDebtPaydownNow) || 0) > 0) return true;

  const dashboardDebt = (audit?.parsed?.dashboardCard || []).find((row) =>
    String(row?.category || "").toLowerCase().includes("debt")
  );
  if ((parseCurrency(dashboardDebt?.amount) || 0) > 0) return true;

  const safetyLevel = String(audit?.parsed?.degraded?.safetyState?.level || "").toLowerCase();
  return safetyLevel === "urgent" || safetyLevel === "caution";
}

export function buildResultsInvestmentsSummary(
  audit: AuditRecord | null,
  parsedInvestments: InvestmentsSummary | undefined
) {
  const submittedInvestmentSnapshot = audit?.form?.investmentSnapshot || {};
  const submittedInvestmentRows = Array.isArray(audit?.form?.investments) ? audit.form.investments : [];
  const submittedInvestmentTotals = submittedInvestmentRows.reduce(
    (totals, investment) => {
      const bucket = normalizeInvestmentBucket(investment?.bucket);
      if (bucket in totals) {
        totals[bucket as keyof typeof totals] += parseCurrency(investment?.amount) || 0;
      }
      return totals;
    },
    { roth: 0, brokerage: 0, k401: 0, hsa: 0, crypto: 0 }
  );
  const pickSubmittedInvestmentValue = (snapshotValue: unknown, rootValue: unknown, bucket: keyof typeof submittedInvestmentTotals) => {
    const snapshotAmount = parseCurrency(snapshotValue);
    if (snapshotAmount != null) return snapshotAmount;
    const rootAmount = parseCurrency(rootValue);
    if (rootAmount != null) return rootAmount;
    return submittedInvestmentTotals[bucket] > 0 ? submittedInvestmentTotals[bucket] : null;
  };
  const explicitInvestmentValues = {
    roth: pickSubmittedInvestmentValue(submittedInvestmentSnapshot?.roth, audit?.form?.roth, "roth"),
    brokerage: pickSubmittedInvestmentValue(submittedInvestmentSnapshot?.brokerage, audit?.form?.brokerage, "brokerage"),
    k401: pickSubmittedInvestmentValue(submittedInvestmentSnapshot?.k401Balance, audit?.form?.k401Balance, "k401"),
    hsa: pickSubmittedInvestmentValue(submittedInvestmentSnapshot?.hsaBalance, null, "hsa"),
    crypto: pickSubmittedInvestmentValue(submittedInvestmentSnapshot?.cryptoValue, null, "crypto"),
  };
  const submittedInvestmentKeyList = Array.isArray(audit?.form?.includedInvestmentKeys)
    ? audit.form.includedInvestmentKeys.map((key) => normalizeInvestmentBucket(key) || String(key || ""))
    : [];
  const visibleInvestmentKeys = new Set(
    submittedInvestmentKeyList.length > 0
      ? submittedInvestmentKeyList
      : Object.entries(explicitInvestmentValues)
          .filter(([, value]) => value != null && Math.abs(value) > 0)
          .map(([key]) => key)
  );
  const hasSubmittedInvestmentSnapshot =
    submittedInvestmentKeyList.length > 0 ||
    Object.values(explicitInvestmentValues).some((value) => value != null) ||
    submittedInvestmentRows.some(hasSubmittedInvestmentRowData);
  const visibleInvestmentTotal =
    (visibleInvestmentKeys.has("roth") ? explicitInvestmentValues.roth || 0 : 0) +
    (visibleInvestmentKeys.has("brokerage") ? explicitInvestmentValues.brokerage || 0 : 0) +
    (visibleInvestmentKeys.has("k401") ? explicitInvestmentValues.k401 || 0 : 0) +
    (visibleInvestmentKeys.has("hsa") ? explicitInvestmentValues.hsa || 0 : 0) +
    (visibleInvestmentKeys.has("crypto") ? explicitInvestmentValues.crypto || 0 : 0);
  const parsedInvestmentBalance = parseCurrency(parsedInvestments?.balance) || 0;
  const shouldUseSubmittedInvestmentTotal =
    hasSubmittedInvestmentSnapshot &&
    (visibleInvestmentTotal > 0 || parsedInvestmentBalance <= 0);

  const investmentsSummary =
    parsedInvestments && shouldUseSubmittedInvestmentTotal
      ? {
          ...parsedInvestments,
          balance: fmtMoney(visibleInvestmentTotal),
          asOf: audit?.form?.date || parsedInvestments?.asOf || "N/A",
          netWorth:
            visibleInvestmentTotal > 0 && Math.abs(parsedInvestmentBalance - visibleInvestmentTotal) > 1
              ? undefined
              : parsedInvestments?.netWorth,
        }
      : parsedInvestments || null;

  const parsedHasMeaningfulInvestmentValue = Boolean(
    (parseCurrency(parsedInvestments?.balance) || 0) !== 0 ||
    (parseCurrency(parsedInvestments?.netWorth) || 0) !== 0 ||
    (parseCurrency(parsedInvestments?.cryptoValue) || 0) !== 0
  );
  const investmentsDataPresent = hasSubmittedInvestmentSnapshot || parsedHasMeaningfulInvestmentValue;
  const investmentsGuidanceApplicable = Boolean(
    parsedInvestments &&
    !investmentsDataPresent &&
    /guard|hold|closed/i.test(parsedInvestments.gateStatus || "") &&
    hasAuditDebtOrFloorPressure(audit)
  );
  const investmentsApplicable = Boolean(investmentsDataPresent || investmentsGuidanceApplicable);

  const showInvestmentNetWorthAnchor =
    Boolean(investmentsSummary?.netWorth) &&
    !/^-?\$?0(?:\.00)?$/i.test(String(investmentsSummary?.netWorth || "").replace(/\s+/g, ""));

  return {
    investmentsSummary,
    showInvestmentNetWorthAnchor,
    investmentsApplicable,
    investmentsDataPresent,
    investmentsGuidanceApplicable,
  };
}
