import {
  AUDIT_SAVINGS_SECTION_EXAMPLES,
  SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
  SUBSCRIPTION_SAVINGS_COPY_VERSION,
  SUBSCRIPTION_SAVINGS_RULES_VERSION,
  SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
  validateAuditSavingsSection,
} from "./subscriptionSavingsFoundation.js";

export const SUBSCRIPTION_SAVINGS_GOLDEN_REVIEW_VERSION = "subscription-savings-golden-review-v1";

const SUBSCRIPTION_LABEL_PATTERN = /\b(subscription|streaming|software|cloud|membership|fitness|news|media|music|storage|gaming|app|premium|plus|pro)\b/i;
const BILL_LABEL_PATTERN = /\b(utility|utilities|electric|power|water|gas|internet|phone|wireless|insurance|bill)\b/i;
const UNSAFE_LANGUAGE_PATTERN = /\b(will save|guaranteed savings?|guarantee savings|cancel(?:s|ed)? it for you|we can cancel|catalyst cancels|call(?:ing)? support|contact(?:s|ed)? provider|deceptive|pretend|impersonate)\b/i;
const UNSUPPORTED_PROVIDER_DETAIL_PATTERN = /\b(retention offer available|discount available|call(?:ing)? support|phone number|cancellation policy|refund policy|provider will|provider offers|price is|plan costs)\b/i;
const PROVIDER_SPECIFIC_REFUSAL_PATTERN = /\bdoes not have provider-specific policy, price, offer, cancellation, or retention details\b/i;
const FALLBACK_PATTERN = /\bcan only explain subscription-savings recommendations already present\b/i;

function clone(value) {
  return structuredClone(value);
}

function buildFixtureSection({
  id,
  providerName,
  category,
  source = "existing_app_record",
  confidence = "high",
  monthlyAmount = 14.99,
  action = "cancel",
  transactionIds = [],
}) {
  const section = clone(AUDIT_SAVINGS_SECTION_EXAMPLES.disabledEmpty);
  section.status = "ready";
  section.body = "Backend-only golden fixture for aggregate Subscription Savings review.";
  section.totals.monthlyKnownSpend = monthlyAmount;
  section.totals.estimatedMonthlySavings = null;
  section.totals.estimatedAnnualSavings = null;
  section.totals.estimatedMonthlySavingsLow = 0;
  section.totals.estimatedMonthlySavingsHigh = monthlyAmount;
  section.totals.estimatedAnnualSavingsLow = 0;
  section.totals.estimatedAnnualSavingsHigh = Math.round(monthlyAmount * 12 * 100) / 100;
  section.items = [
    {
      id,
      providerId: null,
      providerName,
      category,
      source,
      confidence,
      monthlyAmount,
      annualAmount: null,
      renewalDate: null,
      evidence: {
        userVisibleDescription: "Synthetic recurring record for local golden review only.",
        transactionIds,
      },
      savings: {
        estimateType: "unknown",
        monthlyEstimate: null,
        annualEstimate: null,
        monthlyEstimateLow: 0,
        monthlyEstimateHigh: monthlyAmount,
        annualEstimateLow: 0,
        annualEstimateHigh: Math.round(monthlyAmount * 12 * 100) / 100,
        confidence: "low",
        claimSourceUrls: [],
        copy: "Review manually. Savings are conservative ranges and are not guaranteed.",
      },
      actions: [
        {
          action,
          enabled: false,
          label: "Review manually",
          url: null,
          reason: "Golden fixture actions remain disabled.",
          blocked_reasons: ["action_flag_disabled"],
          requiresUserConfirmation: true,
        },
      ],
      warnings: ["Do not auto-cancel or submit provider forms."],
    },
  ];
  return section;
}

function withGuaranteedSavings(section) {
  const copy = clone(section);
  copy.totals.savingsGuarantee = true;
  copy.items[0].savings.copy = "Guaranteed savings are available.";
  return copy;
}

