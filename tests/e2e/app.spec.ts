import { expect, test, type Page } from "@playwright/test";
import {
  CORE_JOURNEY_SEED,
  SETUP_WIZARD_BACKUP,
  buildStoredAudit,
  completeOnboarding,
  completeOnboardingFast,
  enterFullSetup,
  getSettingsRowInput,
  getWizardFieldInput,
  installMockNativeSecureStorage,
  mockAuditApi,
  mockDelayedChatApi,
  mockAuditApiFailure,
  mockBaseApi,
  mockHouseholdSyncApi,
  mockPlaidFlow,
  mockRecoveryVaultApi,
  openAuditComposer,
  openImportFromWelcome,
  openSettingsMenu,
  readAppStorage,
  seedHouseholdRemoteRecord,
  seedStorage,
  writeAppStorage,
} from "./helpers/appHarness";

function getRunAuditButton(page: Page) {
  return page.getByRole("button", { name: /Run (Catalyst|Weekly) Audit/ });
}

function getResultsHeading(page: Page) {
  return page.getByRole("heading", { name: /^(Full Results|Weekly Briefing)$/ });
}

function getStoredAuditEntry(page: Page, score: number) {
  return page.getByText(new RegExp(`${score}\\s*pts`)).first();
}

const NORMALIZED_AUDIT_NEXT_ACTION = "Send $4,600.00 from Checking to Vault.";
const FULL_SETUP_BUTTON_NAME = /Full Setup/i;

