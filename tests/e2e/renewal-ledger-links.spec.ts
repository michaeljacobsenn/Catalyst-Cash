import { expect, test, type Page } from "@playwright/test";

import {
  CORE_JOURNEY_SEED,
  mockBaseApi,
  readAppStorage,
} from "./helpers/appHarness";

const VISUAL_DIR = "docs/visual-proof/ledger-recurring-intelligence";
const SYNCED_AT = "2026-07-17T15:30:00.000Z";

const card = {
  id: "renewal-ledger-card",
  institution: "Chase",
  issuer: "Chase",
  name: "Freedom Unlimited",
  nickname: "Freedom",
  type: "credit",
  last4: "4242",
  _plaidAccountId: "renewal-ledger-account",
};

const netflix = {
  id: "renewal-netflix",
  name: "Netflix",
  amount: 19.99,
  interval: 1,
  intervalUnit: "months",
  cadence: "Monthly",
  category: "streaming",
  startedAt: "2026-01-12",
  nextDue: "2026-08-12",
  chargedTo: "Freedom ••4242",
  chargedToId: card.id,
  chargedToType: "card",
  linkedCardId: card.id,
};

const music = {
  id: "renewal-music",
  name: "Music plan",
  amount: 12.99,
  interval: 1,
  intervalUnit: "months",
  cadence: "Monthly",
  category: "music",
  startedAt: "2026-05-15",
  nextDue: "2026-08-15",
  chargedTo: "Freedom ••4242",
  chargedToId: card.id,
  chargedToType: "card",
  linkedCardId: card.id,
};

const cloudVault = {
  id: "renewal-cloud-vault",
  name: "Cloud Vault",
  amount: 9.99,
  interval: 1,
  intervalUnit: "months",
  cadence: "Monthly",
  category: "software",
  startedAt: "2026-05-05",
  nextDue: "2026-08-05",
  chargedTo: "Freedom ••4242",
  chargedToId: card.id,
  chargedToType: "card",
  linkedCardId: card.id,
};

function transaction(id: string, merchantName: string, date: string, amount: number) {
  return {
    id,
    transactionId: id,
    merchantName,
    name: merchantName,
    description: merchantName,
    date,
    amount,
    pending: false,
    category: "subscription",
    accountId: "renewal-ledger-account",
    accountName: "Freedom ••4242",
    linkedCardId: card.id,
    itemId: "renewal-ledger-item",
  };
}

const transactions = [
  transaction("spotify-jul", "Spotify", "2026-07-15", 12.99),
  transaction("spotify-jun", "Spotify", "2026-06-15", 12.99),
  transaction("spotify-may", "Spotify", "2026-05-15", 12.99),
  transaction("electric-jul", "City Electric", "2026-07-10", 91.22),
  transaction("electric-jun", "City Electric", "2026-06-10", 84.17),
  transaction("netflix-jul", "Netflix", "2026-07-12", 22.99),
  transaction("netflix-jun", "Netflix", "2026-06-12", 19.99),
  transaction("netflix-may", "Netflix", "2026-05-12", 19.99),
  transaction("cloud-jul", "Cloud Vault", "2026-07-05", 9.99),
  transaction("cloud-jun", "Cloud Vault", "2026-06-05", 9.99),
  transaction("cloud-may", "Cloud Vault", "2026-05-05", 9.99),
];

const relationshipStore = {
  schemaVersion: 1,
  matcherVersion: 1,
  updatedAt: SYNCED_AT,
  byRenewalId: {
    [netflix.id]: {
      renewalId: netflix.id,
      mode: "confirmed_series",
      futureMatchingApproved: true,
      merchantKeys: ["netflix"],
      merchantEntityIds: [],
      cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-05-12", dayWindow: 3 },
      amountPolicy: { expectedCycleCents: 1999, behavior: "fixed", toleranceCents: 200 },
      anchors: [
        { transactionId: "netflix-may", fingerprint: "txnfp1_netflix_may", state: "confirmed", origin: "manual", updatedAt: SYNCED_AT },
        { transactionId: "netflix-jun", fingerprint: "txnfp1_netflix_jun", state: "confirmed", origin: "manual", updatedAt: SYNCED_AT },
      ],
      exclusions: [],
      priceReviewDismissals: [],
      provenance: "manual",
      createdAt: SYNCED_AT,
      updatedAt: SYNCED_AT,
    },
    [cloudVault.id]: {
      renewalId: cloudVault.id,
      mode: "manual_only",
      futureMatchingApproved: false,
      merchantKeys: ["cloudvault"],
      merchantEntityIds: [],
      cadence: { interval: 1, intervalUnit: "months", anchorDate: "2026-05-05", dayWindow: 3 },
      amountPolicy: { expectedCycleCents: 999, behavior: "fixed", toleranceCents: 100 },
      anchors: ["may", "jun", "jul"].map((month) => ({
        transactionId: `cloud-${month}`,
        fingerprint: `txnfp1_cloud_${month}`,
        state: "confirmed",
        origin: "manual",
        updatedAt: SYNCED_AT,
      })),
      exclusions: [],
      priceReviewDismissals: [],
      provenance: "manual",
      createdAt: SYNCED_AT,
      updatedAt: SYNCED_AT,
    },
  },
};

