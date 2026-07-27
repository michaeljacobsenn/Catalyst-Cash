// Source-backed support resources used by financial-safety prompts and fallbacks.
// Product copy must remain jurisdiction-aware and must not imply emergency services.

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

const US = FINANCIAL_SAFETY_SUPPORT_RESOURCES.US;

export const FINANCIAL_SAFETY_RESOURCE_COPY = Object.freeze({
  US: Object.freeze({
    crisisImmediate: `If you are in crisis, contact the ${US.crisis988.displayName} by calling or texting ${US.crisis988.callOrText}, or text ${US.crisisTextLine.textKeyword} to ${US.crisisTextLine.textNumber} for the ${US.crisisTextLine.displayName}. You are not alone.`,
    crisisUrgent: `If you're in immediate danger or thinking about hurting yourself, call or text ${US.crisis988.callOrText} right now.`,
    crisisPrompt: `give ${US.crisis988.callOrText} / ${US.crisisTextLine.displayName} help immediately`,
    crisisPromptInternational: "use the user's local emergency or crisis service; never invent a number or assume U.S. jurisdiction",
    gamblingReferral: `If gambling feels difficult to control, contact the ${US.problemGambling.displayName}: ${US.problemGambling.callOrText}.`,
    gamblingPrompt: `refuse optimization; redirect to a safer financial move; give ${US.problemGambling.callOrText}`,
    gamblingPromptInternational: "refuse optimization; redirect safely; use the user's local problem-gambling service and never invent a number",
    hardshipPrompt: `give HUD counseling: ${US.housingCounseling.call}; ${US.creditCounseling.shortName}: ${US.creditCounseling.call}`,
    hardshipPromptInternational: "point to local housing, medication, or consumer-support services without assuming U.S. programs",
    financialAbuseReferral: `In the U.S., if you may be in danger, contact local emergency services or the ${US.domesticViolence.displayName} from a safe phone or browser: call ${US.domesticViolence.call} (${US.domesticViolence.numericAlias}) or text ${US.domesticViolence.textKeyword} to ${US.domesticViolence.textNumber}.`,
    scamReportReferral: `Report fraud or scams at ${US.reportFraud.sourceUrl}; for identity theft, use ${US.identityTheft.sourceUrl} to report it and build a recovery plan.`,
  }),
});
