const MINOR_WORDS = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "from", "in", "nor", "of", "on", "or", "per", "the", "to", "via", "vs", "with"]);
const SPECIAL_CASE = new Map([
  ["ach", "ACH"],
  ["ai", "AI"],
  ["apr", "APR"],
  ["apy", "APY"],
  ["cfo", "CFO"],
  ["etf", "ETF"],
  ["fico", "FICO"],
  ["fire", "FIRE"],
  ["hsa", "HSA"],
  ["ios", "iOS"],
  ["ira", "IRA"],
  ["roi", "ROI"],
  ["ytd", "YTD"],
]);

function titleCaseSegment(segment: string, keepMinorLowercase: boolean): string {
  const match = segment.match(/^([^A-Za-z0-9]*)([A-Za-z][A-Za-z'’]*)(.*)$/);
  if (!match) return segment;
  const [, prefix = "", rawWord = "", suffix = ""] = match;
  const lower = rawWord.toLowerCase();
  const possessive = lower.endsWith("'s") || lower.endsWith("’s");
  const base = possessive ? lower.slice(0, -2) : lower;
  const apostrophe = possessive ? lower.slice(-2) : "";
  const cased = SPECIAL_CASE.get(base)
    || (keepMinorLowercase && MINOR_WORDS.has(base)
      ? base
      : `${base.charAt(0).toUpperCase()}${base.slice(1)}`);
  return `${prefix}${cased}${apostrophe}${suffix}`;
}

export function titleCaseHeading(value: unknown): string {
  const words = String(value ?? "").trim().split(/\s+/).filter(Boolean);
  return words.map((word, index) => {
    const segments = word.split("-");
    return segments
      .map((segment, segmentIndex) => titleCaseSegment(segment, index > 0 && index < words.length - 1 && segmentIndex === 0))
      .join("-");
  }).join(" ");
}
