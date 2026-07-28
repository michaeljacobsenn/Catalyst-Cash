/**
 * Source-level evidence shared by catalog rows that repeat the same official
 * product or program terms. A source review is intentionally recorded once per
 * canonical source group; consumers may project it onto equivalent rows.
 *
 * `reviewedAt` means the linked official source was fetched and reviewed on
 * that date. It does not validate unrelated fields such as point valuations,
 * which are governed by the VALUATIONS surface.
 */

export const CATALOG_SOURCE_REVIEWED_AT = "2026-07-26";

const AMEX_TERMS_ROOT = "https://global.americanexpress.com/card-benefits/terms/";
const AMEX_BENEFITS_ROOT = "https://global.americanexpress.com/card-benefits/view-all/";

function amexEvidence(slug) {
  return {
    source: `${AMEX_TERMS_ROOT}${slug}`,
    secondarySource: `${AMEX_BENEFITS_ROOT}${slug}`,
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-benefit-terms",
  };
}

export const PUBLIC_OFFER_EVIDENCE_BY_CARD = Object.freeze({
  "American Express Platinum Card": amexEvidence("platinum"),
  "American Express Gold Card": amexEvidence("gold"),
  "American Express Green Card": amexEvidence("green"),
  "Blue Cash Everyday Card": amexEvidence("blue-cash-everyday"),
  "Blue Cash Preferred Card": amexEvidence("blue-cash-preferred"),
  "American Express Business Gold Card": amexEvidence("business-gold"),
  "American Express Business Platinum Card": amexEvidence("business-platinum"),
  "The Business Platinum Card from American Express": amexEvidence("business-platinum"),
  "Delta SkyMiles Gold American Express Card": amexEvidence("delta-skymiles-gold"),
  "Delta SkyMiles Gold Business American Express Card": amexEvidence("delta-skymiles-gold-business"),
  "Delta SkyMiles Platinum American Express Card": amexEvidence("delta-skymiles-platinum"),
  "Delta SkyMiles Platinum Business American Express Card": amexEvidence("delta-skymiles-platinum-business"),
  "Delta SkyMiles Reserve American Express Card": amexEvidence("delta-skymiles-reserve"),
  "Delta SkyMiles Reserve Business American Express Card": amexEvidence("delta-skymiles-reserve-business"),
  "Hilton Honors American Express Surpass Card": amexEvidence("hilton-honors-surpass"),
  "Hilton Honors American Express Business Card": amexEvidence("hilton-honors-business"),
  "Hilton Honors American Express Aspire Card": amexEvidence("hilton-honors-aspire"),
  "Marriott Bonvoy Brilliant American Express Card": amexEvidence("marriott-bonvoy-brilliant"),
  "Chase Sapphire Preferred": {
    source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred",
    secondarySource: "https://www.chase.com/sapphire-cards/personal/preferred",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-and-benefit-terms",
  },
  "Chase Sapphire Reserve": {
    source: "https://creditcards.chase.com/rewards-credit-cards/sapphire/reserve",
    secondarySource: "https://www.chase.com/sapphire-cards/personal/reserve",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-and-benefit-terms",
  },
  "Chase Sapphire Reserve for Business": {
    source: "https://creditcards.chase.com/business-credit-cards/sapphire/reserve",
    secondarySource: "https://www.chase.com/personal/credit-cards/education/chase-cards/sapphire-reserve-vs-sapphire-reserve-for-business",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-and-benefit-terms",
  },
  "Chase Ink Business Cash or Unlimited": {
    source: "https://creditcards.chase.com/a1/business-compare-cards/0626",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-multi-product-benefit-terms",
  },
  "Chase Freedom": {
    source: "https://www.chase.com/content/chase-ux/en/personal/credit-cards/freedom/freedomfive",
    secondarySource: "https://creditcards.chase.com/cash-back-credit-cards/freedom/flex",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-family-benefit-terms",
  },
  "Southwest Rapid Rewards Plus": {
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/plus",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Southwest Rapid Rewards Priority": {
    source: "https://creditcards.chase.com/travel-credit-cards/southwest/priority",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "United Explorer": {
    source: "https://creditcards.chase.com/travel-credit-cards/united/united-explorer",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Capital One Venture X": {
    source: "https://www.capitalone.com/credit-cards/venture-x/",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Capital One Venture X Business": {
    source: "https://www.capitalone.com/small-business/credit-cards/venture-x-business/",
    secondarySource: "https://www.capitalone.com/learn-grow/business-resources/travel-perks-only-with-venture-x-business/",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-and-benefit-terms",
  },
  "Capital One Venture": {
    source: "https://www.capitalone.com/credit-cards/venture/",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Citi Strata Premier": {
    source: "https://www.citi.com/credit-cards/citi-strata-premier-credit-card",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Citi Strata Elite": {
    source: "https://www.citi.com/credit-cards/citi-strata-elite-credit-card",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Citi / AAdvantage Globe Mastercard": {
    source: "https://www.citi.com/credit-cards/citi-aadvantage-globe-mastercard",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Citi / AAdvantage Executive World Elite Mastercard": {
    source: "https://www.citi.com/credit-cards/citi-aadvantage-executive-world-elite-mastercard",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Bank of America Premium Rewards": {
    source: "https://www.bankofamerica.com/credit-cards/products/premium-rewards-credit-card/",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Bank of America Premium Rewards Elite": {
    source: "https://www.bankofamerica.com/credit-cards/products/premium-rewards-elite-credit-card/",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "U.S. Bank Altitude Connect Visa Signature Card": {
    source: "https://www.usbank.com/credit-cards/altitude-connect-visa-signature-credit-card.html",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "U.S. Bank Altitude Go Visa Signature Card": {
    source: "https://www.usbank.com/credit-cards/altitude-go-visa-signature-credit-card.html",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "U.S. Bank Triple Cash Rewards Visa Business Card": {
    source: "https://www.usbank.com/business-banking/business-credit-cards/business-triple-cash-back-credit-card.html",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-product-terms",
  },
  "Wells Fargo Autograph Journey Card": {
    source: "https://www.wellsfargo.com/credit-cards/autograph-journey-visa/terms/",
    reviewedAt: CATALOG_SOURCE_REVIEWED_AT,
    evidenceScope: "official-card-terms",
  },
});

/**
 * Rows listed here passed a benefit-specific review against the linked official
 * source on 2026-07-26. The review required source content to identify the
 * published benefit plus its amount and any applicable 2026 expiry. Merely
 * reaching a product page was not sufficient.
 */
const SEMANTICALLY_VERIFIED_PUBLIC_OFFER_IDS = new Set([
  "pub:chase-sapphire-reserve-lyft-credit",
  "pub:chase-sapphire-reserve-edit-hotel-credit",
  "pub:chase-sapphire-reserve-select-hotel-credit",
  "pub:chase-sapphire-reserve-exclusive-tables-credit",
  "pub:chase-sapphire-reserve-stubhub-credit",
  "pub:chase-sapphire-reserve-apple-subscriptions",
  "pub:chase-sapphire-reserve-peloton-membership-credit",
  "pub:chase-ink-instacart-monthly-credit",
  "pub:chase-sapphire-reserve-business-edit-hotel-credit",
  "pub:chase-sapphire-reserve-business-select-hotel-credit",
  "pub:chase-sapphire-reserve-business-lyft-credit",
  "pub:chase-sapphire-reserve-business-doordash-restaurant-credit",
  "pub:chase-sapphire-reserve-business-google-workspace-credit",
  "pub:chase-sapphire-reserve-business-ziprecruiter-credit",
  "pub:chase-sapphire-reserve-business-giftcards-credit",
  "pub:chase-doordash-nonrestaurant-credit",
  "pub:chase-doordash-restaurant-credit",
  "pub:chase-freedom-doordash-quarterly-nonrestaurant-credit",
  "pub:amex-green-clear-plus-credit",
  "pub:amex-gold-dining-credit",
  "pub:amex-gold-resy-credit",
  "pub:amex-platinum-uber-one-credit",
  "pub:amex-platinum-airline-fee-credit",
  "pub:amex-platinum-hotel-credit",
  "pub:amex-platinum-clear-plus-credit",
  "pub:amex-platinum-oura-ring-credit",
  "pub:amex-platinum-digital-entertainment-credit",
  "pub:amex-platinum-resy-credit",
  "pub:amex-business-gold-flex-business-credit",
  "pub:amex-business-platinum-hotel-credit",
  "pub:amex-business-platinum-airline-fee-credit",
  "pub:amex-business-platinum-clear-plus-credit",
  "pub:amex-business-platinum-hilton-credit",
  "pub:amex-marriott-brilliant-dining-credit",
  "pub:amex-delta-platinum-resy-credit",
  "pub:amex-delta-reserve-resy-credit",
  "pub:capital-one-venture-x-travel-credit",
  "pub:capital-one-venture-x-business-travel-credit",
  "pub:capital-one-venture-x-business-anniversary-miles",
  "pub:capital-one-venture-x-anniversary-miles",
  "pub:citi-strata-elite-splurge-credit",
  "pub:citi-strata-elite-blacklane-credit",
  "pub:citi-aadvantage-globe-inflight-credit",
  "pub:citi-aadvantage-globe-splurge-credit",
  "pub:citi-aadvantage-globe-turo-credit",
  "pub:wells-fargo-autograph-journey-airline-credit",
  "pub:us-bank-altitude-go-streaming-credit",
  "pub:us-bank-triple-cash-software-credit",
  "pub:bofa-premium-rewards-elite-lifestyle-credit",
  "pub:chase-sapphire-preferred-apple-tv",
  "pub:chase-united-explorer-instacart-credit",
  "pub:chase-southwest-plus-instacart-credit",
  "pub:chase-southwest-priority-instacart-credit",
  "pub:chase-southwest-plus-doordash-nonrestaurant-credit",
  "pub:chase-southwest-priority-doordash-nonrestaurant-credit",
  "pub:amex-platinum-uber-cash-december-bonus-2026",
  "pub:amex-hilton-aspire-resort-credit",
  "pub:amex-hilton-aspire-clear-plus-credit",
  "pub:amex-delta-platinum-business-resy-credit",
  "pub:amex-delta-reserve-business-resy-credit",
  "pub:amex-business-platinum-dell-spend-credit",
  "pub:amex-business-platinum-wireless-credit",
]);

export function publicOfferEvidenceForCard(cardName, offerId) {
  const evidence = PUBLIC_OFFER_EVIDENCE_BY_CARD[String(cardName || "")];
  if (!evidence) return null;
  const { reviewedAt: _sourceGroupReviewedAt, ...governingSources } = evidence;
  const receivedBenefitSpecificReview = SEMANTICALLY_VERIFIED_PUBLIC_OFFER_IDS.has(String(offerId || ""));
  return {
    ...governingSources,
    evidenceStatus: "EVIDENCE_DEBT",
    evidenceDebtReason: receivedBenefitSpecificReview
      ? "manual benefit review is reusable partial evidence, but no content-bound record receipt proves every monetary and lifecycle field"
      : "official source identified, but benefit-specific amount and terms were not proven in deterministic source content",
  };
}

export const LOYALTY_PROGRAM_EVIDENCE_BY_ID = Object.freeze({
  "chase-ultimate-rewards": {
    source: "https://www.chase.com/personal/credit-cards/education/basics/how-chase-ultimate-rewards-works",
    secondarySource: "https://www.chase.com/personal/credit-cards/education/rewards-benefits/guide-to-chase-credit-card-rewards",
  },
  "amex-membership-rewards": {
    source: "https://www.americanexpress.com/en-us/benefits/rewards/membership-rewards/",
    secondarySource: "https://www.americanexpress.com/content/dam/amex/us/rewards/membership-rewards/mr-terms-conditions-june-2026-v2.pdf",
  },
  "capital-one-miles": {
    source: "https://www.capitalone.com/learn-grow/money-management/ways-to-redeem-venture-miles/",
    secondarySource: "https://www.capitalone.com/learn-grow/money-management/venture-miles-transfer-partnerships/",
  },
  "citi-thankyou-points": {
    source: "https://www.citi.com/credit-cards/citi-thankyou-rewards",
    secondarySource: "https://www.thankyou.com/cms/thankyou/help.page",
  },
  "bilt-points": {
    source: "https://www.biltrewards.com/",
    secondarySource: "https://www.biltrewards.com/terms",
  },
  "wells-fargo-rewards": {
    source: "https://www.wellsfargo.com/rewards/",
    secondarySource: "https://www.wellsfargo.com/credit-cards/agreements/",
  },
  "marriott-bonvoy": {
    source: "https://www.marriott.com/loyalty.mi",
    secondarySource: "https://www.marriott.com/loyalty/terms/default.mi",
  },
  "hilton-honors": {
    source: "https://www.hilton.com/en/hilton-honors/",
    secondarySource: "https://www.hilton.com/en/hilton-honors/terms/",
  },
  "world-of-hyatt": {
    source: "https://world.hyatt.com/content/gp/en/program-overview.html",
    secondarySource: "https://help.hyatt.com/en/hyatt-terms/world-of-hyatt-terms.html",
  },
  "ihg-one-rewards": {
    source: "https://www.ihg.com/onerewards/content/us/en/home",
    secondarySource: "https://www.ihg.com/content/us/en/customer-care/member-tc",
  },
  "wyndham-rewards": {
    source: "https://www.wyndhamhotels.com/wyndham-rewards",
    secondarySource: "https://www.wyndhamhotels.com/wyndham-rewards/terms",
  },
  "choice-privileges": {
    source: "https://www.choicehotels.com/choice-privileges",
    secondarySource: "https://www.choicehotels.com/choice-privileges/rules-regulations",
  },
  "american-aadvantage": {
    source: "https://www.aa.com/i18n/aadvantage-program/aadvantage-program.jsp",
    secondarySource: "https://www.aa.com/i18n/aadvantage-program/aadvantage-terms-and-conditions.jsp",
  },
  "delta-skymiles": {
    source: "https://www.delta.com/us/en/skymiles/overview",
    secondarySource: "https://www.delta.com/us/en/skymiles/program-resources/program-rules",
  },
  "united-mileageplus": {
    source: "https://www.united.com/en/us/fly/mileageplus.html",
    secondarySource: "https://www.united.com/en/us/fly/mileageplus/rules.html",
  },
  "southwest-rapid-rewards": {
    source: "https://www.southwest.com/rapid-rewards/",
    secondarySource: "https://www.southwest.com/about-southwest/terms-and-conditions/rapid-rewards/",
  },
  "jetblue-trueblue": {
    source: "https://www.jetblue.com/trueblue",
    secondarySource: "https://www.jetblue.com/trueblue/terms-and-conditions",
  },
  "atmos-rewards": {
    source: "https://news.alaskaair.com/loyalty/introducing-atmos-rewards/",
    secondarySource: "https://www.alaskaair.com/atmosrewards/content/legal/terms",
  },
  aeroplan: {
    source: "https://www.aircanada.com/ca/en/aco/home/aeroplan.html",
    secondarySource: "https://www.aircanada.com/ca/en/aco/home/aeroplan/legal/terms-and-conditions.html",
  },
  "british-airways-club-avios": {
    source: "https://www.britishairways.com/content/the-british-airways-club",
    secondarySource: "https://www.britishairways.com/en-us/information/legal/british-airways-club-terms-and-conditions",
  },
  "amtrak-guest-rewards": {
    source: "https://www.amtrak.com/guestrewards/home",
    secondarySource: "https://www.amtrak.com/guestrewards/terms",
  },
  "national-emerald-club": {
    source: "https://www.nationalcar.com/en/emerald-club.html",
    secondarySource: "https://www.nationalcar.com/en/support/car-rental-faqs/emerald-club-terms-and-conditions.html",
  },
  "hertz-gold-plus-rewards": {
    source: "https://www.hertz.com/us/en/enrollment",
    secondarySource: "https://www.hertz.com/us/en/gold-plus-rewards/redeem-rewards",
  },
  "enterprise-plus": {
    source: "https://www.enterprise.com/en/loyalty.html",
    secondarySource: "https://www.enterprise.com/en/loyalty/enterprise-plus-terms-conditions.html",
  },
  "avis-preferred": {
    source: "https://www.avis.com/en/loyalty-profile/avis-preferred",
    secondarySource: "https://www.avis.com/content/dam/avis/na/ca/common/pdf-files/4766_AV_Loyalty_Terms_8.14.17.pdf",
  },
});

/**
 * These official programs blocked or timed out deterministic source retrieval
 * on 2026-07-26. Their URLs remain useful governing-source candidates, but the
 * rows must stay evidence debt until both required sources can be reviewed.
 */
const LOYALTY_PROGRAM_ACCESS_DEBT_IDS = new Set([
  "american-aadvantage",
  "british-airways-club-avios",
  "choice-privileges",
  "hilton-honors",
  "ihg-one-rewards",
  "united-mileageplus",
  "world-of-hyatt",
]);

export function loyaltyProgramEvidenceForId(id) {
  const programId = String(id || "");
  const evidence = LOYALTY_PROGRAM_EVIDENCE_BY_ID[programId];
  if (!evidence) return null;
  const isAccessDebt = LOYALTY_PROGRAM_ACCESS_DEBT_IDS.has(programId);
  return {
    ...evidence,
    status: "active",
    evidenceScope: "official-program-identity-currency-and-rules",
    evidenceStatus: isAccessDebt ? "EVIDENCE_DEBT" : "VERIFIED",
    ...(isAccessDebt
      ? {
          evidenceDebtReason: "one or both required official program sources blocked or timed out deterministic retrieval on 2026-07-26",
        }
      : { lastReviewed: CATALOG_SOURCE_REVIEWED_AT }),
  };
}
