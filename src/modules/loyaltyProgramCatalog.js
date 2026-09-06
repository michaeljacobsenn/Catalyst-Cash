/**
 * Curated loyalty-program reference data delivered through the signed catalog
 * envelope. The bundled set is always available offline; accepted OTA payloads
 * replace the runtime set until the next launch.
 */

import { loyaltyProgramEvidenceForId } from "./catalogCurrentnessEvidence.js";

import { isDecisionSectionRuntimeAuthorized } from "../../shared/recordCurrentnessRuntime.js";
export const LOYALTY_PROGRAM_CATALOG_SCHEMA_VERSION = 2;

const PROGRAM_TYPES = new Set(["bank", "hotel", "airline", "rental", "other"]);
const EVIDENCE_STATUSES = new Set(["VERIFIED", "EVIDENCE_DEBT"]);
const MAX_PROGRAMS = 100;

const BUNDLED_LOYALTY_PROGRAMS = [
  { id: "chase-ultimate-rewards", name: "Chase Ultimate Rewards", type: "bank", currency: "CHASE_UR", defaultCentsPerPoint: 1.5 },
  { id: "amex-membership-rewards", name: "American Express Membership Rewards", type: "bank", currency: "AMEX_MR", defaultCentsPerPoint: 1.5 },
  { id: "capital-one-miles", name: "Capital One Miles", type: "bank", currency: "CAPITAL_ONE", defaultCentsPerPoint: 1.45 },
  { id: "citi-thankyou-points", name: "Citi ThankYou Points", type: "bank", currency: "CITI_TYP", defaultCentsPerPoint: 1.5 },
  { id: "bilt-points", name: "Bilt Points", type: "bank", currency: "BILT", defaultCentsPerPoint: 1.55 },
  { id: "wells-fargo-rewards", name: "Wells Fargo Rewards", type: "bank", currency: "WELLS_FARGO", defaultCentsPerPoint: 1.4 },
  { id: "marriott-bonvoy", name: "Marriott Bonvoy", type: "hotel", currency: "MARRIOTT_BONVOY", defaultCentsPerPoint: 0.77 },
  { id: "hilton-honors", name: "Hilton Honors", type: "hotel", currency: "HILTON_HONORS", defaultCentsPerPoint: 0.41 },
  { id: "world-of-hyatt", name: "World of Hyatt", type: "hotel", currency: "HYATT_POINTS", defaultCentsPerPoint: 1.65 },
  { id: "ihg-one-rewards", name: "IHG One Rewards", type: "hotel", currency: "IHG_POINTS", defaultCentsPerPoint: 0.61 },
  { id: "wyndham-rewards", name: "Wyndham Rewards", type: "hotel", currency: "WYNDHAM", defaultCentsPerPoint: 0.67, logoUrl: "/img/loyalty-logos/wyndham-rewards.webp" },
  { id: "choice-privileges", name: "Choice Privileges", type: "hotel", currency: "CHOICE_POINTS", defaultCentsPerPoint: 0.5, logoUrl: "/img/loyalty-logos/choice-privileges.webp" },
  { id: "american-aadvantage", name: "American Airlines AAdvantage", type: "airline", currency: "AA_AADVANTAGE", defaultCentsPerPoint: 1.4 },
  { id: "delta-skymiles", name: "Delta SkyMiles", type: "airline", currency: "DELTA_SKYMILES", defaultCentsPerPoint: 1.1 },
  { id: "united-mileageplus", name: "United MileagePlus", type: "airline", currency: "UNITED_MILES", defaultCentsPerPoint: 1.3 },
  { id: "southwest-rapid-rewards", name: "Southwest Rapid Rewards", type: "airline", currency: "SOUTHWEST_RR", defaultCentsPerPoint: 1.3 },
  { id: "jetblue-trueblue", name: "JetBlue TrueBlue", type: "airline", currency: "JETBLUE_POINTS", defaultCentsPerPoint: 1.3 },
  { id: "atmos-rewards", name: "Atmos Rewards", type: "airline", currency: "ALASKA_MILES", defaultCentsPerPoint: 1.5, aliases: ["Alaska Mileage Plan", "Alaska Airlines Mileage Plan"], logoUrl: "/img/loyalty-logos/atmos-rewards.webp" },
  { id: "aeroplan", name: "Aeroplan", type: "airline", currency: "AEROPLAN", defaultCentsPerPoint: 1.4, aliases: ["Air Canada Aeroplan"], logoUrl: "/img/loyalty-logos/aeroplan.webp" },
  { id: "british-airways-club-avios", name: "British Airways Club (Avios)", type: "airline", currency: "AVIOS", defaultCentsPerPoint: 1.3, aliases: ["British Airways Executive Club", "Avios"], logoUrl: "/img/loyalty-logos/british-airways-club-avios.webp" },
  { id: "amtrak-guest-rewards", name: "Amtrak Guest Rewards", type: "other", currency: "AMTRAK_POINTS", defaultCentsPerPoint: 1.0, logoUrl: "/img/loyalty-logos/amtrak-guest-rewards.webp" },
  { id: "national-emerald-club", name: "National Emerald Club", type: "rental", currency: null, defaultCentsPerPoint: null },
  { id: "hertz-gold-plus-rewards", name: "Hertz Gold Plus Rewards", type: "rental", currency: null, defaultCentsPerPoint: null },
  { id: "enterprise-plus", name: "Enterprise Plus", type: "rental", currency: null, defaultCentsPerPoint: null, logoUrl: "/img/loyalty-logos/enterprise-plus.webp" },
  { id: "avis-preferred", name: "Avis Preferred", type: "rental", currency: null, defaultCentsPerPoint: null, logoUrl: "/img/loyalty-logos/avis-preferred.webp" },
];

