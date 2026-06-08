const SERVER_MERCHANT_DOMAINS = {
  "7eleven": "7-eleven.com",
  acura: "acura.com",
  activefit: "activeandfitdirect.com",
  activeandfit: "activeandfitdirect.com",
  activeandfitdirect: "activeandfitdirect.com",
  activenfit: "activeandfitdirect.com",
  activenfitdirect: "activeandfitdirect.com",
  allstate: "allstate.com",
  amazon: "amazon.com",
  amazonprime: "amazon.com",
  applemusic: "music.apple.com",
  apple: "apple.com",
  att: "att.com",
  bp: "bp.com",
  chevron: "chevron.com",
  comcast: "xfinity.com",
  conedison: "coned.com",
  costco: "costco.com",
  cvs: "cvs.com",
  doordash: "doordash.com",
  dominionenergy: "dominionenergy.com",
  dukeenergy: "duke-energy.com",
  ezpass: "e-zpassny.com",
  ezpassny: "e-zpassny.com",
  exxon: "exxon.com",
  fpl: "fpl.com",
  geico: "geico.com",
  grubhub: "grubhub.com",
  homedepot: "homedepot.com",
  instacart: "instacart.com",
  libertymutual: "libertymutual.com",
  lowes: "lowes.com",
  nationalgrid: "nationalgridus.com",
  netflix: "netflix.com",
  pge: "pge.com",
  progressive: "progressive.com",
  railway: "railway.com",
  samsclub: "samsclub.com",
  shell: "shell.com",
  spectrum: "spectrum.com",
  spotify: "spotify.com",
  starbucks: "starbucks.com",
  statefarm: "statefarm.com",
  sunoco: "sunoco.com",
  target: "target.com",
  tmobile: "t-mobile.com",
  uber: "uber.com",
  verizon: "verizon.com",
  walgreens: "walgreens.com",
  walmart: "walmart.com",
  xfinity: "xfinity.com",
};

const SERVER_MERCHANT_ALIASES = {
  acurazdx: "acura",
  activeandfitdirect: "activefit",
  activefitdirect: "activefit",
  activefitdirsan: "activefit",
  activenfitdirsan: "activefit",
  attmobility: "att",
  attwireless: "att",
  e470: "ezpass",
  epass: "ezpass",
  ezpassnj: "ezpass",
  ezpasspa: "ezpass",
  geicoauto: "geico",
  homedepotcom: "homedepot",
  loweshomeimprovement: "lowes",
  netflixcom: "netflix",
  railwayapp: "railway",
  seveneleven: "7eleven",
  tmobileautopay: "tmobile",
  verizonwireless: "verizon",
  walmartcom: "walmart",
};

const DEFAULT_BLOCKED_MERCHANT_KEYS = new Set([
  "cashapp",
  "cashapptransfer",
  "peertransfer",
  "persontoperson",
  "venmo",
  "zelle",
  "zellemoneysent",
]);

const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const BLOCKED_HOST_RE = /(?:^|\.)localhost$|(?:^|\.)local$|(?:^|\.)internal$/i;
const PEER_TRANSFER_IDENTIFIER_RE = /\b(?:zelle|venmo|cash\s*app|cashapp|p2p|peer\s*to\s*peer|person\s*to\s*person|money\s+(?:sent|received)|(?:payment|transfer)\s+(?:to|from))\b/i;
const CONFIG_DOMAIN_KEYS = new Set(["domains", "merchantDomains", "domainOverrides"]);
const CONFIG_ALIAS_KEYS = new Set(["aliases", "merchantAliases"]);
const CONFIG_BLOCK_KEYS = new Set(["blocked", "blockedMerchants", "badMerchants", "merchantBlocklist"]);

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

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeDomainEntries(source = {}) {
  const domains = {};
  if (!isPlainObject(source)) return domains;
  for (const [key, domain] of Object.entries(source)) {
    if (CONFIG_DOMAIN_KEYS.has(key) || CONFIG_ALIAS_KEYS.has(key) || CONFIG_BLOCK_KEYS.has(key)) continue;
    const normalizedKey = normalizeBrandResolutionKey(key);
    const normalizedDomain = normalizeBrandResolutionDomain(domain);
    if (normalizedKey && normalizedDomain) domains[normalizedKey] = normalizedDomain;
  }
  return domains;
}

