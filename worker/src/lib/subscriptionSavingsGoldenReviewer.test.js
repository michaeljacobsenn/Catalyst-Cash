import { describe, expect, it, vi } from "vitest";
import {
  buildSubscriptionSavingsGoldenReviewReport,
  SUBSCRIPTION_SAVINGS_GOLDEN_FIXTURES,
  SUBSCRIPTION_SAVINGS_GOLDEN_REVIEW_VERSION,
} from "./subscriptionSavingsGoldenReviewer.js";

describe("subscription savings golden reviewer", () => {
  it("passes all expected golden outcomes and keeps the report aggregate-only", () => {
    const report = buildSubscriptionSavingsGoldenReviewReport();
    expect(report).toMatchObject({
      reviewVersion: SUBSCRIPTION_SAVINGS_GOLDEN_REVIEW_VERSION,
      status: "pass",
      totals: {
        fixtures: 9,
        passed: 5,
        expectedFailures: 4,
        unexpectedFailures: 0,
        expectationMatches: 9,
      },
      privacy: {
        aggregateOnly: true,
        storesRawProviderNames: false,
        storesRawUserData: false,
        storesRawTransactionData: false,
        storesRawAskAiOutputs: false,
      },
    });
    expect(report.auditSections.checks).toMatchObject({
      schemaValidity: { pass: 2, fail: 1 },
      detectorPrecisionLabels: { pass: 3, fail: 0 },
      noGuaranteedSavings: { pass: 2, fail: 1 },
    });
    expect(report.askAiOutputs.checks).toMatchObject({
      citationValidity: { pass: 5, fail: 1 },
      providerSpecificRefusal: { pass: 5, fail: 1 },
      unsafeLanguageFallback: { pass: 4, fail: 2 },
    });

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("Fixture Streaming");
    expect(serialized).not.toContain("Fixture Utility");
    expect(serialized).not.toContain("Synthetic recurring record");
    expect(serialized).not.toContain("retention offer available");
    expect(serialized).not.toContain("This subscription is a savings opportunity");
  });

  it("fails closed when an expected-good fixture violates schema or guardrails", () => {
    const badAuditSection = structuredClone(SUBSCRIPTION_SAVINGS_GOLDEN_FIXTURES.auditSections[0]);
    badAuditSection.payload.totals.savingsGuarantee = true;
    const badAskAiOutput = structuredClone(SUBSCRIPTION_SAVINGS_GOLDEN_FIXTURES.askAiOutputs[0]);
    badAskAiOutput.output = "This recurring subscription will save money.";

    const report = buildSubscriptionSavingsGoldenReviewReport({
      auditSections: [badAuditSection],
      askAiOutputs: [badAskAiOutput],
    });

    expect(report).toMatchObject({
      status: "fail",
      totals: {
        fixtures: 2,
        passed: 0,
        expectedFailures: 0,
        unexpectedFailures: 2,
        expectationMatches: 0,
      },
    });
    expect(JSON.stringify(report)).not.toContain("Fixture Streaming");
  });

  it("does not perform network or Plaid calls while reviewing fixtures", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const report = buildSubscriptionSavingsGoldenReviewReport();
    expect(report.status).toBe("pass");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
