import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const setupWizardSource = readFileSync(new URL("../SetupWizard.tsx", import.meta.url), "utf8");
const setupWizardStateSource = readFileSync(new URL("./state.ts", import.meta.url), "utf8");
const trialOfferSource = readFileSync(new URL("./PageTrialOffer.tsx", import.meta.url), "utf8");
const trialVisibilitySource = readFileSync(new URL("./useOptimisticTrialOfferVisibility.ts", import.meta.url), "utf8");

describe("SetupWizard persistence wiring", () => {
  it("persists demographic tax context into financial-config", () => {
    expect(setupWizardStateSource).toContain("dependents: parseInt(income.dependents");
    expect(setupWizardStateSource).toContain('filingStatus: income.filingStatus || existing.filingStatus || "single"');
    expect(setupWizardSource).toContain("buildWizardSavePayload(");
  });

  it("uses a resumable draft that is cleared after onboarding completes", () => {
    expect(setupWizardSource).toContain('const SETUP_WIZARD_DRAFT_KEY = "setup-wizard-draft"');
    expect(setupWizardSource).toContain("db.get(SETUP_WIZARD_DRAFT_KEY)");
    expect(setupWizardSource).toContain("db.set(SETUP_WIZARD_DRAFT_KEY, draft)");
    expect(setupWizardSource).toContain("db.del(SETUP_WIZARD_DRAFT_KEY)");
  });

  it("persists onboarding profile and rebuilt module ids in the draft", () => {
    expect(setupWizardSource).toContain("profile: overrides.profile ?? profile");
    expect(setupWizardSource).toContain("flowModuleIds: getWizardModules(overrides.profile ?? profile)");
    expect(setupWizardStateSource).toContain("const draftProfile = isDraftProfile(candidate.profile) ? candidate.profile : null");
    expect(setupWizardStateSource).toContain("onboardingProfile: profile ?? existing.onboardingProfile");
  });

  it("seeds personal rules from onboarding intent only when the user has no rules yet", () => {
    expect(setupWizardStateSource).toContain("function buildPersonalRuleSeed");
    expect(setupWizardSource).toContain('await db.get("personal-rules")');
    expect(setupWizardSource).toContain("if (!existingPersonalRules && personalRuleSeed)");
    expect(setupWizardSource).toContain("setPersonalRules(personalRuleSeed)");
  });

  it("completes onboarding before entering the sample so exit returns to the dashboard", () => {
    const previewStart = setupWizardSource.indexOf("const previewSample = async");
    const previewEnd = setupWizardSource.indexOf("const skipToDashboard", previewStart);
    const previewBlock = setupWizardSource.slice(previewStart, previewEnd);

    expect(previewBlock.indexOf('db.set("onboarding-complete", true)')).toBeGreaterThanOrEqual(0);
    expect(previewBlock.indexOf("setOnboardingComplete(true)")).toBeGreaterThan(
      previewBlock.indexOf('db.set("onboarding-complete", true)')
    );
    expect(previewBlock.indexOf('navTo?.("dashboard")')).toBeLessThan(previewBlock.indexOf("await onPreviewSample()"));
  });

  it("keeps the trial page optimistic while preserving definitive server denials", () => {
    expect(setupWizardSource).toContain("useOptimisticTrialOfferVisibility(shouldShowGating())");
    expect(trialVisibilitySource).toContain("getOptimisticTrialOfferEligibility");
    expect(trialVisibilitySource).toContain("isDefinitiveTrialIneligibility");
    expect(trialVisibilitySource).toContain("A network, timeout, 404, or 5xx failure must not hide the offer");
    expect(trialOfferSource).toContain('deferTrialOffer("onboarding")');
    expect(setupWizardSource).toContain("trialDeferred={trialDeferred}");
  });

  it("derives setup pages from the adaptive flow and leaves Method out of the default wizard", () => {
    expect(setupWizardSource).toContain("buildWizardFlow(profile, entryMode, { trialEligible })");
    expect(setupWizardSource).toContain('pageId === "intent" && <LazyPageIntent');
    expect(setupWizardSource).not.toContain('pageId === "method" && <LazyPageMethod');
  });
});
