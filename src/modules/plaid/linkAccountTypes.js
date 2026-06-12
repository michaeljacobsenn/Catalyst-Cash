const INVESTMENT_ACCOUNT_SUBTYPES = new Set([
  "401a",
  "401k",
  "403b",
  "457b",
  "529",
  "brokerage",
  "cash isa",
  "crypto exchange",
  "education savings account",
  "fixed annuity",
  "gic",
  "health reimbursement arrangement",
  "hsa",
  "ira",
  "isa",
  "lif",
  "life insurance",
  "lira",
  "lrif",
  "lrsp",
  "non custodial wallet",
  "non taxable brokerage account",
  "pension",
  "profit sharing plan",
  "rdsp",
  "resp",
  "retirement",
  "rif",
  "rlif",
  "roth",
  "roth 401k",
  "rrif",
  "rrsp",
  "sep ira",
  "simple ira",
  "sipp",
  "stock plan",
  "tfsa",
  "trust",
  "ugma",
  "utma",
  "variable annuity",
]);

function normalizePlaidAccountType(value) {
  return String(value || "").trim().toLowerCase();
}

function normText(v) {
  return String(v || "")
    .toLowerCase()
    .trim();
}

function isMerrillInstitution(value) {
  return /\bmerrill\b/i.test(String(value || ""));
}

function isMerrillInvestmentLikeAccount(account = {}, institutionName = "") {
  if (!isMerrillInstitution(institutionName)) return false;
  const name = normText([account.officialName, account.name].filter(Boolean).join(" "));
  const subtype = normalizePlaidAccountType(account.subtype);
  if (!name && !subtype) return false;

  if (
    name.includes("cash management account") ||
    /\bcma\b/.test(name) ||
    name.includes("brokerage") ||
    name.includes("merrill edge") ||
    name.includes("investment") ||
    name.includes("ira") ||
    subtype === "brokerage"
  ) {
    return true;
  }

  return false;
}

function isPlaidInvestmentAccount(account = {}, institutionName = "") {
  const type = normalizePlaidAccountType(account.type);
  const subtype = normalizePlaidAccountType(account.subtype);
  if (type === "investment") return true;
  if (isMerrillInvestmentLikeAccount(account, institutionName)) return true;
  return (!type || type === "other") && INVESTMENT_ACCOUNT_SUBTYPES.has(subtype);
}

export function getPlaidAccountType(account = {}, institutionName = "") {
  return isPlaidInvestmentAccount(account, institutionName) ? "investment" : account.type;
}
