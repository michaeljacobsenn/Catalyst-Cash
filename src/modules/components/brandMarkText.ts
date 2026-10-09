export function hashBrandLabel(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

export function getBrandMonogram(value: string, fallbackValue?: string) {
  const clean = String(value || "").replace(/[^a-z0-9]+/gi, " ").trim();
  const fallbackClean = String(fallbackValue || "").replace(/[^a-z0-9]+/gi, " ").trim();
  const source = clean || fallbackClean || "Brand";
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]?.charAt(0) || ""}${words[1]?.charAt(0) || ""}`.toUpperCase();
  }
  const single = words[0] || source;
  return single.slice(0, single.length >= 10 ? 2 : 1).toUpperCase() || "B";
}

export function getAssetSymbolLabel(value: string, fallbackValue?: string) {
  const source = String(value || fallbackValue || "")
    .replace(/\s*(?:[-/.]|\s+)usd$/i, "")
    .replace(/[^a-z0-9]+/gi, "")
    .toUpperCase();
  return source.slice(0, 8) || getBrandMonogram(value, fallbackValue);
}
