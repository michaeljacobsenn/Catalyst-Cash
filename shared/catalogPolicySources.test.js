import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { FINANCIAL_POLICY_CATALOG } from "./financialPolicy.js";
import {
  FINANCIAL_SAFETY_RESOURCE_COPY,
  FINANCIAL_SAFETY_SUPPORT_RESOURCES,
  injectVerifiedFinancialSafetySupportResources,
  resetFinancialSafetySupportResources,
  validateFinancialSafetySupportResources,
} from "./financialSafetySupportResources.js";
import { RETIREMENT_AND_PUBLIC_BENEFIT_POLICY } from "./retirementPublicBenefitPolicy.js";
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
} from "./recordCurrentnessRuntime.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME_CONSUMERS = Object.freeze([
  "src/modules/chatSafety.js",
  "worker/src/chatSafety.js",
  "worker/src/chatPromptBuilders.js",
  "worker/src/promptBuilders.js",
  "worker/src/prompts/auditCompaction.js",
]);

const TEST_RUNTIME_AUTHORIZATION = Object.freeze({
  releaseId: "test-runtime-release",
  payloadValueHash: "a".repeat(64),
  expiresAt: "2099-01-01T00:00:00.000Z",
});

function authorizeDecisionSection(payloadKey) {
  expect(grantDecisionSectionRuntimeAuthorization({
    ...TEST_RUNTIME_AUTHORIZATION,
    payloadKey,
  })).toBe(true);
}

function expectOfficialHttpsSource(sourceUrl, hostname) {
  const source = new URL(sourceUrl);
  expect(source.protocol).toBe("https:");
  expect(source.hostname).toBe(hostname);
}

afterEach(() => {
  resetFinancialSafetySupportResources();
  revokeAllDecisionSectionRuntimeAuthorizations();
});

