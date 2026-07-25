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
  const actionable = findings.filter(
    f => f?.verdict === "close_candidate" || f?.verdict === "downgrade_candidate"
  );
  lines.push(
    `  Overall utilization now: ${cardRetentionReview.utilizationNow != null ? `${cardRetentionReview.utilizationNow}%` : "unknown"} | action candidates: ${actionable.length}`
  );
  if (actionable.length === 0) {
    lines.push("  No card is underwater on its fee. Do not invent a closure or downgrade recommendation.");
  }
  for (const finding of findings) {
    const detail = [
      finding.annualFee > 0 ? `AF ${cSym}${finding.annualFee}${finding.annualFeeWaived ? " WAIVED" : ""}` : "no AF",
      finding.creditsCaptured != null ? `credits used ${cSym}${finding.creditsCaptured}` : null,
      finding.netFeeCost != null ? `net fee ${cSym}${finding.netFeeCost}` : null,
      finding.minimumRewardValue != null ? `rewards floor ${cSym}${finding.minimumRewardValue}/yr` : null,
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
      lines.push(`      DO NOT CLOSE: ${finding.blockers.join(" ")}`);
    }
  }
  for (const note of Array.isArray(cardRetentionReview.notes) ? cardRetentionReview.notes : []) {
    lines.push(`  Note: ${note}`);
  }
  lines.push(
    "  Rules: prefer a product change to a closure whenever a DO NOT CLOSE fact is listed. Never recommend closing the oldest account. The rewards floor is a lower bound, so a card above it is safe to keep. Always state the utilization cost when discussing a closure. Spend is a 90-day window, so zero spend can mean a seasonal or annual-use card rather than a dead one; when a verdict rests on disuse alone, flag that limit instead of presenting it as settled."
  );
  return lines.join("\n");
}
