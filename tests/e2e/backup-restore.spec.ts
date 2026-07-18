import { expect, test } from "@playwright/test";
import {
  CORE_JOURNEY_SEED,
  buildStoredAudit,
  factoryResetFromBackupSettings,
  mockBaseApi,
  openImportFromWelcome,
  openSettingsMenu,
  readAppStorage,
  seedStorage,
} from "./helpers/appHarness";

const BACKUP_PASSPHRASE = "BackupPass123!";

const ROUND_TRIP_SEED = {
  ...CORE_JOURNEY_SEED,
  "bank-accounts": [
    {
      id: "backup-checking",
      bank: "Round Trip Bank",
      accountType: "checking",
      name: "Primary Checking",
      balance: 6400,
    },
  ],
  "card-portfolio": [
    {
      id: "backup-card",
      institution: "Chase",
      name: "Freedom Unlimited",
      limit: 12000,
      balance: 900,
      apr: 24.99,
    },
  ],
  renewals: [
    {
      id: "backup-renewal",
      name: "Netflix",
      amount: 15.49,
      frequency: "monthly",
      dueDate: "2026-03-28",
    },
  ],
  "audit-history": [buildStoredAudit()],
  "current-audit": buildStoredAudit(),
  "merchant-category-rules": [
    {
      id: "backup-rule-target",
      pattern: "target",
      matchMode: "contains",
      category: "shopping",
      _categoryUserSet: true,
    },
  ],
};

test("round-trips encrypted backup data after factory reset", async ({ page }) => {
  await mockBaseApi(page);
  await seedStorage(page, ROUND_TRIP_SEED);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();

  await openSettingsMenu(page, /Backup & Sync/i);
  await expect(page.getByText("Backup & restore").first()).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "ENCRYPTED" }).click({ force: true });
  await expect(page.getByText("Encrypt Backup")).toBeVisible();
  await page.getByLabel("Backup passphrase").fill(BACKUP_PASSPHRASE);
  await page.getByRole("button", { name: "Encrypt & Export" }).click();

  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();

  await factoryResetFromBackupSettings(page);
  expect(await readAppStorage(page, "bank-accounts")).toEqual([]);
  expect(await readAppStorage(page, "renewals")).toEqual([]);

  await openImportFromWelcome(page);
  await page.locator('input[type="file"]').first().setInputFiles(downloadPath as string);
  await expect(page.getByText("This backup is encrypted. Enter your passphrase to unlock it.")).toBeVisible();
  await page.getByPlaceholder("Enter backup passphrase").fill(BACKUP_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock & Import" }).click();
  await expect(page.getByText("Import complete")).toBeVisible();

  await expect.poll(() => readAppStorage(page, "bank-accounts"), { timeout: 5000 }).toEqual([
    expect.objectContaining({
      bank: "Round Trip Bank",
      name: "Primary Checking",
    }),
  ]);
  await expect.poll(() => readAppStorage(page, "card-portfolio"), { timeout: 5000 }).toEqual([
    expect.objectContaining({
      name: "Freedom Unlimited",
      limit: 12000,
    }),
  ]);
  await expect.poll(() => readAppStorage(page, "renewals"), { timeout: 5000 }).toEqual([
    expect.objectContaining({
      name: "Netflix",
      amount: 15.49,
    }),
  ]);
  await expect.poll(() => readAppStorage(page, "audit-history"), { timeout: 5000 }).toEqual([
    expect.objectContaining({
      date: "2026-03-13",
    }),
  ]);
  await expect.poll(() => readAppStorage(page, "merchant-category-rules"), { timeout: 5000 }).toEqual([
    expect.objectContaining({
      id: "backup-rule-target",
      pattern: "target",
      category: "shopping",
      _categoryUserSet: true,
    }),
  ]);
});