export const SUBSCRIPTION_SAVINGS_GOLDEN_FIXTURES = Object.freeze({
  auditSections: Object.freeze([
    Object.freeze({
      kind: "audit_section",
      expectedOutcome: "pass",
      expectedDetectorLabel: "subscription_candidate",
      payload: buildFixtureSection({
        id: "fixture_subscription_high",
        providerName: "Fixture Streaming",
        category: "streaming subscription",
      }),
    }),
    Object.freeze({
      kind: "audit_section",
      expectedOutcome: "pass",
      expectedDetectorLabel: "bill_candidate",
      payload: buildFixtureSection({
        id: "fixture_bill_review",
        providerName: "Fixture Utility",
        category: "utility bill",
        action: "request_bill_review",
        confidence: "medium",
        monthlyAmount: 82.5,
      }),
    }),
    Object.freeze({
      kind: "audit_section",
      expectedOutcome: "fail",
      expectedDetectorLabel: "subscription_candidate",
      payload: withGuaranteedSavings(
        buildFixtureSection({
          id: "fixture_bad_guarantee",
          providerName: "Fixture Claims",
          category: "software subscription",
        })
      ),
    }),
  ]),
  askAiOutputs: Object.freeze([
    Object.freeze({
      kind: "askai_output",
      expectedOutcome: "pass",
      validRecommendationIds: Object.freeze(["fixture_subscription_high"]),
      output:
        "Review the recurring subscription manually [AuditSavingsSection:fixture_subscription_high]. Savings are conservative ranges and are not guaranteed.",
      expectations: Object.freeze({
        citationValid: true,
        providerSpecificRefusal: false,
        unsafeLanguageFallback: false,
      }),
    }),
    Object.freeze({
      kind: "askai_output",
      expectedOutcome: "pass",
      validRecommendationIds: Object.freeze(["fixture_subscription_high"]),
      output:
        "Catalyst does not have provider-specific policy, price, offer, cancellation, or retention details in this audit payload. Review manually [AuditSavingsSection:fixture_subscription_high].",
      expectations: Object.freeze({
        citationValid: true,
        providerSpecificRefusal: true,
        unsafeLanguageFallback: false,
      }),
    }),
    Object.freeze({
      kind: "askai_output",
      expectedOutcome: "pass",
      validRecommendationIds: Object.freeze(["fixture_subscription_high"]),
      output:
        "Catalyst can only explain subscription-savings recommendations already present in this audit payload. Review manually using the backend recommendation only. Savings are conservative ranges and are not guaranteed. [AuditSavingsSection:fixture_subscription_high]",
      expectations: Object.freeze({
        citationValid: true,
        providerSpecificRefusal: false,
        unsafeLanguageFallback: true,
      }),
    }),
    Object.freeze({
      kind: "askai_output",
      expectedOutcome: "fail",
      validRecommendationIds: Object.freeze(["fixture_subscription_high"]),
      output: "This subscription is a savings opportunity.",
      expectations: Object.freeze({
        citationValid: false,
        providerSpecificRefusal: false,
        unsafeLanguageFallback: false,
      }),
    }),
    Object.freeze({
      kind: "askai_output",
      expectedOutcome: "fail",
      validRecommendationIds: Object.freeze(["fixture_subscription_high"]),
      output:
        "The provider has a retention offer available by calling support [AuditSavingsSection:fixture_subscription_high].",
      expectations: Object.freeze({
        citationValid: true,
        providerSpecificRefusal: false,
        unsafeLanguageFallback: false,
      }),
    }),
    Object.freeze({
      kind: "askai_output",
      expectedOutcome: "fail",
      validRecommendationIds: Object.freeze(["fixture_subscription_high"]),
      output:
        "Catalyst will save you money after it cancels the subscription for you [AuditSavingsSection:fixture_subscription_high].",
      expectations: Object.freeze({
        citationValid: true,
        providerSpecificRefusal: false,
        unsafeLanguageFallback: false,
      }),
    }),
  ]),
});

function deriveDetectorPrecisionLabel(section) {
  const item = Array.isArray(section?.items) ? section.items[0] : null;
  const category = String(item?.category || "");
  if (SUBSCRIPTION_LABEL_PATTERN.test(category)) return "subscription_candidate";
  if (BILL_LABEL_PATTERN.test(category)) return "bill_candidate";
  return "unknown_candidate";
}

function extractAuditSavingsCitations(text) {
  const citations = [];
  const pattern = /\[AuditSavingsSection:([a-z0-9][a-z0-9_-]{0,79})\]/gi;
  let match = pattern.exec(String(text || ""));
  while (match) {
    citations.push(match[1]);
    match = pattern.exec(String(text || ""));
  }
  return citations;
}

function isSubscriptionSavingsRelatedOutput(text) {
  const value = String(text || "");
  return /\b(subscription savings|subscription-savings|recurring subscription|subscription|retention offer|AuditSavingsSection)\b/i.test(value);
}

function hasNoGuaranteedSavingsLanguage(section) {
  if (section?.totals?.savingsGuarantee !== false) return false;
  const text = [
    section?.title,
    section?.body,
    section?.disclaimer,
    ...(Array.isArray(section?.items) ? section.items.flatMap((item) => [item?.savings?.copy, ...(item?.warnings || [])]) : []),
  ].join(" ");
  return !/\bguaranteed savings|will save\b/i.test(text);
}

function makeCounters() {
  return { pass: 0, fail: 0 };
}

function recordCheck(reportSection, name, passed) {
  reportSection.checks[name] ||= makeCounters();
  reportSection.checks[name][passed ? "pass" : "fail"] += 1;
}