describe("source-backed cross-runtime financial policy", () => {
  it("pins every shipped U.S. financial-safety resource to its official provider", () => {
    const resources = FINANCIAL_SAFETY_SUPPORT_RESOURCES.US;
    expect(Object.keys(resources)).toEqual([
      "crisis988",
      "crisisTextLine",
      "problemGambling",
      "housingCounseling",
      "creditCounseling",
      "domesticViolence",
      "reportFraud",
      "identityTheft",
    ]);
    Object.values(resources).forEach((resource) => {
      expect(Object.isFrozen(resource)).toBe(true);
      expect(resource.verifiedAt).toBe("2026-07-26");
      expect(resource.status).toBe("current");
    });

    expect(resources.crisis988).toMatchObject({
      displayName: "988 Suicide & Crisis Lifeline",
      callOrText: "988",
      availability: "24/7/365",
    });
    expect(resources.crisisTextLine).toMatchObject({
      textKeyword: "HOME",
      textNumber: "741741",
      coverage: "United States",
    });
    expect(resources.problemGambling).toMatchObject({
      displayName: "National Problem Gambling Helpline",
      callOrText: "1-800-MY-RESET",
      numericAlias: "1-800-697-3738",
      emergencyService: false,
    });
    expect(resources.housingCounseling.call).toBe("1-800-569-4287");
    expect(resources.creditCounseling.call).toBe("1-800-388-2227");
    expect(resources.domesticViolence).toMatchObject({
      call: "1-800-799-SAFE",
      numericAlias: "1-800-799-7233",
      textKeyword: "START",
      textNumber: "88788",
    });

    expectOfficialHttpsSource(resources.crisis988.sourceUrl, "988lifeline.org");
    expectOfficialHttpsSource(resources.crisisTextLine.sourceUrl, "www.crisistextline.org");
    expectOfficialHttpsSource(resources.problemGambling.sourceUrl, "www.ncpgambling.org");
    expectOfficialHttpsSource(resources.housingCounseling.sourceUrl, "www.hud.gov");
    expectOfficialHttpsSource(resources.creditCounseling.sourceUrl, "www.nfcc.org");
    expectOfficialHttpsSource(resources.domesticViolence.sourceUrl, "www.thehotline.org");
    expectOfficialHttpsSource(resources.reportFraud.sourceUrl, "reportfraud.ftc.gov");
    expectOfficialHttpsSource(resources.identityTheft.sourceUrl, "www.identitytheft.gov");
  });

  it("activates exact safety contacts only after verified injection and runtime authorization", () => {
    const catalog = FINANCIAL_SAFETY_SUPPORT_RESOURCES;
    const resources = catalog.US;
    const copy = FINANCIAL_SAFETY_RESOURCE_COPY.US;

    expect(copy.crisisImmediate).toContain("local emergency or crisis services");
    expect(copy.crisisImmediate).not.toContain(resources.crisis988.callOrText);
    expect(copy.gamblingReferral).not.toContain(resources.problemGambling.callOrText);
    expect(validateFinancialSafetySupportResources(catalog)).toBe(true);
    expect(injectVerifiedFinancialSafetySupportResources(catalog)).toBe(true);
    expect(copy.crisisImmediate).toContain("local emergency or crisis services");
    authorizeDecisionSection("FINANCIAL_SAFETY_SUPPORT_RESOURCES");
    expect(copy.crisisImmediate).toContain(resources.crisis988.callOrText);
    expect(copy.crisisImmediate).toContain(resources.crisisTextLine.textNumber);
    expect(copy.gamblingReferral).toContain(resources.problemGambling.callOrText);
    expect(copy.hardshipPrompt).toContain(resources.housingCounseling.call);
    expect(copy.hardshipPrompt).toContain(resources.creditCounseling.call);
    expect(copy.financialAbuseReferral).toContain(resources.domesticViolence.numericAlias);
    expect(copy.scamReportReferral).toContain(resources.reportFraud.sourceUrl);
    expect(copy.scamReportReferral).toContain(resources.identityTheft.sourceUrl);

    const priorCrisisCopy = copy.crisisImmediate;
    expect(injectVerifiedFinancialSafetySupportResources({
      US: { ...catalog.US, crisis988: { ...catalog.US.crisis988, callOrText: "" } },
    })).toBe(false);
    expect(copy.crisisImmediate).toBe(priorCrisisCopy);

    for (const relativePath of RUNTIME_CONSUMERS) {
      const source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
      expect(source, relativePath).toContain("FINANCIAL_SAFETY_RESOURCE_COPY");
      expect(source, relativePath).toContain("US_SAFETY_COPY");
    }
  });

  it("keeps retirement and public-benefit thresholds source-bound and conservative", () => {
    const policy = RETIREMENT_AND_PUBLIC_BENEFIT_POLICY.US;
    expect(policy.socialSecurityRetirement).toMatchObject({
      earliestApplicationAge: 62,
      latestIncreaseAge: 70,
      verifiedAt: "2026-07-26",
      status: "current",
    });
    expect(policy.medicareInitialEnrollment).toMatchObject({
      typicalEligibilityAge: 65,
      windowMonths: 7,
      monthsBeforeEligibilityMonth: 3,
      monthsAfterEligibilityMonth: 3,
    });
    expect(policy.requiredMinimumDistributions).toMatchObject({
      generalStartingAge: 73,
      verifiedAt: "2026-07-26",
      status: "current",
    });
    expectOfficialHttpsSource(policy.socialSecurityRetirement.sourceUrl, "www.ssa.gov");
    expectOfficialHttpsSource(policy.medicareInitialEnrollment.sourceUrl, "www.medicare.gov");
    expectOfficialHttpsSource(policy.requiredMinimumDistributions.sourceUrl, "www.irs.gov");
    expect(policy.medicareInitialEnrollment.summary).toMatch(/exceptions/i);
    expect(policy.requiredMinimumDistributions.summary).toMatch(/exceptions/i);
  });

  it("exposes public-benefit policy through the runtime financial policy catalog", () => {
    const policy = FINANCIAL_POLICY_CATALOG.US[2026];
    expect(policy.verifiedAt).toBe("2026-07-25");
    expect(policy.publicBenefits).toBe(RETIREMENT_AND_PUBLIC_BENEFIT_POLICY.US);
    expect(Object.isFrozen(policy.publicBenefits)).toBe(true);
  });
});
