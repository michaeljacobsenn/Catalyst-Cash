import { inferMerchantIdentity, normalizeMerchantName } from "../../../shared/merchantIdentity.js";
import { getBrandAssetRegistry } from "./brandAssetRegistryCatalog.js";

export type BrandAssetKind = "merchant" | "institution" | "issuer" | "asset";

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const BLOCKED_HOST_RE = /(?:^|\.)localhost$|(?:^|\.)local$|(?:^|\.)internal$/i;
const PEER_TRANSFER_IDENTIFIER_RE = /\b(?:zelle|venmo|cash\s*app|cashapp|p2p|peer\s*to\s*peer|person\s*to\s*person|money\s+(?:sent|received)|(?:payment|transfer)\s+(?:to|from))\b/i;
const LOCAL_SERVICE_IDENTIFIER_RE = /\b(?:internet|wifi|cable|haircut|barber|salon|shampoo|garage|parking garage|oral|dentist|dental|doctor|clinic|urgent care)\b/i;

export function normalizeBrandDomain(value: string | null | undefined) {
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

export function isBlockedMerchantBrandIdentifier(identifier: string | null | undefined) {
  return PEER_TRANSFER_IDENTIFIER_RE.test(String(identifier || "").trim());
}

export function shouldRequestServerMerchantBrandResolution(identifier: string | null | undefined) {
  const raw = String(identifier || "").trim();
  if (!raw || raw.length > 80) return false;
  if (isBlockedMerchantBrandIdentifier(raw)) return false;
  if (LOCAL_SERVICE_IDENTIFIER_RE.test(raw)) return false;
  if (/[*#@]/.test(raw) || /\d{3,}/.test(raw)) return false;
  const clean = raw.replace(/&/g, " and ").replace(/[^a-z0-9]+/gi, " ").replace(/\s+/g, " ").trim();
  if (!/[a-z]/i.test(clean) || clean.length < 3) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 5;
}

export function normalizeBrandIdentifier(identifier: string | null | undefined, kind: BrandAssetKind = "merchant") {
  const raw = String(identifier || "").trim();
  if (!raw) return "";

  if (kind === "merchant") {
    const inferred = inferMerchantIdentity({ merchantName: raw });
    const merchantBrand = typeof inferred?.merchantBrand === "string" ? inferred.merchantBrand : "";
    if (merchantBrand) return merchantBrand;
    const canonical = normalizeMerchantName(raw, { merchantName: raw });
    return String(canonical || raw).replace(/[^a-z0-9]+/gi, "").toLowerCase();
  }

  if (kind === "asset") {
    return raw
      .toLowerCase()
      .replace(/\s*(?:[-/.]|\s+)usd$/i, "")
      .replace(/[^a-z0-9]+/g, "");
  }

  // Alias keys are authored against the raw name ("bank of america", "m&t bank"),
  // so look up before stripping filler words — "bank" is integral in many names.
  const registry = getBrandAssetRegistry();
  const plain = raw.toLowerCase().replace(/\s+/g, " ").trim();
  const plainAlias = registry.institutionAliases[plain];
  if (plainAlias) return plainAlias;
  const stripped = plain.replace(/\b(bank|na|n\.a\.|card|credit card|rewards)\b/g, " ").replace(/\s+/g, " ").trim();
  const strippedAlias = registry.institutionAliases[stripped];
  if (strippedAlias) return strippedAlias;
  const compactPlain = plain.replace(/[^a-z0-9]+/g, "");
  const compactStripped = stripped.replace(/[^a-z0-9]+/g, "");
  if (compactPlain !== compactStripped) {
    const knownDomain = (key: string) =>
      Boolean(registry.domains.institution[key] || registry.domains.issuer[key]);
    if (knownDomain(compactPlain) && !knownDomain(compactStripped)) return compactPlain;
  }
  return compactStripped || compactPlain;
}

function getMerchantDomainLookupKeys(identifier: string | null | undefined, normalizedKey: string) {
  const raw = String(identifier || "").trim().toLowerCase();
  const keys = [normalizedKey];
  if (raw) {
    keys.push(raw.replace(/\+/g, "plus").replace(/[^a-z0-9]+/g, ""));
    keys.push(raw.replace(/[^a-z0-9]+/g, ""));
  }
  return Array.from(new Set(keys.filter(Boolean)));
}

export function getCanonicalDomain(identifier: string | null | undefined, kind: BrandAssetKind = "merchant") {
  const raw = String(identifier || "").trim();
  if (kind === "merchant" && isBlockedMerchantBrandIdentifier(raw)) return null;
  const key = normalizeBrandIdentifier(identifier, kind);
  if (!key) return null;
  const domains = getBrandAssetRegistry().domains;
  if (kind === "merchant") {
    for (const candidate of getMerchantDomainLookupKeys(identifier, key)) {
      const domain = domains.merchant[candidate];
      if (domain) return domain;
    }
    return null;
  }
  if (kind === "asset") return domains.asset[key] || null;
  if (kind === "issuer") return domains.issuer[key] || null;
  return domains.institution[key] || null;
}

export function getCanonicalBrandMetadata(identifier: string | null | undefined, kind: BrandAssetKind = "merchant", domainOverride?: string | null | undefined) {
  const domain = normalizeBrandDomain(domainOverride) || getCanonicalDomain(identifier, kind);
  if (!domain) return null;
  const metadata = getBrandAssetRegistry().domainMetadata[domain];
  return {
    domain,
    needsLightPlate: Boolean(metadata?.needsLightPlate),
  };
}

/**
 * The domain a brand asset request is actually keyed on, or null when the only
 * available handle is the raw label.
 *
 * This is the difference between a stable identity that can be cached and aged,
 * and a transaction label, which is user data that varies per transaction and
 * resolves server-side. Both produce an image; only the first is something a
 * verification deadline can be attached to, which is why brand marks persist on
 * this predicate rather than on their kind — an asset ticker or a merchant the
 * registry recognises ages, and a label-derived URL never reaches the durable
 * cache.
 */
export function resolveBrandAssetDomain(
  identifier: string | null | undefined,
  kind: BrandAssetKind = "merchant",
  domainOverride?: string | null | undefined,
) {
  return normalizeBrandDomain(domainOverride)
    || getCanonicalDomain(identifier, kind)
    || normalizeBrandDomain(identifier);
}

export function isKnownCanonicalBrand(identifier: string | null | undefined, kind: BrandAssetKind = "merchant") {
  return Boolean(getCanonicalDomain(identifier, kind));
}