let runtimePrograms = copyPrograms(BUNDLED_LOYALTY_PROGRAMS, { recordBound: false });

function cleanText(value, maxLength = 120) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, maxLength) : null;
}

function cleanLogoUrl(value) {
  const text = cleanText(value, 1000);
  if (!text) return null;
  if (/^\/img\/loyalty-logos\/[a-z0-9-]+(?:\.[a-f0-9]{12})?\.webp$/.test(text)) return text;
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function cleanHttpsUrl(value) {
  const text = cleanText(value, 1000);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

function cleanIsoDate(value) {
  const text = cleanText(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text || "")) return null;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : null;
}

function copyPrograms(programs = BUNDLED_LOYALTY_PROGRAMS, { recordBound = null } = {}) {
  return programs.map((program) => {
    const { recordBound: _ignoredRecordBinding, ...programCopy } = program;
    return {
      ...(loyaltyProgramEvidenceForId(program.id) || {}),
      ...programCopy,
      ...(Array.isArray(program.aliases) ? { aliases: [...program.aliases] } : {}),
      ...(recordBound === true || (recordBound == null && program.recordBound === true)
        ? { recordBound: true }
        : {}),
    };
  });
}

function normalizeCatalogProgram(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const id = cleanText(value.id, 80);
  const candidate = {
    ...(loyaltyProgramEvidenceForId(id) || {}),
    ...value,
  };
  const name = cleanText(candidate.name);
  const type = PROGRAM_TYPES.has(candidate.type) ? candidate.type : null;
  const currency = cleanText(candidate.currency, 80);
  const aliases = [...new Set((Array.isArray(candidate.aliases) ? candidate.aliases : []).slice(0, 12).map((alias) => cleanText(alias)).filter(Boolean))];
  const logoUrl = cleanLogoUrl(candidate.logoUrl);
  const source = cleanHttpsUrl(candidate.source);
  const secondarySource = cleanHttpsUrl(candidate.secondarySource);
  const lastReviewed = cleanIsoDate(candidate.lastReviewed);
  const status = candidate.status === "archived" ? "archived" : "active";
  const evidenceScope = cleanText(candidate.evidenceScope, 120);
  const evidenceStatus = EVIDENCE_STATUSES.has(candidate.evidenceStatus) ? candidate.evidenceStatus : "EVIDENCE_DEBT";
  const evidenceDebtReason = cleanText(candidate.evidenceDebtReason, 240)
    || (evidenceStatus === "EVIDENCE_DEBT" ? "no current official-program source proof is attached" : null);
  const valuation = value.defaultCentsPerPoint == null ? null : Number(value.defaultCentsPerPoint);
  if (!id || !/^[a-z0-9-]+$/.test(id) || !name || !type) return null;
  if (valuation != null && (!Number.isFinite(valuation) || valuation < 0.01 || valuation > 25)) return null;
  if (currency && !/^[A-Z0-9_]{2,80}$/.test(currency)) return null;
  if (source && secondarySource && source === secondarySource) return null;
  if (evidenceStatus === "VERIFIED" && (!source || !secondarySource || !lastReviewed || !evidenceScope || evidenceDebtReason)) return null;
  if (evidenceStatus === "EVIDENCE_DEBT" && !evidenceDebtReason) return null;
  return {
    id,
    name,
    type,
    currency,
    defaultCentsPerPoint: valuation == null ? null : Math.round(valuation * 100) / 100,
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(logoUrl ? { logoUrl } : {}),
    status,
    evidenceStatus,
    ...(source ? { source } : {}),
    ...(secondarySource ? { secondarySource } : {}),
    ...(evidenceScope ? { evidenceScope } : {}),
    ...(lastReviewed ? { lastReviewed } : {}),
    ...(evidenceDebtReason ? { evidenceDebtReason } : {}),
  };
}

export function normalizeLoyaltyProgramCatalog(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PROGRAMS) return null;
  const programs = value.map(normalizeCatalogProgram);
  if (programs.some((program) => !program)) return null;
  const ids = new Set(programs.map((program) => program.id));
  return ids.size === programs.length ? programs : null;
}

export function getActiveLoyaltyProgramCatalog() {
  return copyPrograms(runtimePrograms, {
    recordBound: isDecisionSectionRuntimeAuthorized("LOYALTY_PROGRAMS")
      ? null
      : false,
  });
}

export function getBundledLoyaltyProgramCatalog() {
  return copyPrograms(BUNDLED_LOYALTY_PROGRAMS);
}

export function getLoyaltyProgramsFromOtaEnvelope(envelope) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return null;
  if (Array.isArray(envelope.LOYALTY_PROGRAMS)) return envelope.LOYALTY_PROGRAMS;
  if (Array.isArray(envelope.payload?.LOYALTY_PROGRAMS)) return envelope.payload.LOYALTY_PROGRAMS;
  return null;
}

/** Whether this payload would apply, without applying it. */
export function isValidLoyaltyProgramCatalogPayload(payload) {
  const programs = Array.isArray(payload) ? payload : getLoyaltyProgramsFromOtaEnvelope(payload);
  return Boolean(normalizeLoyaltyProgramCatalog(programs));
}

export function injectOTALoyaltyProgramCatalog(payload) {
  const programs = Array.isArray(payload) ? payload : getLoyaltyProgramsFromOtaEnvelope(payload);
  const normalized = normalizeLoyaltyProgramCatalog(programs);
  if (!normalized) return false;
  runtimePrograms = copyPrograms(normalized, { recordBound: true });
  return true;
}

export function resetLoyaltyProgramCatalogToBundled() {
  runtimePrograms = copyPrograms(BUNDLED_LOYALTY_PROGRAMS, { recordBound: false });
}