const baseSeed = {
  ...CORE_JOURNEY_SEED,
  "subscription-state": { tier: "pro", isLifetime: true, expiresAt: null },
  "card-portfolio": [card],
  "bank-accounts": [],
  renewals: [netflix, music, cloudVault],
  "plaid-connections": [{
    id: "renewal-ledger-connection",
    itemId: "renewal-ledger-item",
    institutionName: "Chase",
    accounts: [{ plaidAccountId: "renewal-ledger-account", type: "credit", name: "Freedom Unlimited" }],
  }],
  "plaid-transactions": {
    data: transactions,
    fetchedAt: SYNCED_AT,
    transactionSnapshot: { kind: "full", completeItemIds: ["renewal-ledger-item"], lastSyncedAt: SYNCED_AT },
  },
  "renewal-ledger-links-v1": relationshipStore,
};

async function seedStorageOnce(page: Page, seed: Record<string, unknown>) {
  await page.addInitScript((payload: Record<string, unknown>) => {
    if (window.sessionStorage.getItem("__renewal_ledger_seeded__") === "1") return;

    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.entries(payload).forEach(([key, value]) => {
      const serialized = JSON.stringify(value);
      window.localStorage.setItem(key, serialized);
      window.localStorage.setItem(`CapacitorStorage.${key}`, serialized);
    });
    window.sessionStorage.setItem("__renewal_ledger_seeded__", "1");
  }, seed);
}

async function prepare(page: Page, seed: Record<string, unknown> = baseSeed) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockBaseApi(page, "off");
  await seedStorageOnce(page, seed);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
}

