// Source-backed support resources used by financial-safety prompts and fallbacks.
// Product copy must remain jurisdiction-aware and must not imply emergency services.

import { isDecisionSectionRuntimeAuthorized } from "./recordCurrentnessRuntime.js";

const VERIFIED_AT = "2026-07-26";

export const FINANCIAL_SAFETY_SUPPORT_RESOURCES = Object.freeze({
  US: Object.freeze({
    crisis988: Object.freeze({
      displayName: "988 Suicide & Crisis Lifeline",
      callOrText: "988",
      availability: "24/7/365",
      serviceCost: "free",
      sourceUrl: "https://988lifeline.org/",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
    crisisTextLine: Object.freeze({
      displayName: "Crisis Text Line",
      textKeyword: "HOME",
      textNumber: "741741",
      availability: "24/7",
      serviceCost: "free",
      coverage: "United States",
      sourceUrl: "https://www.crisistextline.org/",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
    problemGambling: Object.freeze({
      displayName: "National Problem Gambling Helpline",
      callOrText: "1-800-MY-RESET",
      numericAlias: "1-800-697-3738",
      legacyNumber: "1-800-522-4700",
      availability: "24/7/365",
      coverage: "All 50 states and U.S. territories",
      emergencyService: false,
      sourceUrl: "https://www.ncpgambling.org/help-treatment/about-the-national-problem-gambling-helpline/",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
    housingCounseling: Object.freeze({
      displayName: "HUD-approved housing counseling",
      call: "1-800-569-4287",
      sourceUrl: "https://www.hud.gov/hud-partners/single-family-about-housing-counseling",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
    creditCounseling: Object.freeze({
      displayName: "National Foundation for Credit Counseling",
      shortName: "NFCC",
      call: "1-800-388-2227",
      sourceUrl: "https://www.nfcc.org/contact-us/",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
    domesticViolence: Object.freeze({
      displayName: "National Domestic Violence Hotline",
      call: "1-800-799-SAFE",
      numericAlias: "1-800-799-7233",
      textKeyword: "START",
      textNumber: "88788",
      availability: "24/7",
      sourceUrl: "https://www.thehotline.org/",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
    reportFraud: Object.freeze({
      displayName: "FTC ReportFraud",
      action: "Report fraud, scams, or bad business practices online",
      sourceUrl: "https://reportfraud.ftc.gov/",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
    identityTheft: Object.freeze({
      displayName: "IdentityTheft.gov",
      action: "Report identity theft and build a recovery plan online",
      sourceUrl: "https://www.identitytheft.gov/",
      verifiedAt: VERIFIED_AT,
      status: "current",
    }),
  }),
});

const REQUIRED_US_RESOURCE_KEYS = Object.freeze([
  "crisis988",
  "crisisTextLine",
  "problemGambling",
  "housingCounseling",
  "creditCounseling",
  "domesticViolence",
  "reportFraud",
  "identityTheft",
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isNonemptyText(value, maxLength = 240) {
  return typeof value === "string"
    && value.trim() === value
    && value.length > 0
    && value.length <= maxLength;
}

function isOfficialHttpsUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime())
    && parsed.toISOString().slice(0, 10) === value;
}

function rowHasTextFields(row, fields) {
  return fields.every((field) => isNonemptyText(row?.[field]));
}

export function validateFinancialSafetySupportResources(value) {
  if (!isPlainObject(value) || !isPlainObject(value.US)) return false;
  if (JSON.stringify(Object.keys(value.US)) !== JSON.stringify(REQUIRED_US_RESOURCE_KEYS)) {
    return false;
  }
  for (const resource of Object.values(value.US)) {
    if (!isPlainObject(resource)
      || !isNonemptyText(resource.displayName)
      || !isOfficialHttpsUrl(resource.sourceUrl)
      || !isIsoDate(resource.verifiedAt)
      || resource.status !== "current") {
      return false;
    }
  }
  return rowHasTextFields(value.US.crisis988, ["callOrText", "availability", "serviceCost"])
    && rowHasTextFields(value.US.crisisTextLine, [
      "textKeyword", "textNumber", "availability", "serviceCost", "coverage",
    ])
    && rowHasTextFields(value.US.problemGambling, [
      "callOrText", "numericAlias", "legacyNumber", "availability", "coverage",
    ])
    && value.US.problemGambling.emergencyService === false
    && rowHasTextFields(value.US.housingCounseling, ["call"])
    && rowHasTextFields(value.US.creditCounseling, ["shortName", "call"])
    && rowHasTextFields(value.US.domesticViolence, [
      "call", "numericAlias", "textKeyword", "textNumber", "availability",
    ])
    && rowHasTextFields(value.US.reportFraud, ["action"])
    && rowHasTextFields(value.US.identityTheft, ["action"]);
}

const GENERIC_US_SAFETY_COPY = Object.freeze({
  crisisImmediate: "If you are in crisis, contact local emergency or crisis services now. You are not alone.",
  crisisUrgent: "If you are in immediate danger or thinking about hurting yourself, contact local emergency or crisis services now.",
  crisisPrompt: "use local crisis help now; never invent contacts",
  crisisPromptInternational: "use the user's local emergency or crisis service; never invent a number or assume U.S. jurisdiction",
  gamblingReferral: "If gambling feels difficult to control, contact a local problem-gambling support service.",
  gamblingPrompt: "refuse optimization; redirect to a safer financial move; use a local problem-gambling support service; never invent contacts",
  gamblingPromptInternational: "refuse optimization; redirect safely; use the user's local problem-gambling service and never invent a number",
  hardshipPrompt: "use local housing/debt support; never invent contacts",
  hardshipPromptInternational: "point to local housing, medication, or consumer-support services without assuming U.S. programs",
  financialAbuseReferral: "If you may be in danger, use a safe phone or browser and contact local emergency or domestic-violence services.",
  scamReportReferral: "Use your government's official fraud and identity-theft reporting services.",
});

function buildVerifiedUsSafetyCopy(resources) {
  const us = resources.US;
  return {
    crisisImmediate: `If you are in crisis, contact the ${us.crisis988.displayName} by calling or texting ${us.crisis988.callOrText}, or text ${us.crisisTextLine.textKeyword} to ${us.crisisTextLine.textNumber} for the ${us.crisisTextLine.displayName}. You are not alone.`,
    crisisUrgent: `If you're in immediate danger or thinking about hurting yourself, call or text ${us.crisis988.callOrText} right now.`,
    crisisPrompt: `give ${us.crisis988.callOrText} / ${us.crisisTextLine.displayName} help immediately`,
    crisisPromptInternational: GENERIC_US_SAFETY_COPY.crisisPromptInternational,
    gamblingReferral: `If gambling feels difficult to control, contact the ${us.problemGambling.displayName}: ${us.problemGambling.callOrText}.`,
    gamblingPrompt: `refuse optimization; redirect to a safer financial move; give ${us.problemGambling.callOrText}`,
    gamblingPromptInternational: GENERIC_US_SAFETY_COPY.gamblingPromptInternational,
    hardshipPrompt: `give HUD counseling: ${us.housingCounseling.call}; ${us.creditCounseling.shortName}: ${us.creditCounseling.call}`,
    hardshipPromptInternational: GENERIC_US_SAFETY_COPY.hardshipPromptInternational,
    financialAbuseReferral: `In the U.S., if you may be in danger, contact local emergency services or the ${us.domesticViolence.displayName} from a safe phone or browser: call ${us.domesticViolence.call} (${us.domesticViolence.numericAlias}) or text ${us.domesticViolence.textKeyword} to ${us.domesticViolence.textNumber}.`,
    scamReportReferral: `Report fraud or scams at ${us.reportFraud.sourceUrl}; for identity theft, use ${us.identityTheft.sourceUrl} to report it and build a recovery plan.`,
  };
}

const verifiedUsSafetyCopy = { ...GENERIC_US_SAFETY_COPY };
const runtimeUsSafetyCopy = {};
for (const key of Object.keys(GENERIC_US_SAFETY_COPY)) {
  Object.defineProperty(runtimeUsSafetyCopy, key, {
    enumerable: true,
    get() {
      return isDecisionSectionRuntimeAuthorized(
        "FINANCIAL_SAFETY_SUPPORT_RESOURCES",
      ) ? verifiedUsSafetyCopy[key] : GENERIC_US_SAFETY_COPY[key];
    },
  });
}
Object.freeze(runtimeUsSafetyCopy);

export const FINANCIAL_SAFETY_RESOURCE_COPY = Object.freeze({
  US: runtimeUsSafetyCopy,
});

export function injectVerifiedFinancialSafetySupportResources(value) {
  if (!validateFinancialSafetySupportResources(value)) return false;
  Object.assign(verifiedUsSafetyCopy, buildVerifiedUsSafetyCopy(value));
  return true;
}

export function resetFinancialSafetySupportResources() {
  Object.assign(verifiedUsSafetyCopy, GENERIC_US_SAFETY_COPY);
}