async function reachOnboardingTrialOffer(page: Page) {
  await page.goto("/");
  await enterFullSetup(page);
  await page.getByRole("button", { name: "Next" }).click();

  await expect(page.getByRole("heading", { name: "Debt Snapshot", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add Debt" }).click();
  await getWizardFieldInput(page, "Balance").fill("4200");
  await page.getByRole("button", { name: "Skip" }).click();

  for (const heading of ["Recurring Costs", "Cards", "Cash Safety"]) {
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
  }

  await expect(page.getByRole("heading", { name: "Your Starting Point" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect.poll(() => readAppStorage(page, "plan-baseline"), { timeout: 5000 }).not.toBeNull();
  await expect(page.getByRole("heading", { name: "Connections & Security" })).toHaveCount(0);
}

async function agreeToAiConsentIfVisible(page: Page) {
  const agreeButton = page.getByRole("button", { name: "I Agree" });
  await agreeButton.waitFor({ state: "visible", timeout: 2000 }).catch(() => undefined);
  if (!(await agreeButton.isVisible().catch(() => false))) {
    return false;
  }

  await agreeButton.click({ timeout: 2000 }).catch(async () => {
    await agreeButton.evaluate((button) => {
      if (button instanceof HTMLElement) {
        button.click();
      }
    });
  });
  await expect(agreeButton).toHaveCount(0);
  return true;
}

async function submitAskAiQuestion(page: Page, question: string) {
  const input = page.getByPlaceholder("Ask about your finances...");
  await input.fill(question);
  await input.press("Enter");
  if (await agreeToAiConsentIfVisible(page)) {
    await input.press("Enter");
  }
}

async function expectNextActionCopy(page: Page, copy: string) {
  await expect
    .poll(
      async () =>
        page.getByText(copy).evaluateAll((elements) =>
          elements.some((element) => element.getClientRects().length > 0),
        ),
      { timeout: 5000 },
    )
    .toBe(true);
}

async function expectPrimaryAuditCtaAboveBottomNav(page: Page) {
  const primaryCta = page.getByRole("button", { name: "Start First Audit", exact: true });
  const bottomNav = page.getByRole("navigation", { name: "Main navigation" });

  await expect(primaryCta).toBeVisible();
  await expect(bottomNav).toBeVisible();

  const [ctaBox, navBox] = await Promise.all([
    primaryCta.boundingBox(),
    bottomNav.boundingBox(),
  ]);

  if (!ctaBox || !navBox) {
    throw new Error("Unable to measure first-run CTA and bottom navigation layout");
  }

  expect(ctaBox.y + ctaBox.height).toBeLessThanOrEqual(navBox.y - 8);
}

test.describe("Catalyst Cash end-to-end", () => {
  test.beforeEach(async ({ page }) => {
    await mockBaseApi(page);
  });

  for (const trialStatus of [
    { name: "eligible", status: 200, body: { ok: true, eligible: true } },
    { name: "endpoint down", status: 503, body: { error: "unavailable" } },
  ]) {
    test(`shows the onboarding trial offer when status is ${trialStatus.name}`, async ({ page }) => {
      await mockBaseApi(page, "live");
      await installMockNativeSecureStorage(page);
      await page.route("**/api/trial/start", async (route) => {
        await route.fulfill({
          status: trialStatus.status,
          contentType: "application/json",
          body: JSON.stringify(trialStatus.body),
        });
      });
      await seedStorage(page, {});

      await reachOnboardingTrialOffer(page);

      await expect(page.getByRole("heading", { name: /your first week is on us/i })).toBeVisible();
      await expect(page.getByRole("button", { name: "Continue Free", exact: true })).toBeVisible();
    });
  }

  test("keeps onboarding progress fixed while optional scope changes", async ({ page }) => {
    await seedStorage(page, {});
    await page.goto("/");

    await page.getByRole("checkbox", { name: "Accept Terms of Service and Privacy Policy" }).click();
    await page.getByRole("button", { name: FULL_SETUP_BUTTON_NAME }).click();

    await expect(page.getByText("Stage 2 of 5", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Include All Setup Sections/ })).toBeVisible();

    await page.getByRole("checkbox", { name: /^Get Out of Debt/ }).click();
    await expect(page.getByText("Stage 2 of 5", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: /^Include All Setup Sections/ }).click();
    await expect(page.getByText("Stage 2 of 5", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Shape My Setup" }).click();
    await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Import Data" })).toHaveCount(0);
    await expect(page.getByText("Stage 3 of 5", { exact: true })).toBeVisible();
  });

  test("completes onboarding and lands on the dashboard", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your Plan" })).toBeVisible();
    await expect(page.getByText("Focused on Get Out of Debt")).toBeVisible();
    await expect(page.getByRole("button", { name: "Start First Audit", exact: true })).toBeVisible();
    await expect(page.getByText("Setup Complete", { exact: true })).toBeVisible();
    await expect(page.getByText("Improve Audit Accuracy", { exact: true })).toBeVisible();
    await expect(page.getByText(/^\d+\/\d+\s+setup complete$/i)).toHaveCount(0);
    await expect(page.getByText("Setup Progress", { exact: true })).toHaveCount(0);
  });

  test("uses the completion primary action to open the first audit", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page, "audit");
    await expect(page.getByRole("tab", { name: "Audit", selected: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Home", selected: true })).toHaveCount(0);
  });

  for (const viewport of [
    { name: "compact mobile viewport", width: 599, height: 661 },
    { name: "iPhone viewport", width: 390, height: 844 },
  ]) {
    test(`keeps first audit CTA above bottom nav on ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await seedStorage(page, {});
      await completeOnboarding(page);

      await expectPrimaryAuditCtaAboveBottomNav(page);
    });
  }

  test("restores the main shell after onboarding on reload", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);

    await page.reload();

    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: FULL_SETUP_BUTTON_NAME })).toHaveCount(0);
  });

  test("supports the fast-start onboarding path and lands on the dashboard", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboardingFast(page);
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
  });

  test("continues setup with imported backup values prefilled", async ({ page }) => {
    await seedStorage(page, {});
    await page.goto("/");

    await openImportFromWelcome(page);

    await page.locator('input[type="file"]').first().setInputFiles({
      name: "setup-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(SETUP_WIZARD_BACKUP)),
    });

    await expect(page.getByText("Import complete")).toBeVisible();
    await page.getByRole("button", { name: "Continue Setup" }).click();

    await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Customize Income Details/i })).toHaveAttribute("aria-expanded", "true");
    await expect(getWizardFieldInput(page, /Standard Paycheck/i)).toHaveValue("3200");
    await expect(getWizardFieldInput(page, /Bonus Paycheck Total/i)).toHaveValue("2800");
    await expect(getWizardFieldInput(page, /Weekly Spend Allowance/i)).toHaveValue("425");
  });

  test("restores setup values from Recovery Vault credentials", async ({ page }) => {
    await seedStorage(page, {});
    await mockRecoveryVaultApi(page);
    await page.goto("/");

    await openImportFromWelcome(page);
    await page.getByRole("button", { name: /Restore with a Recovery Kit/i }).click();
    await page.getByLabel("Recovery Vault ID").fill("CC-ABCDE-FGHIJ");
    await page.getByRole("textbox", { name: "Recovery Key" }).fill("ABCD-EFGH-IJKL-MNOP");
    await page.getByRole("button", { name: "Restore from Vault" }).click();

    await expect(page.getByText("Import complete")).toBeVisible();
    await page.getByRole("button", { name: "Continue Setup" }).click();
    await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();
  });

  test("free-tier user can open Portfolio and stay there", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Build Your Vault" })).toBeVisible();

    await page.waitForTimeout(1000);

    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Home", selected: true })).toHaveCount(0);
  });

  test("keeps point valuation input focused while typing decimals", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      "card-portfolio": [
        {
          id: "csr",
          institution: "Chase",
          name: "Chase Sapphire Reserve",
          type: "credit",
          balance: 0,
          limit: 10000,
        },
      ],
    });
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await page.getByRole("button", { name: "Best Card" }).click();
    await page.getByRole("button", { name: "Point values" }).click();

    const chaseInput = page.getByLabel("Point value for CHASE UR");
    await expect(chaseInput).toBeVisible();
    await chaseInput.click();
    await chaseInput.fill("");
    await chaseInput.type("1.7");

    await expect(chaseInput).toHaveValue("1.7");
    await expect(chaseInput).toBeFocused();

    await page.keyboard.press("Enter");
    await expect.poll(() => readAppStorage(page, "financial-config"), { timeout: 5000 }).toMatchObject({
      customValuations: { CHASE_UR: 1.7 },
    });
  });

  test("runs an audit and renders results", async ({ page }) => {
    await seedStorage(page, {});
    await mockAuditApi(page);
    await completeOnboarding(page);

    await openAuditComposer(page);
    await getRunAuditButton(page).click();
    await agreeToAiConsentIfVisible(page);

    await expect(getResultsHeading(page)).toBeVisible();
    await expectNextActionCopy(page, NORMALIZED_AUDIT_NEXT_ACTION);
  });

  test("keeps the current audit result when navigating away and returning to Results", async ({ page }) => {
    await seedStorage(page, {});
    await mockAuditApi(page);
    await completeOnboarding(page);

    await openAuditComposer(page);
    await getRunAuditButton(page).click();
    await agreeToAiConsentIfVisible(page);

    await expect(getResultsHeading(page)).toBeVisible();
    await page.getByRole("button", { name: "Back" }).first().click();
    await expect(page.getByRole("tab", { name: "Audit", selected: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Briefing Archive" })).toBeVisible();
    await expect(getStoredAuditEntry(page, 96)).toBeVisible();
    await page.getByRole("tab", { name: "Home" }).click();
    await expect(page.getByText("Money Snapshot").first()).toBeVisible();

    await page.getByRole("tab", { name: "Audit" }).click();
    await expect(page.getByRole("heading", { name: "Briefing Archive" })).toBeVisible();
    const latestAuditEntry = getStoredAuditEntry(page, 96);
    await expect(latestAuditEntry).toBeVisible();
    await latestAuditEntry.click({ force: true });

    await expect(getResultsHeading(page)).toBeVisible();
    await expectNextActionCopy(page, NORMALIZED_AUDIT_NEXT_ACTION);
  });

  test("restores a prior audit after a fresh reload and surfaces the saved result", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);
    const storedAudit = buildStoredAudit();
    await writeAppStorage(page, "current-audit", storedAudit);
    await writeAppStorage(page, "audit-history", [storedAudit]);
    await page.reload();

    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
    await page.getByRole("tab", { name: "Audit" }).click();
    const latestAuditEntry = getStoredAuditEntry(page, 86);
    await expect(latestAuditEntry).toBeVisible();
    await expect(latestAuditEntry).toContainText(/86/);
  });

  test("returns to the audit composer with a clear error when the backend fails", async ({ page }) => {
    await seedStorage(page, {});
    await mockAuditApiFailure(page);
    await completeOnboarding(page);

    await openAuditComposer(page);
    await getRunAuditButton(page).click();
    await agreeToAiConsentIfVisible(page);

    await expect(page.getByText("Audit blocked").first()).toBeVisible();
    await expect(page.getByText("The audit hit an unexpected problem.").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Weekly Audit" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Run Weekly Audit/i })).toBeVisible();
  });

  test("does not offer pasted audit import on the audit tab", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);

    await page.getByRole("tab", { name: "Audit" }).click();
    await expect(page.getByRole("button", { name: "Paste & Import AI Result" })).toHaveCount(0);
    await expect(page.getByPlaceholder("Paste the AI response here (entire response)")).toHaveCount(0);
  });

  test("streams a chat response in Ask AI", async ({ page }) => {
    await seedStorage(page, {});
    await mockAuditApi(page);
    await completeOnboarding(page);

    await page.getByRole("tab", { name: "Ask AI" }).click();
    const askInput = page.getByPlaceholder("Ask about your finances...");
    await expect(askInput).toBeVisible();
    await askInput.focus();
    await expect(askInput).toHaveCSS("outline-style", "none");
    await expect(askInput).toHaveCSS("box-shadow", "none");
    await submitAskAiQuestion(page, "Am I safe until my next paycheck?");

    await expect(page.getByText("You are safe this week.")).toBeVisible();
    await expect(page.getByText("route any extra cash to your highest-interest debt first.")).toBeVisible();
  });

  test("keeps the active tab stable when Ask AI finishes in the background", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStorage(page, {});
    await mockDelayedChatApi(page, 700);
    await completeOnboarding(page);

    await page.getByRole("tab", { name: "Ask AI" }).click();
    await expect(page.getByPlaceholder("Ask about your finances...")).toBeVisible();

    const chatResponse = page.waitForResponse(response => {
      if (!/\/audit$/.test(response.url())) return false;
      const postData = response.request().postData() || "";
      return postData.includes('"responseFormat":"text"');
    });
    await submitAskAiQuestion(page, "Am I safe until my next paycheck?");
    await page.getByRole("tab", { name: "Portfolio" }).click();

    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Build Your Vault" })).toBeVisible();
    await chatResponse;
    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Build Your Vault" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ask AI" }).first()).not.toBeVisible();
    await expect(page.getByText("You are safe this week.").first()).not.toBeVisible();

    await page.getByRole("tab", { name: "Ask AI" }).click();
    await expect(page.getByRole("tab", { name: "Ask AI", selected: true })).toBeVisible();
    await expect(page.getByText("You are safe this week.")).toBeVisible();

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Build Your Vault" })).toBeVisible();
  });

  test("keeps the audit notes field above the sticky footer on iPhone viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStorage(page, {});
    await completeOnboarding(page);

    await openAuditComposer(page);
    await page.getByRole("button", { name: "Add week notes" }).click();
    const notesField = page.getByLabel("Notes for this week");
    const runAuditButton = getRunAuditButton(page);

    await notesField.scrollIntoViewIfNeeded();
    const notesBox = await notesField.boundingBox();
    const runAuditBox = await runAuditButton.boundingBox();

    expect(notesBox).not.toBeNull();
    expect(runAuditBox).not.toBeNull();
    expect((notesBox?.y || 0) + (notesBox?.height || 0)).toBeLessThan((runAuditBox?.y || 0) - 8);
  });

  test("captures ask ai response quality feedback on iPhone viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedStorage(page, {});
    await mockAuditApi(page);
    await completeOnboarding(page);

    await page.getByRole("tab", { name: "Ask AI" }).click();
    await submitAskAiQuestion(page, "Am I safe until my next paycheck?");

    await expect(page.getByText("You are safe this week.")).toBeVisible();
    await expect(page.getByText("Was this useful?").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Improve" }).first()).toBeVisible();

    await page.getByRole("button", { name: "Improve" }).first().click();
    await expect(page.getByText("Improve that answer.")).toBeVisible();
    await expect(page.getByText("You are safe this week.")).toHaveCount(2);
  });

  test("persists a settings change across reload", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);

    await openSettingsMenu(page, /Financial Profile/i);
    await expect(page.getByRole("heading", { name: "Financial Profile" })).toBeVisible();

    const paycheckInput = getSettingsRowInput(page, "Standard Paycheck");
    await paycheckInput.fill("3200");

    await page.reload();

    await page.getByRole("button", { name: "Open Settings" }).click();
    await page.getByRole("button", { name: /Financial Profile/i }).click();
    await expect(page.getByRole("heading", { name: "Financial Profile" })).toBeVisible();
    await expect(getSettingsRowInput(page, "Standard Paycheck")).toHaveValue("3200");
  });

  test("loads demo data from the audit tab and marks the app as demo state", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);

    await expect(page.getByRole("button", { name: "Load Demo Data" }).first()).toBeVisible();
    await page.getByRole("tab", { name: "Audit" }).click();
    await expect(page.getByRole("button", { name: "Load Demo Data" }).last()).toBeVisible();
    await page.getByRole("button", { name: "Load Demo Data" }).last().click();

    await expect(page.getByText("Phase 1: Baseline setup")).toBeVisible();
    await expect(page.getByRole("combobox", { name: /Select demo phase/i })).toBeVisible();
    await page.getByRole("button", { name: /Tour/i }).click();
    await expect(page.getByRole("region", { name: "Demo feature outline" })).toContainText("Bills");
    await expect(page.getByRole("region", { name: "Demo feature outline" })).toContainText("Best-card chips");
    await expect(page.getByText(/Audit/i).first()).toBeVisible();
  });

  test("exports an encrypted backup and restores it after clearing app state", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);

    await openSettingsMenu(page, /Financial Profile/i);
    await expect(page.getByRole("heading", { name: "Financial Profile" })).toBeVisible();

    const paycheckInput = getSettingsRowInput(page, "Standard Paycheck");
    await paycheckInput.fill("3200");

    await page.getByRole("button", { name: "Renting" }).click();

    const rentInput = getSettingsRowInput(page, "Monthly Rent");
    await expect(rentInput).toBeVisible();
    await rentInput.fill("1850");

    await page.reload();
    await openSettingsMenu(page, /Financial Profile/i);
    await expect(getSettingsRowInput(page, "Standard Paycheck")).toHaveValue("3200");
    await expect(getSettingsRowInput(page, "Monthly Rent")).toHaveValue("1850");

    await page.getByRole("button", { name: "Back to Settings" }).click();
    await page.getByRole("button", { name: "Close Settings" }).click();
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();

    await page.getByRole("tab", { name: "Home" }).click();
    await openSettingsMenu(page, /Backup & Sync/i);
    await expect(page.getByText("Backup & restore").first()).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "ENCRYPTED" }).click({ force: true });
    await expect(page.getByText("Encrypt Backup")).toBeVisible();
    await page.getByLabel("Backup passphrase").fill("BackupPass123!");
    await page.getByRole("button", { name: "Encrypt & Export" }).click();

    const download = await downloadPromise;
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();

    const exportBody = await download.createReadStream();
    let exportedText = "";
    if (exportBody) {
      for await (const chunk of exportBody) {
        exportedText += chunk.toString();
      }
    }
    expect(exportedText.length).toBeGreaterThan(20);

    const envelope = JSON.parse(exportedText) as { v?: number; iv?: string; ct?: string; salt?: string };
    expect(envelope.v).toBe(1);
    expect(typeof envelope.iv).toBe("string");
    expect(typeof envelope.ct).toBe("string");
    expect(typeof envelope.salt).toBe("string");

    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.reload();

    await openImportFromWelcome(page);

    await page.locator('input[type="file"]').first().setInputFiles(downloadPath as string);
    await expect(page.getByText("This backup is encrypted. Enter your passphrase to unlock it.")).toBeVisible();
    await page.getByPlaceholder("Enter backup passphrase").fill("BackupPass123!");
    await page.getByRole("button", { name: "Unlock & Import" }).click();

    await expect(page.getByText("Import complete")).toBeVisible();
    await page.getByRole("button", { name: "Continue Setup" }).click();

    await expect(page.getByRole("heading", { name: "Essentials" })).toBeVisible();
    await expect(getWizardFieldInput(page, /Monthly Rent/i)).toHaveValue("1850");
    await expect(getWizardFieldInput(page, /Typical Paycheck/i)).toHaveValue("3200");
  });

  test("shows native-only security gating on web without trapping the user in a broken lock flow", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);
    await openSettingsMenu(page, /App Security/i);
    await expect(page.getByText("Native-Only Security on Web")).toBeVisible();
    await expect(page.getByLabel("App passcode")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Require Passcode" })).toBeVisible();

    await page.reload();

    await expect(page.getByRole("dialog", { name: "App lock screen" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
  });

  test("links a mocked Plaid account and reflects it in portfolio", async ({ page }) => {
    await installMockNativeSecureStorage(page);
    await seedStorage(page, {});
    await mockPlaidFlow(page);
    page.on("dialog", dialog => dialog.accept());
    await completeOnboarding(page);

    await openSettingsMenu(page, /Bank Connections/i);
    await expect(page.getByText("No linked accounts yet.")).toBeVisible();
    await page.getByRole("button", { name: "Link New Bank" }).click();

    await expect(page.getByRole("button", { name: "Disconnect Mock Bank" })).toBeVisible();
    await expect(page.getByText(/1 linked account/i)).toBeVisible();

    await page.getByRole("button", { name: "Back to Settings" }).click();
    await page.getByRole("button", { name: "Close Settings" }).click();
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
    await page.waitForTimeout(300);

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByText("Checking").last()).toBeAttached();
    await expect(page.getByText("Mock Bank").last()).toBeAttached();
    await expect(page.getByText("Plaid Checking").last()).toBeAttached();

    const storedConnections = (await readAppStorage(page, "plaid-connections")) || [];
    expect(storedConnections).toHaveLength(1);
    expect(storedConnections[0]).not.toHaveProperty("accessToken");
  });

  test("keeps the add portfolio sheet open after Plaid import", async ({ page }) => {
    await installMockNativeSecureStorage(page);
    await seedStorage(page, {});
    await mockPlaidFlow(page);
    let dialogCount = 0;
    page.on("dialog", async dialog => {
      dialogCount += 1;
      await dialog.dismiss();
    });
    await completeOnboarding(page);

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await page.getByRole("button", { name: /Add (an )?account/i }).click();
    await expect(page.getByText("Add to Portfolio")).toBeVisible();
    await page.getByRole("button", { name: "Link with Plaid", exact: true }).click({ force: true });

    await expect(page.getByText("Add to Portfolio")).toBeVisible();
    await expect(page.getByRole("button", { name: "Credit Card" })).toBeVisible();
    expect(dialogCount).toBe(0);
  });

  test("leaves the portfolio unchanged when Plaid Link exits without linking", async ({ page }) => {
    await installMockNativeSecureStorage(page);
    await seedStorage(page, {});
    await mockPlaidFlow(page, "exit");
    await completeOnboarding(page);

    await openSettingsMenu(page, /Bank Connections/i);
    await expect(page.getByText("No linked accounts yet.")).toBeVisible();
    await page.getByRole("button", { name: "Link New Bank" }).click();

    await expect(page.getByText("No linked accounts yet.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Disconnect Mock Bank" })).toHaveCount(0);
    await expect(page.getByText(/Token exchange failed|Failed to link bank|cancelled/i)).toHaveCount(0);

    await page.getByRole("button", { name: "Back to Settings" }).click();
    await page.getByRole("button", { name: "Close Settings" }).click();
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
    await page.waitForTimeout(300);

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByText("Plaid Checking")).toHaveCount(0);
  });

  test("shows a visible error and keeps the portfolio unchanged when Plaid exchange fails", async ({ page }) => {
    await installMockNativeSecureStorage(page);
    await seedStorage(page, {});
    await mockPlaidFlow(page, "exchange-failure");
    await completeOnboarding(page);

    await openSettingsMenu(page, /Bank Connections/i);
    await expect(page.getByText("No linked accounts yet.")).toBeVisible();
    await page.getByRole("button", { name: "Link New Bank" }).click();

    await expect(page.getByText("Token exchange failed: 400").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Disconnect Mock Bank" })).toHaveCount(0);
    await expect(page.getByText("No linked accounts yet.")).toBeVisible();

    await page.getByRole("button", { name: "Back to Settings" }).click();
    await page.getByRole("button", { name: "Close Settings" }).click();
    await expect(page.getByRole("heading", { name: "Run One Audit. Find the Next Money Move Worth Reviewing." }).first()).toBeVisible();
    await page.waitForTimeout(300);

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByText("Plaid Checking")).toHaveCount(0);
  });

  test("shows reconnect required on a previously linked Plaid-backed account", async ({ page }) => {
    await seedStorage(page, {});
    await completeOnboarding(page);

    await page.evaluate(async () => {
      const preferences = (window as Window & {
        Capacitor?: {
          Plugins?: {
            Preferences?: {
              set: (input: { key: string; value: string }) => Promise<void>;
            };
          };
        };
      }).Capacitor?.Plugins?.Preferences;

      const writeValue = async (key: string, value: unknown) => {
        const serialized = JSON.stringify(value);
        if (preferences?.set) {
          await preferences.set({ key, value: serialized });
          return;
        }
        window.localStorage.setItem(key, serialized);
      };

      await writeValue("bank-accounts", [
        {
          id: "plaid_acct-checking-1",
          bank: "Mock Bank",
          accountType: "checking",
          name: "Plaid Checking",
          apy: null,
          notes: "Auto-imported from Plaid (···1234)",
          _plaidAccountId: "acct-checking-1",
          _plaidConnectionId: "item-mock-bank-1",
          _plaidBalance: 1260,
          _plaidAvailable: 1200,
        },
      ]);
      await writeValue("plaid-connections", [
        {
          id: "item-mock-bank-1",
          institutionName: "Mock Bank",
          institutionId: "ins_mock_bank",
          _needsReconnect: true,
          accounts: [
            {
              plaidAccountId: "acct-checking-1",
              name: "Plaid Checking",
              officialName: "Plaid Checking",
              type: "depository",
              subtype: "checking",
              mask: "1234",
              linkedBankAccountId: "plaid_acct-checking-1",
            },
          ],
        },
      ]);
    });
    await page.reload();
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByText("Plaid Checking", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Reconnect required", { exact: true }).first()).toBeVisible();
  });

  test("pushes household sync changes after a linked profile is edited", async ({ page }) => {
    await installMockNativeSecureStorage(page);
    const householdApi = mockHouseholdSyncApi(page);
    await seedStorage(page, {});
    await completeOnboarding(page);

    await openSettingsMenu(page, /Backup & Sync/i);
    await expect(page.getByText("Backup & restore").first()).toBeVisible();
    await page.getByText("Optional shared sync").click();
    await page.getByRole("button", { name: "Set up", exact: true }).click();
    const householdModal = page.getByText("Household Sync (E2EE)").locator("xpath=ancestor::div[2]");
    await householdModal.waitFor();
    await householdModal.locator('input[type="text"]').fill("FamilyOne");
    await householdModal.locator('input[type="password"]').fill("Secret123!");
    await page.getByRole("button", { name: "Save & Sync" }).click();

    await expect.poll(() => householdApi.fetches.length, { timeout: 5000 }).toBeGreaterThan(0);
    await expect(page.getByText("Linked as FamilyOne.")).toBeVisible();

    await page.getByRole("button", { name: "Back to Settings" }).evaluate((button) => {
      (button as HTMLButtonElement).click();
    });
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await page.getByRole("button", { name: /Financial Profile/i }).click();
    const paycheckInput = getSettingsRowInput(page, "Standard Paycheck");
    await paycheckInput.fill("5100");
    await page.getByRole("button", { name: "Back to Settings" }).evaluate((button) => {
      (button as HTMLButtonElement).click();
    });
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await page.getByRole("button", { name: /Backup & Sync/i }).evaluate((button) => {
      (button as HTMLButtonElement).click();
    });
    await expect.poll(() => householdApi.pushes.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(householdApi.remoteRecord).toBeTruthy();
  });

  test("pulls household sync data into a fresh linked session", async ({ page }) => {
    await installMockNativeSecureStorage(page, {
      "household-id": "FamilyOne",
      "household-passcode": "Secret123!",
    });
    const householdApi = mockHouseholdSyncApi(page);
    await seedHouseholdRemoteRecord(householdApi, {
      householdId: "FamilyOne",
      passcode: "Secret123!",
      payload: {
        data: {
          "financial-config": {
            payFrequency: "bi-weekly",
            payday: "Friday",
            paycheckStandard: 5100,
            paycheckFirstOfMonth: 2800,
            weeklySpendAllowance: 425,
            emergencyFloor: 1200,
            currencyCode: "USD",
          },
        },
        timestamp: Date.now(),
      },
      version: 3,
    });
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      "financial-config": {
        ...CORE_JOURNEY_SEED["financial-config"],
        paycheckStandard: 0,
      },
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
    await expect.poll(() => readAppStorage(page, "financial-config"), { timeout: 10000 }).toMatchObject({
      paycheckStandard: 5100,
    });
    expect(householdApi.fetches.length).toBeGreaterThan(0);
  });

  test("respects reduced-motion preferences while keeping tab switching stable", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seedStorage(page, {});
    await completeOnboarding(page);

    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Vault" })).toBeVisible();

    const transitionStyle = await page.locator('.snap-page[data-tabid="portfolio"] > div').evaluate((element) => {
      return window.getComputedStyle(element).transition;
    });
    expect(transitionStyle.startsWith("none")).toBe(true);

    await page.getByRole("tab", { name: "Home" }).click();
    await expect(page.getByRole("tab", { name: "Home", selected: true })).toBeVisible();
    await page.getByRole("tab", { name: "Portfolio" }).click();
    await expect(page.getByRole("tab", { name: "Portfolio", selected: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Vault" })).toBeVisible();
  });
});
