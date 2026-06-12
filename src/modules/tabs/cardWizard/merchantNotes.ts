interface ControversialMerchantNote {
  issuers: string;
  tip: string;
  overrides: Record<string, string>;
}

// Merchants where the same transaction can be categorized differently by issuer.
export const CONTROVERSIAL_MERCHANTS: Record<string, ControversialMerchantNote> = {
  "7-eleven": { issuers: "Chase/Citi → Gas · Capital One → Other", tip: "7-Eleven codes as gas at most issuers but falls into catch-all at Capital One.", overrides: { chase: "gas", citi: "gas", "capital one": "catch-all", amex: "catch-all" } },
  wawa: { issuers: "Chase/Citi → Gas · Amex → Other", tip: "Wawa codes as a gas/convenience purchase; category varies by issuer.", overrides: { chase: "gas", citi: "gas", amex: "catch-all" } },
  sheetz: { issuers: "Chase → Gas · Capital One → Other", tip: "Sheetz is typically gas but some issuers treat it as general retail.", overrides: { chase: "gas", "capital one": "catch-all" } },
  "casey's": { issuers: "Chase → Gas · Others → Varies", tip: "Casey's General Store is often coded as gas but varies by issuer.", overrides: { chase: "gas" } },
  quiktrip: { issuers: "Chase → Gas · Capital One → Other", tip: "QuikTrip typically codes as gas but varies across issuers.", overrides: { chase: "gas", "capital one": "catch-all" } },
  "buc-ee's": { issuers: "Chase → Gas · Others → Varies", tip: "Buc-ee's is a large gas/convenience chain; category varies by issuer.", overrides: { chase: "gas" } },
  speedway: { issuers: "Chase → Gas · Others → Varies", tip: "Speedway codes as gas at most issuers but may vary.", overrides: { chase: "gas" } },
  "circle k": { issuers: "Chase → Gas · Capital One → Other", tip: "Circle K is often coded as gas but can fall into other categories.", overrides: { chase: "gas", "capital one": "catch-all" } },
  racetrac: { issuers: "Various → Gas or Other", tip: "RaceTrac is a gas/convenience hybrid; coding varies by issuer.", overrides: {} },
  walmart: { issuers: "Most → Wholesale/Other · Amex Gold → Check Notes", tip: "Walmart usually misses grocery bonuses and codes as wholesale/other.", overrides: {} },
  target: { issuers: "Most → Wholesale/Other", tip: "Target usually codes as wholesale or general retail.", overrides: {} },
  meijer: { issuers: "Some → Groceries · Others → Wholesale", tip: "Meijer is coded as groceries at some issuers but wholesale/other at others.", overrides: { chase: "groceries", citi: "groceries" } },
  paypal: { issuers: "Citi/Chase → Online Shopping · Amex/Capital One → Catch-all", tip: "PayPal online-shopping bonuses vary by issuer.", overrides: { citi: "online_shopping", chase: "online_shopping", amex: "catch-all", "capital one": "catch-all" } },
  venmo: { issuers: "Most → Catch-all", tip: "Venmo purchases vary widely; many issuers treat them as catch-all.", overrides: {} },
  airbnb: { issuers: "Chase/Amex → Travel · Capital One → Catch-all", tip: "Airbnb codes as travel at premium cards but catch-all at others.", overrides: { chase: "travel", amex: "travel", "capital one": "catch-all" } },
  vrbo: { issuers: "Chase → Travel · Others → Catch-all", tip: "VRBO may or may not trigger travel bonuses depending on your card issuer.", overrides: { chase: "travel", amex: "travel" } },
  "costco gas": { issuers: "Citi Costco → Gas · Others → Varies", tip: "Costco gas usually codes as gas; membership fees do not.", overrides: { citi: "gas" } },
  "sam's club": { issuers: "Most → Wholesale · Walmart Visa → Special rate", tip: "Sam's Club often codes as wholesale clubs, not grocery.", overrides: {} },
};

export function getControversialWarning(merchantName: string | null | undefined) {
  if (!merchantName) return null;
  const lower = merchantName.toLowerCase().trim();
  if (CONTROVERSIAL_MERCHANTS[lower]) return CONTROVERSIAL_MERCHANTS[lower];
  const key = Object.keys(CONTROVERSIAL_MERCHANTS).find((candidate) => lower.includes(candidate) || candidate.includes(lower));
  return key ? CONTROVERSIAL_MERCHANTS[key] : null;
}

export function getIssuerCategoryOverride(merchantName: string | null | undefined, institution: string | null | undefined) {
  if (!merchantName || !institution) return null;
  const entry = getControversialWarning(merchantName);
  if (!entry?.overrides || Object.keys(entry.overrides).length === 0) return null;
  const instLower = institution.toLowerCase();
  const matchKey = Object.keys(entry.overrides).find((candidate) => instLower.includes(candidate) || candidate.includes(instLower));
  return matchKey ? entry.overrides[matchKey] : null;
}
