// The prompt's "Investment Accounts" section: one line per retirement or investment account
// that holds anything, valued only from each holding's user-entered `manualValue` (never a
// share count times a stale quote), and nothing at all when no account has a positive total.
export function investmentHoldingsManualTotal(items) {
  return items.reduce((sum, holding) => {
    const manualValue = Number(holding?.manualValue);
    return Number.isFinite(manualValue) && manualValue >= 0 ? sum + manualValue : sum;
  }, 0);
}

export function buildInvestmentAccountsSection(holdings, money) {
  if (!holdings) return [];
  const accounts = ["k401", "roth", "brokerage", "hsa", "crypto"];
  const accountLabels = { k401: "401(k)", roth: "Roth IRA", brokerage: "Brokerage", hsa: "HSA", crypto: "Crypto" };
  const summaries = [];
  for (const key of accounts) {
    const items = holdings[key];
    if (items?.length > 0) {
      const total = investmentHoldingsManualTotal(items);
      if (total > 0)
        summaries.push(
          `  - ${accountLabels[key]}: ~${money(Math.round(total))} (${items.length} holding${items.length !== 1 ? "s" : ""})`
        );
    }
  }
  return summaries.length > 0 ? ["\n## Investment Accounts", ...summaries] : [];
}
