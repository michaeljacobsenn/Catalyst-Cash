const SERVER_MERCHANT_DOMAINS = {
  activefit: "activeandfitdirect.com",
  activeandfit: "activeandfitdirect.com",
  activeandfitdirect: "activeandfitdirect.com",
  activenfit: "activeandfitdirect.com",
  activenfitdirect: "activeandfitdirect.com",
  railway: "railway.com",
};

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const BLOCKED_HOST_RE = /(?:^|\.)localhost$|(?:^|\.)local$|(?:^|\.)internal$/i;
const PEER_TRANSFER_IDENTIFIER_RE = /\b(?:zelle|venmo|cash\s*app|cashapp|p2p|peer\s*to\s*peer|person\s*to\s*person|money\s+(?:sent|received)|(?:payment|transfer)\s+(?:to|from))\b/i;

export function normalizeBrandResolutionKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export function normalizeBrandResolutionDomain(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw.length > 253) return "";
  let hostname = raw;
  try {
    hostname = raw.includes("://") ? new URL(raw).hostname : new URL(`https://${raw}`).hostname;
  } catch {
    hostname = raw.split("/")[0] || "";
  }
  hostname = hostname.replace(/^www\./, "").replace(/\.$/, "");
  if (!DOMAIN_RE.test(hostname) || BLOCKED_HOST_RE.test(hostname)) return "";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(":")) return "";
  return hostname;
}

function parseDomainOverrideMap(env) {
  const raw = String(env?.BRAND_DOMAIN_OVERRIDES || env?.BRAND_DOMAIN_MAP || "").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    const source = parsed?.merchant && typeof parsed.merchant === "object" ? parsed.merchant : parsed;
    if (!source || typeof source !== "object" || Array.isArray(source)) return {};
    const normalized = {};
    for (const [key, domain] of Object.entries(source)) {
      const normalizedKey = normalizeBrandResolutionKey(key);
      const normalizedDomain = normalizeBrandResolutionDomain(domain);
      if (normalizedKey && normalizedDomain) normalized[normalizedKey] = normalizedDomain;
    }
    return normalized;
  } catch {
    return {};
  }
}

export function resolveServerBrandDomain({ kind, key, label, env }) {
  if (kind !== "merchant") return "";
  const rawLabel = String(label || "").trim();
  if (PEER_TRANSFER_IDENTIFIER_RE.test(`${key || ""} ${rawLabel}`)) return "";
  const candidates = [
    normalizeBrandResolutionKey(key),
    normalizeBrandResolutionKey(rawLabel),
  ].filter(Boolean);
  const uniqueCandidates = Array.from(new Set(candidates));
  const overrides = parseDomainOverrideMap(env);
  for (const candidate of uniqueCandidates) {
    if (overrides[candidate]) return overrides[candidate];
  }
  for (const candidate of uniqueCandidates) {
    if (SERVER_MERCHANT_DOMAINS[candidate]) return SERVER_MERCHANT_DOMAINS[candidate];
  }
  return "";
}

export const __brandResolutionInternals = {
  SERVER_MERCHANT_DOMAINS,
  parseDomainOverrideMap,
};