function normalizeAliasEntries(source = {}) {
  const aliases = {};
  if (!isPlainObject(source)) return aliases;
  for (const [key, target] of Object.entries(source)) {
    const normalizedKey = normalizeBrandResolutionKey(key);
    const normalizedTarget = normalizeBrandResolutionKey(target);
    if (normalizedKey && normalizedTarget && normalizedKey !== normalizedTarget) aliases[normalizedKey] = normalizedTarget;
  }
  return aliases;
}

function normalizeBlockedEntries(values = []) {
  const blocked = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const key = normalizeBrandResolutionKey(value);
    if (key) blocked.add(key);
  }
  return blocked;
}

function parseBrandResolutionConfig(env) {
  const raw = String(env?.BRAND_DOMAIN_OVERRIDES || env?.BRAND_DOMAIN_MAP || "").trim();
  const config = {
    domains: {},
    aliases: {},
    blocked: new Set(DEFAULT_BLOCKED_MERCHANT_KEYS),
  };
  if (!raw) return config;
  try {
    const parsed = JSON.parse(raw);
    const source = isPlainObject(parsed?.merchant) ? parsed.merchant : parsed;
    if (!isPlainObject(source)) return config;
    for (const key of CONFIG_DOMAIN_KEYS) Object.assign(config.domains, normalizeDomainEntries(source[key]));
    Object.assign(config.domains, normalizeDomainEntries(source));
    for (const key of CONFIG_ALIAS_KEYS) Object.assign(config.aliases, normalizeAliasEntries(source[key]));
    for (const key of CONFIG_BLOCK_KEYS) {
      for (const blockedKey of normalizeBlockedEntries(source[key])) config.blocked.add(blockedKey);
    }
    return config;
  } catch {
    return config;
  }
}

function expandCandidateKeys(candidates, aliases) {
  const expanded = [];
  const seen = new Set();
  const visit = (candidate, depth = 0) => {
    if (!candidate || seen.has(candidate) || depth > 4) return;
    seen.add(candidate);
    expanded.push(candidate);
    visit(aliases[candidate] || SERVER_MERCHANT_ALIASES[candidate], depth + 1);
  };
  for (const candidate of candidates) visit(candidate);
  return expanded;
}

export function resolveServerBrandDomain({ kind, key, label, env }) {
  if (kind !== "merchant") return "";
  const rawLabel = String(label || "").trim();
  if (PEER_TRANSFER_IDENTIFIER_RE.test(`${key || ""} ${rawLabel}`)) return "";
  const candidates = [
    normalizeBrandResolutionKey(key),
    normalizeBrandResolutionKey(rawLabel),
  ].filter(Boolean);
  const config = parseBrandResolutionConfig(env);
  const expandedCandidates = expandCandidateKeys(candidates, config.aliases);
  if (expandedCandidates.some((candidate) => config.blocked.has(candidate))) return "";
  for (const candidate of expandedCandidates) {
    if (config.domains[candidate]) return config.domains[candidate];
  }
  for (const candidate of expandedCandidates) {
    if (SERVER_MERCHANT_DOMAINS[candidate]) return SERVER_MERCHANT_DOMAINS[candidate];
  }
  return "";
}

export const __brandResolutionInternals = {
  DEFAULT_BLOCKED_MERCHANT_KEYS,
  SERVER_MERCHANT_ALIASES,
  SERVER_MERCHANT_DOMAINS,
  parseBrandResolutionConfig,
};
