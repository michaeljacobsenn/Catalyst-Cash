import type { BrandAssetKind } from "./domainRegistry.js";
import { normalizeBrandIdentifier } from "./domainRegistry.js";

const merchantAssets: Record<string, string> = {
  netflix: new URL("./merchants/netflix.svg", import.meta.url).href,
  spotify: new URL("./merchants/spotify.svg", import.meta.url).href,
  apple: new URL("./merchants/apple.svg", import.meta.url).href,
  applemusic: new URL("./merchants/apple.svg", import.meta.url).href,
  appletv: new URL("./merchants/apple.svg", import.meta.url).href,
  icloud: new URL("./merchants/icloud.svg", import.meta.url).href,
  amazon: new URL("./merchants/amazon.svg", import.meta.url).href,
  youtube: new URL("./merchants/youtube.svg", import.meta.url).href,
  youtubepremium: new URL("./merchants/youtube.svg", import.meta.url).href,
  youtubetv: new URL("./merchants/youtube.svg", import.meta.url).href,
  disneyplus: new URL("./merchants/disneyplus.svg", import.meta.url).href,
  hulu: new URL("./merchants/hulu.svg", import.meta.url).href,
  max: new URL("./merchants/max.svg", import.meta.url).href,
  peacock: new URL("./merchants/peacock.svg", import.meta.url).href,
  paramountplus: new URL("./merchants/paramountplus.svg", import.meta.url).href,
  target: new URL("./merchants/target.svg", import.meta.url).href,
  walmart: new URL("./merchants/walmart.svg", import.meta.url).href,
  costco: new URL("./merchants/costco.svg", import.meta.url).href,
  traderjoes: new URL("./merchants/traderjoes.svg", import.meta.url).href,
  starbucks: new URL("./merchants/starbucks.svg", import.meta.url).href,
  chipotle: new URL("./merchants/chipotle.svg", import.meta.url).href,
  shell: new URL("./merchants/shell.svg", import.meta.url).href,
  chevron: new URL("./merchants/chevron.svg", import.meta.url).href,
  xfinity: new URL("./merchants/xfinity.svg", import.meta.url).href,
};

const institutionAssets: Record<string, string> = {
  chase: new URL("./institutions/chase.svg", import.meta.url).href,
  bankofamerica: new URL("./institutions/bankofamerica.svg", import.meta.url).href,
  wellsfargo: new URL("./institutions/wellsfargo.svg", import.meta.url).href,
  capitalone: new URL("./institutions/capitalone.svg", import.meta.url).href,
  ally: new URL("./institutions/ally.svg", import.meta.url).href,
  schwab: new URL("./institutions/schwab.svg", import.meta.url).href,
  fidelity: new URL("./institutions/fidelity.svg", import.meta.url).href,
  vanguard: new URL("./institutions/vanguard.svg", import.meta.url).href,
  americanexpress: new URL("./institutions/americanexpress.svg", import.meta.url).href,
  amex: new URL("./institutions/americanexpress.svg", import.meta.url).href,
  discover: new URL("./institutions/discover.svg", import.meta.url).href,
};

const issuerAssets: Record<string, string> = {
  chase: new URL("./issuers/chase.svg", import.meta.url).href,
  americanexpress: new URL("./issuers/amex.svg", import.meta.url).href,
  amex: new URL("./issuers/amex.svg", import.meta.url).href,
  capitalone: new URL("./issuers/capitalone.svg", import.meta.url).href,
  citi: new URL("./issuers/citi.svg", import.meta.url).href,
  discover: new URL("./issuers/discover.svg", import.meta.url).href,
  apple: new URL("./issuers/apple.svg", import.meta.url).href,
  fidelity: new URL("./issuers/fidelity.svg", import.meta.url).href,
  bankofamerica: new URL("./issuers/bankofamerica.svg", import.meta.url).href,
};

export const brandAssetRegistry: Record<BrandAssetKind, Record<string, string>> = {
  merchant: merchantAssets,
  institution: institutionAssets,
  issuer: issuerAssets,
};

export function getBundledBrandAsset(identifier: string | null | undefined, kind: BrandAssetKind = "merchant") {
  const key = normalizeBrandIdentifier(identifier, kind);
  if (!key) return null;
  return brandAssetRegistry[kind]?.[key] || null;
}

export { getCanonicalDomain, normalizeBrandDomain, normalizeBrandIdentifier, type BrandAssetKind } from "./domainRegistry.js";