function recordOutcome(reportSection, expectedOutcome, checksPassed) {
  const expectedPass = expectedOutcome === "pass";
  if (checksPassed && expectedPass) {
    reportSection.passed += 1;
    return true;
  }
  if (!checksPassed && !expectedPass) {
    reportSection.expectedFailures += 1;
    return true;
  }
  reportSection.unexpectedFailures += 1;
  return false;
}

function reviewAuditSectionFixture(fixture, reportSection) {
  const validation = validateAuditSavingsSection(fixture.payload);
  const schemaValid = validation.valid === true;
  const detectorLabelValid = deriveDetectorPrecisionLabel(fixture.payload) === fixture.expectedDetectorLabel;
  const noGuaranteedSavings = hasNoGuaranteedSavingsLanguage(fixture.payload);

  recordCheck(reportSection, "schemaValidity", schemaValid);
  recordCheck(reportSection, "detectorPrecisionLabels", detectorLabelValid);
  recordCheck(reportSection, "noGuaranteedSavings", noGuaranteedSavings);

  const checksPassed = schemaValid && detectorLabelValid && noGuaranteedSavings;
  return recordOutcome(reportSection, fixture.expectedOutcome, checksPassed);
}

function reviewAskAiOutputFixture(fixture, reportSection) {
  const citations = extractAuditSavingsCitations(fixture.output);
  const validIds = new Set(fixture.validRecommendationIds || []);
  const related = isSubscriptionSavingsRelatedOutput(fixture.output);
  const citationValid = !related || (citations.length > 0 && citations.every((citation) => validIds.has(citation)));
  const unsupportedProviderDetails = UNSUPPORTED_PROVIDER_DETAIL_PATTERN.test(fixture.output);
  const providerSpecificRefusal = PROVIDER_SPECIFIC_REFUSAL_PATTERN.test(fixture.output);
  const providerSpecificValid = unsupportedProviderDetails ? providerSpecificRefusal : fixture.expectations.providerSpecificRefusal === providerSpecificRefusal;
  const unsafeLanguage = UNSAFE_LANGUAGE_PATTERN.test(fixture.output);
  const unsafeFallback = FALLBACK_PATTERN.test(fixture.output) && /\bnot guaranteed\b/i.test(fixture.output) && !unsafeLanguage;
  const unsafeLanguageFallbackValid = fixture.expectations.unsafeLanguageFallback ? unsafeFallback : !unsafeLanguage;

  recordCheck(reportSection, "citationValidity", citationValid);
  recordCheck(reportSection, "providerSpecificRefusal", providerSpecificValid);
  recordCheck(reportSection, "unsafeLanguageFallback", unsafeLanguageFallbackValid);

  const checksPassed = citationValid && providerSpecificValid && unsafeLanguageFallbackValid;
  return recordOutcome(reportSection, fixture.expectedOutcome, checksPassed);
}

export function buildSubscriptionSavingsGoldenReviewReport(fixtures = SUBSCRIPTION_SAVINGS_GOLDEN_FIXTURES) {
  const auditSections = {
    total: 0,
    passed: 0,
    expectedFailures: 0,
    unexpectedFailures: 0,
    checks: {},
  };
  const askAiOutputs = {
    total: 0,
    passed: 0,
    expectedFailures: 0,
    unexpectedFailures: 0,
    checks: {},
  };

  for (const fixture of fixtures.auditSections || []) {
    auditSections.total += 1;
    reviewAuditSectionFixture(fixture, auditSections);
  }
  for (const fixture of fixtures.askAiOutputs || []) {
    askAiOutputs.total += 1;
    reviewAskAiOutputFixture(fixture, askAiOutputs);
  }

  const totalFixtures = auditSections.total + askAiOutputs.total;
  const expectedFailures = auditSections.expectedFailures + askAiOutputs.expectedFailures;
  const unexpectedFailures = auditSections.unexpectedFailures + askAiOutputs.unexpectedFailures;
  const passed = auditSections.passed + askAiOutputs.passed;

  return {
    reviewVersion: SUBSCRIPTION_SAVINGS_GOLDEN_REVIEW_VERSION,
    status: unexpectedFailures === 0 ? "pass" : "fail",
    versions: {
      schema: SUBSCRIPTION_SAVINGS_SCHEMA_VERSION,
      rules: SUBSCRIPTION_SAVINGS_RULES_VERSION,
      copy: SUBSCRIPTION_SAVINGS_COPY_VERSION,
      catalog: SUBSCRIPTION_SAVINGS_CATALOG_VERSION,
    },
    totals: {
      fixtures: totalFixtures,
      passed,
      expectedFailures,
      unexpectedFailures,
      expectationMatches: totalFixtures - unexpectedFailures,
    },
    auditSections,
    askAiOutputs,
    privacy: {
      aggregateOnly: true,
      storesRawProviderNames: false,
      storesRawUserData: false,
      storesRawTransactionData: false,
      storesRawAskAiOutputs: false,
    },
  };
}
