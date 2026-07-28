// CARD KEEP / DOWNGRADE / CLOSE SECTION — renders the native retention verdicts
// for the audit prompt. Input context only; adds no keys to the audit's JSON
// output contract.

/**
 * Renders the native keep/downgrade/close verdicts for the audit. Input context
 * only — this adds no keys to the audit's JSON output contract.
 */
export function buildCardRetentionData(cardRetentionReview = null, cSym = "$") {
  const findings = Array.isArray(cardRetentionReview?.findings) ? cardRetentionReview.findings : [];
  if (findings.length === 0) return null;

  const lines = [];
  const reviewCandidates = findings.filter(
    f => f?.verdict === "close_candidate" || f?.verdict === "downgrade_candidate"
  );
  lines.push(
    `  Overall utilization now: ${cardRetentionReview.utilizationNow != null ? `${cardRetentionReview.utilizationNow}%` : "unknown"} | review candidates: ${reviewCandidates.length}`
  );
  if (reviewCandidates.length === 0) {
    lines.push("  No card has enough evidence for a downgrade or closure review. Do not invent one.");
  }
  for (const finding of findings) {
    const detail = [
      finding.annualFeeKnown === false
        ? "AF unknown"
        : finding.annualFee > 0
          ? `AF ${cSym}${finding.annualFee}${finding.annualFeeWaived ? " WAIVED" : ""}`
          : "no AF",
      finding.creditsTracked === false
        ? "benefits untracked"
        : finding.creditsCaptured != null
          ? `credits used ${cSym}${finding.creditsCaptured}`
          : null,
      finding.netFeeCost != null ? `net fee ${cSym}${finding.netFeeCost}` : null,
      finding.minimumRewardValue != null
        ? `annualized baseline estimate ${cSym}${finding.minimumRewardValue}/yr`
        : null,
      finding.spend90Days != null ? `90d spend ${cSym}${finding.spend90Days}` : "90d spend unknown",
      finding.accountAgeMonths != null ? `age ${finding.accountAgeMonths}mo` : null,
      // Guard the delta separately: this renders client-supplied JSON, so do not
      // assume it holds whenever utilizationIfClosed does (null >= 0 is true in
      // JS, which would print "+nullpt").
      finding.utilizationIfClosed != null
        ? `util if closed ${finding.utilizationIfClosed}%${
            finding.utilizationDelta != null && Number.isFinite(Number(finding.utilizationDelta))
              ? ` (${Number(finding.utilizationDelta) >= 0 ? "+" : ""}${finding.utilizationDelta}pt)`
              : ""
          }`
        : null,
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(`  - ${finding.cardName} => ${finding.verdict}: ${detail}`);
    if (Array.isArray(finding.reasons) && finding.reasons.length > 0) {
      lines.push(`      why: ${finding.reasons.join(" ")}`);
    }
    if (Array.isArray(finding.blockers) && finding.blockers.length > 0) {
      lines.push(`      CLOSURE CAUTIONS: ${finding.blockers.join(" ")}`);
    }
  }
  for (const note of Array.isArray(cardRetentionReview.notes) ? cardRetentionReview.notes : []) {
    lines.push(`  Note: ${note}`);
  }
  lines.push(
    "  Rules: treat each verdict as deterministic screening, not issuer-specific truth. Never turn missing fee, benefit, usage, age, or limit data into an action recommendation. A close_candidate means review the option; it is not an instruction to close. Resolve every CLOSURE CAUTION and prefer an eligible product change before closure. Verify current issuer benefits, product-change eligibility, the cardholder agreement, welcome-offer terms, and annual-fee timing; do not claim a clawback without issuer-specific terms. The annualized baseline estimate extrapolates a 90-day spend pace and is neither a guaranteed floor nor an exact annual total. State known utilization impact, flag seasonal-use uncertainty, and never execute or imply an account change."
  );
  return lines.join("\n");
}