async function capture(page: Page, name: string) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${VISUAL_DIR}/${name}`, fullPage: true });
}

async function openBills(page: Page) {
  await page.getByRole("tab", { name: "Cashflow", exact: true }).click();
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await expect(page.getByText("Suggested recurring expenses")).toBeVisible();
}

async function openLedger(page: Page) {
  await page.getByRole("tab", { name: "Portfolio", exact: true }).click();
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.getByText("Full ledger")).toBeVisible();
}

test("preserves detector evidence through review and keeps cancel side-effect free", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await page.getByRole("tab", { name: "Cashflow", exact: true }).click();
  await page.getByRole("button", { name: "Bills", exact: true }).click();

  await expect(page.getByText("Spotify", { exact: true })).toBeVisible();
  await expect(page.getByText("Strong match", { exact: true })).toBeVisible();
  await expect(page.getByText("Likely match", { exact: true })).toBeVisible();
  await capture(page, "01-suggestions-390x844.png");

  await page.getByRole("button", { name: "Review suggested recurring expense Spotify" }).click();
  await expect(page.getByText("Catalyst found 3 monthly charges.")).toBeVisible();
  await capture(page, "02-evidence-review-390x844.png");
  await page.getByRole("button", { name: "Next →" }).click();
  await page.getByRole("button", { name: "Next →" }).click();
  await expect(page.getByRole("button", { name: "Add expense & link 3 charges" })).toBeVisible();

  await page.getByRole("button", { name: "Close editor" }).click();
  expect(await readAppStorage(page, "renewal-ledger-links-v1")).toEqual(relationshipStore);
});

test("links, reassigns, and unlinks a Ledger charge across reloads", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await prepare(page);
  await openLedger(page);

  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await expect(page.getByRole("dialog", { name: "Review Transaction" })).toBeVisible();
  await expect(page.getByText("Not linked", { exact: true })).toBeVisible();
  await page.getByText("Also link future matching charges", { exact: true }).scrollIntoViewIfNeeded();
  await capture(page, "03-manual-link-440x956.png");

  await page.getByRole("textbox", { name: "Search active expenses" }).fill("Music");
  await capture(page, "04-search-select-expense-440x956.png");
  await page.getByRole("radio", { name: /Music plan/ }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => {
    const store = await readAppStorage(page, "renewal-ledger-links-v1") as typeof relationshipStore;
    return store?.byRenewalId?.[music.id]?.anchors?.some((anchor: { transactionId?: string }) => anchor.transactionId === "spotify-jul");
  }).toBe(true);

  await page.reload();
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await openLedger(page);
  await capture(page, "13-ledger-after-reload-440x956.png");
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await expect(page.getByText(/^Linked ·/)).toBeVisible();
  await page.getByRole("radio", { name: /Netflix/ }).click();
  await expect(page.getByRole("alertdialog", { name: "Move this charge to another expense?" })).toBeVisible();
  await capture(page, "05-reassignment-confirmation-440x956.png");
  await page.getByRole("button", { name: "Move charge" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();

  await page.reload();
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await page.getByRole("radio", { name: /No recurring expense/ }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => {
    const store = await readAppStorage(page, "renewal-ledger-links-v1") as typeof relationshipStore;
    return store?.byRenewalId?.[netflix.id]?.exclusions?.some((decision: { transactionId?: string }) => decision.transactionId === "spotify-jul");
  }).toBe(true);
});

test("shows confirmed coverage, estimate split, price review, and privacy states", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await prepare(page);
  await openBills(page);

  await page.getByRole("button", { name: "Expand Cloud Vault details" }).click();
  const cloudDetail = page.getByLabel("Spend history for Cloud Vault");
  await expect(cloudDetail.getByText(/Lifetime paid \$29\.97 — confirmed from 3 posted charges/)).toBeVisible();
  await cloudDetail.scrollIntoViewIfNeeded();
  await capture(page, "06-linked-expense-confirmed-900x900.png");

  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  const netflixDetail = page.getByLabel("Spend history for Netflix");
  await expect(netflixDetail.getByText(/Confirmed paid/)).toBeVisible();
  await expect(netflixDetail.getByText(/Estimated lifetime/)).toBeVisible();
  await netflixDetail.scrollIntoViewIfNeeded();
  await capture(page, "07-confirmed-estimated-split-900x900.png");

  await netflixDetail.getByRole("button", { name: "Update tracked price" }).click();
  const priceConfirmation = page.getByRole("alertdialog", { name: "Update the tracked price?" });
  await expect(priceConfirmation).toBeVisible();
  await priceConfirmation.scrollIntoViewIfNeeded();
  await capture(page, "08-price-change-review-900x900.png");
  await page.getByRole("alertdialog", { name: "Update the tracked price?" }).getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Enable Privacy Mode" }).click();
  await expect(netflixDetail).toContainText("••••");
  await capture(page, "11-privacy-mode-900x900.png");
});

test("shows the no Ledger data state", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await prepare(page, {
    ...baseSeed,
    "plaid-transactions": {
      data: [],
      fetchedAt: SYNCED_AT,
      transactionSnapshot: { kind: "full", completeItemIds: ["renewal-ledger-item"], lastSyncedAt: SYNCED_AT },
    },
  });
  await page.getByRole("tab", { name: "Cashflow", exact: true }).click();
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  await expect(page.getByText("Reconnect to verify", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync or connect Ledger" })).toBeVisible();
  await page.getByLabel("Spend history for Netflix").scrollIntoViewIfNeeded();
  await capture(page, "09a-no-ledger-data-440x956.png");
});

test("shows the no expense and no match state", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const emptyStore = { schemaVersion: 1, matcherVersion: 1, byRenewalId: {}, updatedAt: SYNCED_AT };
  await prepare(page, { ...baseSeed, renewals: [], "renewal-ledger-links-v1": emptyStore });
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await expect(page.getByText("Not linked", { exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: /No recurring expense/ })).toBeVisible();
  await page.locator(".txn-transaction-review-body").evaluate((element) => { element.scrollTop = 0; });
  await capture(page, "09b-no-expense-no-match-440x956.png");
});

test("retains selections after a relationship save failure", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await prepare(page);
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await page.getByRole("radio", { name: /Music plan/ }).click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function blockedRelationshipWrite(key: string, value: string) {
      if (key.includes("renewal-ledger-links-v1")) throw new Error("Simulated relationship write failure");
      return original.call(this, key, value);
    };
  });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText("selections are still here");
  await expect(page.getByRole("radio", { name: /Music plan/ })).toBeChecked();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await capture(page, "10-save-failure-retained-440x956.png");
});

test("supports long names at a 200 percent visual scale", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const longName = "Netflix family entertainment and documentary membership for the whole household";
  await prepare(page, {
    ...baseSeed,
    renewals: [{ ...netflix, name: longName }, music, cloudVault],
  });
  await openBills(page);
  await page.getByRole("button", { name: `Expand ${longName} details` }).click();
  await page.evaluate(() => { document.body.style.zoom = "2"; });
  await page.getByLabel(`Spend history for ${longName}`).scrollIntoViewIfNeeded();
  await capture(page, "12-long-text-200-percent-768x1024.png");
});
