import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const setupWizardSource = readFileSync(new URL("../SetupWizard.tsx", import.meta.url), "utf8");
const setupWizardStateSource = readFileSync(new URL("./state.ts", import.meta.url), "utf8");
const setupWizardSaveRuntimeSource = readFileSync(new URL("./saveRuntime.ts", import.meta.url), "utf8");
const defaultRegistrySource = readFileSync(new URL("./defaultRegistry.ts", import.meta.url), "utf8");
const setupDefaultsSource = readFileSync(new URL("./setupDefaults.ts", import.meta.url), "utf8");
const navigationSource = readFileSync(new URL("../../contexts/NavigationContext.tsx", import.meta.url), "utf8");
const trialOfferSource = readFileSync(new URL("./PageTrialOffer.tsx", import.meta.url), "utf8");
const trialVisibilitySource = readFileSync(new URL("./useOptimisticTrialOfferVisibility.ts", import.meta.url), "utf8");
const lazyPagesSource = readFileSync(new URL("./lazyPages.ts", import.meta.url), "utf8");

describe("SetupWizard persistence wiring", () => {
  it("persists demographic tax context into financial-config", () => {
    expect(setupWizardSaveRuntimeSource).toContain("income.dependents || existing.dependents != null");
    expect(setupWizardSaveRuntimeSource).toContain("income.filingStatus || existing.filingStatus");
    expect(setupWizardSaveRuntimeSource).not.toContain('filingStatus: income.filingStatus || existing.filingStatus || "single"');
    expect(setupWizardSource).toContain("buildWizardSavePayload(");
    expect(setupWizardSource).toContain('import("./setupWizard/saveRuntime.js")');
  });

  it("persists and restores explicit provenance for every setup default", () => {
    expect(defaultRegistrySource).toContain("SETUP_DEFAULT_REGISTRY");
    expect(defaultRegistrySource).toContain("safetyClass");
    expect(defaultRegistrySource).toContain("explanation");
    expect(defaultRegistrySource).toContain("persistence");
    expect(setupDefaultsSource).toContain('"restored" | "device" | "contextual" | "recommended" | "user"');
    expect(setupWizardSource).toContain('const SETUP_VALUE_ORIGINS_KEY = "setup-value-origins"');
    expect(setupWizardSource).toContain("db.get(SETUP_VALUE_ORIGINS_KEY)");
    expect(setupWizardSource).toContain("db.set(SETUP_VALUE_ORIGINS_KEY, valueOriginsRef.current)");
    expect(setupWizardSource).toContain("valueOrigins: overrides.valueOrigins ?? valueOriginsRef.current");
    expect(setupWizardSource).toContain('[key]: "user"');
    expect(setupWizardSource).toContain("valueOrigins={valueOrigins}");
  });

  it("uses a resumable draft that is cleared after onboarding completes", () => {
    expect(setupWizardSource).toContain('const SETUP_WIZARD_DRAFT_KEY = "setup-wizard-draft"');
    expect(setupWizardSource).toContain("db.get(SETUP_WIZARD_DRAFT_KEY)");
    expect(setupWizardSource).toContain("db.set(SETUP_WIZARD_DRAFT_KEY, draft)");
    expect(setupWizardSource).toContain("db.del(SETUP_WIZARD_DRAFT_KEY)");
    expect(setupWizardSource).toContain("pageId: overrides.pageId ?? draftFlow[draftStep]?.id");
    expect(setupWizardSource).toContain("exposureId: onboardingExposureIdRef.current");
    expect(setupWizardSource).toContain("trialDeferred");
    expect(setupWizardSource).toContain("Setup changes could not be saved locally");
  });

  it("persists an intentionally empty card portfolio before finishing or relinking", () => {
    const saveStart = setupWizardSource.indexOf("const saveAndFinish = async");
    const finishStart = setupWizardSource.indexOf("const handleFinish = async", saveStart);
    const saveBlock = setupWizardSource.slice(saveStart, finishStart);
    expect(saveBlock).toContain("setContextCards(cards)");
    expect(saveBlock).toContain('await db.set("card-portfolio", cards)');
    expect(saveBlock).not.toContain("if (cards.length > 0)");

    const linkStart = setupWizardSource.indexOf("const handleCardsPlaidLink = async");
    const linkEnd = setupWizardSource.indexOf("return (", linkStart);
    const linkBlock = setupWizardSource.slice(linkStart, linkEnd);
    expect(linkBlock).toContain('await db.set("card-portfolio", cards)');
    expect(linkBlock).toContain("setCards(nextCards)");
    expect(linkBlock).not.toContain("if (nextCards.length > 0)");
  });

  it("does not mark the full flow complete before the final screen", () => {
    const saveStart = setupWizardSource.indexOf("const saveAndFinish = async");
    const finishStart = setupWizardSource.indexOf("const handleFinish = async", saveStart);
    const saveBlock = setupWizardSource.slice(saveStart, finishStart);
    const completionWrite = saveBlock.indexOf('db.set("onboarding-complete", true)');
    const dashboardGuard = saveBlock.indexOf("if (goToDashboard)");

    expect(dashboardGuard).toBeGreaterThanOrEqual(0);
    expect(completionWrite).toBeGreaterThan(dashboardGuard);
    expect(saveBlock.indexOf("next();")).toBeGreaterThan(completionWrite);

    const finishEnd = setupWizardSource.indexOf("const handlePlanPreviewNext", finishStart);
    const finishBlock = setupWizardSource.slice(finishStart, finishEnd);
    expect(finishBlock).toContain('await db.set("onboarding-complete", true)');
    expect(finishBlock).toContain("await clearSetupDraft()");
  });

  it("persists the chosen preview action before advancing", () => {
    const previewHandlerStart = setupWizardSource.indexOf("const handlePlanPreviewNext = async");
    const previewHandlerEnd = setupWizardSource.indexOf("const pageId", previewHandlerStart);
    const previewHandler = setupWizardSource.slice(previewHandlerStart, previewHandlerEnd);

    expect(previewHandler).toContain("selectedActionId: selectedPlanActionId");
    expect(previewHandler.indexOf("await db.set(")).toBeLessThan(previewHandler.indexOf("next();"));
    const importRenderStart = setupWizardSource.indexOf('pageId === "import"');
    const previewRenderStart = setupWizardSource.indexOf('pageId === "planPreview"', importRenderStart);
    const importRender = setupWizardSource.slice(importRenderStart, previewRenderStart);
    const previewRenderEnd = setupWizardSource.indexOf('pageId === "pass2"', previewRenderStart);
    const previewRender = setupWizardSource.slice(previewRenderStart, previewRenderEnd);
    expect(importRender).toContain("onNext={next}");
    expect(importRender).not.toContain("handlePlanPreviewNext");
    expect(previewRender).toContain("onNext={() => void handlePlanPreviewNext()}");
  });

  it("records a plan commitment only after its baseline write succeeds", () => {
    const helperStart = setupWizardSource.indexOf("const trackPlanCommitted =");
    const saveStart = setupWizardSource.indexOf("const saveAndFinish = async", helperStart);
    const helper = setupWizardSource.slice(helperStart, saveStart);
    expect(helper).toContain('trackInteraction("setup_plan_committed"');
    expect(helper).toContain("exposureId: onboardingExposureIdRef.current");
    expect(helper).toContain("selectedAction: selectedPlanActionId");
    expect(helper).toContain("personalValueReady: previewQuality.personalValueReady");

    const finishStart = setupWizardSource.indexOf("const handleFinish = async", saveStart);
    const saveBlock = setupWizardSource.slice(saveStart, finishStart);
    expect(saveBlock.indexOf("await db.set(PLAN_BASELINE_KEY")).toBeLessThan(
      saveBlock.indexOf("if (commitPlan) trackPlanCommitted()")
    );

    const previewStart = setupWizardSource.indexOf("const handlePlanPreviewNext = async");
    const previewEnd = setupWizardSource.indexOf("const pageId", previewStart);
    const previewBlock = setupWizardSource.slice(previewStart, previewEnd);
    expect(previewBlock).toContain("saveAndFinish({ commitPlan: true })");
    expect(previewBlock.indexOf("await db.set(")).toBeLessThan(previewBlock.indexOf("trackPlanCommitted();"));
    expect(setupWizardSource).toContain("commitPlan: !quickPreviewAvailable");
  });

  it("serializes draft writes and shows status for the latest revision", () => {
    expect(setupWizardSource).toContain("const draftSaveSequenceRef = useRef(0)");
    expect(setupWizardSource).toContain("const draftWriteQueueRef = useRef<Promise<void>>(Promise.resolve())");
    expect(setupWizardSource).toContain("const sequence = ++draftSaveSequenceRef.current");
    expect(setupWizardSource).toContain("const operation = draftWriteQueueRef.current");
    expect(setupWizardSource).toContain("draftWriteQueueRef.current = operation.catch(() => undefined)");
    expect(setupWizardSource).toContain('setDraftSaveState("saving")');
    expect(setupWizardSource).toContain('setDraftSaveState("saved")');
    expect(setupWizardSource).toContain('setDraftSaveState("error")');
    expect(setupWizardSource).toContain("sequence === draftSaveSequenceRef.current");
  });

  it("persists onboarding profile and rebuilt module ids in the draft", () => {
    expect(setupWizardSource).toContain("const draftProfile = overrides.profile ?? profile");
    expect(setupWizardSource).toContain("profile: draftProfile");
    expect(setupWizardSource).toContain("flowModuleIds: getWizardModules(draftProfile)");
    expect(setupWizardStateSource).toContain("const draftProfile = isDraftProfile(candidate.profile) ? candidate.profile : null");
    expect(setupWizardSaveRuntimeSource).toContain("onboardingProfile: profile ?? existing.onboardingProfile");
    expect(setupWizardSource).toContain("selectedPlanActionId: overrides.selectedPlanActionId ?? selectedPlanActionId");
    expect(setupWizardStateSource).toContain("selectedPlanActionId: UserIntentId | null");
  });

  it("persists a deferred trial decision before leaving the offer", () => {
    expect(setupWizardSource).toContain("trialDeferred: overrides.trialDeferred ?? trialDeferred");
    expect(setupWizardSource).toContain("goToStep(step + 1, { trialDeferred: true })");
  });

  it("returns from full-flow essentials to intent without detouring through import", () => {
    const backStart = setupWizardSource.indexOf("const handlePass1Back =");
    const backEnd = setupWizardSource.indexOf("const handleIntentNext =", backStart);
    const backBlock = setupWizardSource.slice(backStart, backEnd);
    expect(backBlock).toContain('findWizardPageIndex(flow, "intent")');
    expect(backBlock).toContain("goToStep(intentStep >= 0 ? intentStep : step - 1)");
  });

  it("leaves focus-ring authority with the shared wizard primitives", () => {
    expect(setupWizardSource).not.toContain(".wiz-input:focus {");
    expect(setupWizardSource).not.toContain(".wiz-btn:focus-visible,");
  });

  it("seeds personal rules from onboarding intent only when the user has no rules yet", () => {
    expect(setupWizardStateSource).toContain("function buildPersonalRuleSeed");
    expect(setupWizardSource).toContain('await db.get("personal-rules")');
    expect(setupWizardSource).toContain("if (!existingPersonalRules && personalRuleSeed)");
    expect(setupWizardSource).toContain("setPersonalRules(personalRuleSeed)");
  });

  it("marks sample access as temporary and restores onboarding after a restart", () => {
    const previewStart = setupWizardSource.indexOf("const previewSample = async");
    const previewEnd = setupWizardSource.indexOf("const skipToDashboard", previewStart);
    const previewBlock = setupWizardSource.slice(previewStart, previewEnd);

    expect(previewBlock.indexOf("db.set(SETUP_SAMPLE_PREVIEW_KEY, true)")).toBeGreaterThanOrEqual(0);
    expect(previewBlock.indexOf("setOnboardingComplete(true)")).toBeGreaterThan(
      previewBlock.indexOf('db.set("onboarding-complete", true)')
    );
    expect(previewBlock.indexOf('navTo?.("dashboard")')).toBeLessThan(previewBlock.indexOf("await onPreviewSample()"));
    expect(previewBlock).not.toContain('trackFunnel("setup_completed")');
    expect(previewBlock).not.toContain("clearSetupDraft()");
    expect(previewBlock).not.toContain("scheduleWinbackNotifications()");
    expect(navigationSource).toContain("if (samplePreviewActive)");
    expect(navigationSource).toContain("db.del(SETUP_SAMPLE_PREVIEW_KEY)");
    expect(navigationSource).toContain("setOnboardingComplete(false)");
  });

  it("keeps the trial page optimistic while preserving definitive server denials", () => {
    expect(setupWizardSource).toContain("useOptimisticTrialOfferVisibility(shouldShowGating())");
    expect(trialVisibilitySource).toContain("getOptimisticTrialOfferEligibility");
    expect(trialVisibilitySource).toContain("isDefinitiveTrialIneligibility");
    expect(trialVisibilitySource).toContain("A network, timeout, 404, or 5xx failure must not hide the offer");
    expect(trialOfferSource).toContain('deferTrialOffer("onboarding", exposureId)');
    expect(setupWizardSource).toContain("onboardingExposureIdRef.current");
    expect(setupWizardSource).toContain("exposureId={onboardingExposureIdRef.current}");
    expect(setupWizardSource).toContain("trialDeferred={trialDeferred}");
    expect(setupWizardSource).toContain("const trialOfferEligible = trialEligible && previewQuality.personalValueReady");
    expect(setupWizardSource).toContain("{ trialEligible: trialOfferEligible }");
  });

  it("derives setup pages from the adaptive flow and leaves Method out of the default wizard", () => {
    expect(setupWizardSource).toContain("buildWizardFlow(profile, entryMode, { trialEligible: trialOfferEligible })");
    expect(setupWizardSource).toContain('pageId === "intent" && <LazyPageIntent');
    expect(setupWizardSource).not.toContain('pageId === "method" && <LazyPageMethod');
  });

  it("renders Welcome immediately while keeping later setup pages lazy", () => {
    expect(setupWizardSource).toContain('import { PageWelcome } from "./setupWizard/PageWelcome.js"');
    expect(setupWizardSource).toContain("<PageWelcome");
    expect(setupWizardSource).not.toContain("<LazyPageWelcome");
    expect(lazyPagesSource).not.toContain("LazyPageWelcome");
    expect(lazyPagesSource).toContain("export const LazyPageIntent = lazy");
    expect(lazyPagesSource).toContain("export const LazyPagePass1 = lazy");
    expect(lazyPagesSource).toContain("export const LazyPageTrialOffer = lazy");
  });

});
