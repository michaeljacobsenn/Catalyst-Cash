import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const setupWizardSource = readFileSync(new URL("../SetupWizard.tsx", import.meta.url), "utf8");

describe("SetupWizard persistence wiring", () => {
  it("persists demographic tax context into financial-config", () => {
    expect(setupWizardSource).toContain("dependents: parseInt(income.dependents");
    expect(setupWizardSource).toContain('filingStatus: income.filingStatus || existing.filingStatus || "single"');
  });

  it("uses a resumable draft that is cleared after onboarding completes", () => {
    expect(setupWizardSource).toContain('const SETUP_WIZARD_DRAFT_KEY = "setup-wizard-draft"');
    expect(setupWizardSource).toContain("db.get(SETUP_WIZARD_DRAFT_KEY)");
    expect(setupWizardSource).toContain("db.set(SETUP_WIZARD_DRAFT_KEY, draft)");
    expect(setupWizardSource).toContain("db.del(SETUP_WIZARD_DRAFT_KEY)");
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

  it("keeps the method framing screen after welcome and before data entry", () => {
    expect(setupWizardSource).toContain('type WizardPageId = "welcome" | "method" | "import" | "profile" | "pass1" | "pass2" | "pass3" | "done"');
    expect(setupWizardSource).toContain('{ id: "method", title: "How Catalyst Works"');
    expect(setupWizardSource).toContain('pageId === "method" && <LazyPageMethod onNext={next} onBack={back} onSkip={skip} />');
  });
});
