import { expect, test, type Page } from "@playwright/test";

import {
  CORE_JOURNEY_SEED,
  mockBaseApi,
  readAppStorage,
} from "./helpers/appHarness";

const VISUAL_DIR = "docs/visual-proof/ledger-recurring-intelligence";
const SYNCED_AT = "2026-07-17T15:30:00.000Z";
const MOBILE_VISUAL_PROOF = new Map<string, string>([
  ["01-suggestions-390x844.png", "01-suggestions-390x844.png"],
  ["03-manual-link-440x956.png", "02-review-transaction-440x956.png"],
  ["04a-search-expense-440x956.png", "03-review-transaction-search-440x956.png"],
  ["10-save-failure-retained-440x956.png", "04-review-transaction-retained-failure-440x956.png"],
  ["07-confirmed-estimated-split-900x900.png", "05-expense-tracking-split-price-440x956.png"],
  ["09a-no-ledger-data-440x956.png", "06-expense-tracking-reconnect-440x956.png"],
  ["11-privacy-mode-900x900.png", "07-expense-tracking-privacy-440x956.png"],
  ["33-ledger-tracking-loading-900x900.png", "08-expense-tracking-loading-440x956.png"],
  ["14-not-recurring-choices-390x844.png", "09-suggestion-review-390x844.png"],
  ["16-suggestion-decision-failure-390x844.png", "10-suggestion-review-retained-failure-390x844.png"],
]);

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

async function installLedgerLoadingProbe(page: Page) {
  await page.addInitScript(() => {
    type ProbeState = { blockedKeys: Set<string>; releases: Array<() => void> };
    type PluginShape = Record<PropertyKey, unknown>;
    type CapacitorShape = {
      registerPlugin?: (pluginName: string, implementations: unknown) => PluginShape;
      Plugins?: Record<string, PluginShape>;
      __ledgerLoadingProbeWrapped?: boolean;
    };
    const scope = globalThis as typeof globalThis & {
      Capacitor?: CapacitorShape;
      __ledgerLoadingProbe?: ProbeState;
    };
    const probe: ProbeState = { blockedKeys: new Set<string>(), releases: [] };
    scope.__ledgerLoadingProbe = probe;

    let capacitorValue: CapacitorShape | undefined;
    Object.defineProperty(scope, "Capacitor", {
      configurable: true,
      enumerable: true,
      get() {
        return capacitorValue;
      },
      set(next: CapacitorShape | undefined) {
        if (next?.registerPlugin && !next.__ledgerLoadingProbeWrapped) {
          const originalRegisterPlugin = next.registerPlugin;
          next.registerPlugin = function wrappedRegisterPlugin(pluginName, implementations) {
            const plugin = originalRegisterPlugin.call(next, pluginName, implementations);
            if (pluginName !== "Preferences") return plugin;
            const wrappedPlugin = new Proxy(plugin, {
              get(target, property) {
                const method = Reflect.get(target, property);
                if (property !== "get" || typeof method !== "function") return method;
                return async (options: { key?: string }) => {
                  if (probe.blockedKeys.has(String(options?.key || ""))) {
                    await new Promise<void>((resolve) => probe.releases.push(resolve));
                  }
                  return Reflect.apply(method, target, [options]);
                };
              },
            });
            next.Plugins ||= {};
            next.Plugins[pluginName] = wrappedPlugin;
            return wrappedPlugin;
          };
          Object.defineProperty(next, "__ledgerLoadingProbeWrapped", { value: true });
        }
        capacitorValue = next;
      },
    });
  });
}

async function capture(page: Page, name: string) {
  const proofName = MOBILE_VISUAL_PROOF.get(name);
  if (!proofName) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${VISUAL_DIR}/${proofName}`, fullPage: false });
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
  const reviewDecision = page.getByRole("dialog", { name: "Review Spotify" });
  await expect(reviewDecision.getByRole("button", { name: /Already tracked/ })).toBeVisible();
  await reviewDecision.getByRole("button", { name: /Track as new expense/ }).click();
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
  await expect(page.getByText("No confident match", { exact: true })).toBeVisible();
  await capture(page, "03-manual-link-440x956.png");

  await page.getByRole("button", { name: "Choose an expense" }).click();
  await page.getByRole("textbox", { name: "Search active expenses" }).fill("Music");
  await capture(page, "04a-search-expense-440x956.png");
  await page.getByRole("radio", { name: /Music plan/ }).click();
  await expect(page.getByText("This charge only", { exact: true })).toBeVisible();
  await page.locator(".txn-transaction-review-body").evaluate((element) => { element.scrollTop = 0; });
  await capture(page, "04-search-select-expense-440x956.png");
  await page.getByRole("checkbox", { name: "Also link future matching charges" }).check();
  await expect(page.getByText("This charge and future matches", { exact: true })).toBeVisible();
  await capture(page, "04b-future-matching-scope-440x956.png");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => {
    const store = await readAppStorage(page, "renewal-ledger-links-v1") as typeof relationshipStore;
    return store?.byRenewalId?.[music.id]?.anchors?.some((anchor: { transactionId?: string }) => anchor.transactionId === "spotify-jul");
  }).toBe(true);
  await expect(page.getByLabel("Linked recurring expense Music plan")).toBeVisible();
  await capture(page, "13a-ledger-linked-before-reload-440x956.png");

  await page.reload();
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await openLedger(page);
  await capture(page, "13b-ledger-linked-after-reload-440x956.png");
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await expect(page.locator(".txn-review-selected-expense")).toContainText("Linked · counts toward tracked spending");
  await page.getByRole("button", { name: "Choose another expense" }).click();
  await page.getByRole("textbox", { name: "Search active expenses" }).fill("Netflix");
  await page.getByRole("radio", { name: /Netflix/ }).click();
  await expect(page.getByRole("alertdialog", { name: "Move this charge from Music plan to Netflix?" })).toBeVisible();
  await capture(page, "05-reassignment-confirmation-440x956.png");
  await page.getByRole("button", { name: "Move charge" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();

  await page.reload();
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await page.getByRole("button", { name: "Choose another expense" }).click();
  await page.getByRole("radio", { name: /No recurring expense/ }).click();
  await expect(page.getByText("Will unlink", { exact: true })).toBeVisible();
  await capture(page, "31-unlink-staged-440x956.png");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Transaction unlinked from expense", { exact: true })).toBeVisible();
  const latestSpotifyRow = page.locator(".txn-row").filter({
    has: page.getByRole("button", { name: "Edit category for Spotify" }),
  }).first();
  await expect(latestSpotifyRow.getByLabel(/Linked recurring expense/)).toHaveCount(0);
  await capture(page, "31a-unlink-success-440x956.png");
  await expect.poll(async () => {
    const store = await readAppStorage(page, "renewal-ledger-links-v1") as typeof relationshipStore;
    return store?.byRenewalId?.[netflix.id]?.exclusions?.some((decision: { transactionId?: string }) => decision.transactionId === "spotify-jul");
  }).toBe(true);
});

test("shows confirmed coverage, estimate split, price review, and privacy states", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await prepare(page);
  await openBills(page);

  await page.getByRole("button", { name: "Expand Cloud Vault details" }).click();
  const cloudDetail = page.getByLabel("Spend history for Cloud Vault");
  await expect(cloudDetail.getByText("Lifetime cost", { exact: true })).toBeVisible();
  await expect(cloudDetail.getByText("$29.97", { exact: true })).toBeVisible();
  await expect(cloudDetail.getByText("Confirmed from 3 posted charges", { exact: true })).toBeVisible();
  await cloudDetail.scrollIntoViewIfNeeded();
  await capture(page, "06-linked-expense-confirmed-900x900.png");

  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  const netflixDetail = page.getByLabel("Spend history for Netflix");
  await expect(netflixDetail.getByText(/Confirmed cost/)).toBeVisible();
  await expect(netflixDetail.getByText(/Estimated lifetime cost/)).toBeVisible();
  await netflixDetail.scrollIntoViewIfNeeded();
  await capture(page, "07-confirmed-estimated-split-900x900.png");

  await netflixDetail.getByRole("button", { name: "Update tracked price" }).click();
  const priceConfirmation = page.getByRole("group", { name: "Update the tracked price?" });
  await expect(priceConfirmation).toBeVisible();
  await priceConfirmation.scrollIntoViewIfNeeded();
  await capture(page, "08-price-change-review-900x900.png");
  await page.getByRole("group", { name: "Update the tracked price?" }).getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Enable Privacy Mode" }).click();
  await expect(netflixDetail).toContainText("••••");
  await netflixDetail.scrollIntoViewIfNeeded();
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
  await expect(page.getByText("No recurring expenses yet", { exact: true })).toBeVisible();
  await page.locator(".txn-transaction-review-body").evaluate((element) => { element.scrollTop = 0; });
  await capture(page, "09b-no-expense-no-match-440x956.png");
});

test("retains selections after a relationship save failure", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await prepare(page);
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await page.getByRole("button", { name: "Choose an expense" }).click();
  await page.getByRole("textbox", { name: "Search active expenses" }).fill("Music");
  await page.getByRole("radio", { name: /Music plan/ }).click();
  await page.getByRole("checkbox", { name: "Also link future matching charges" }).check();
  await expect(page.getByText("This charge and future matches", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function blockedRelationshipWrite(key: string, value: string) {
      if (key.includes("renewal-ledger-links-v1")) throw new Error("Simulated relationship write failure");
      return original.call(this, key, value);
    };
  });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Your selections are still here.", { exact: true })).toBeVisible();
  await expect(page.locator(".txn-review-selected-expense").getByText("Music plan", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await capture(page, "10-save-failure-retained-440x956.png");
});

test("supports long names at a 200 percent visual scale", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 768, height: 1024 },
  });
  const page = await context.newPage();
  const longName = "Netflix family entertainment and documentary membership for the whole household";
  try {
    await prepare(page, {
      ...baseSeed,
      renewals: [{ ...netflix, name: longName }, music, cloudVault],
    });
    await page.evaluate(() => {
      document.documentElement.style.zoom = "2";
    });
    await openBills(page);
    await page.getByText("Suggested recurring expenses", { exact: true }).evaluate((heading) => {
      heading.scrollIntoView({ block: "start" });
    });
    await expect(page.getByRole("button", { name: "Review suggested recurring expense Spotify" })).toBeVisible();

    await openLedger(page);
    await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
    await page.getByRole("button", { name: "Choose an expense" }).click();
    await page.getByRole("textbox", { name: "Search active expenses" }).fill("Netflix");
    const longResult = page.getByRole("radio", { name: new RegExp(longName) });
    await expect(longResult).toBeVisible();
    await longResult.evaluate((result) => {
      const resultList = result.closest(".txn-review-expense-results");
      const body = result.closest(".txn-transaction-review-body");
      if (resultList instanceof HTMLElement) resultList.scrollTop = 0;
      if (!(body instanceof HTMLElement)) return;
      body.scrollTop += result.getBoundingClientRect().top - body.getBoundingClientRect().top - 10;
    });
    await longResult.click();
    const selectedLongExpense = page.locator(".txn-review-selected-expense").getByText(longName, { exact: true });
    await expect(selectedLongExpense).toBeVisible();
  } finally {
    await context.close();
  }
});

test("shows every not-recurring decision and retains an already-tracked choice on failure", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await openBills(page);

  await page.getByRole("button", { name: "Mark Spotify as not recurring" }).click();
  const decisionDialog = page.getByRole("dialog", { name: "Review Spotify" });
  await expect(decisionDialog).toBeVisible();
  await expect(decisionDialog.getByRole("button", { name: /One-time charge/ })).toBeVisible();
  await expect(decisionDialog.getByRole("button", { name: /Dismiss for now/ })).toBeVisible();
  await capture(page, "14-not-recurring-choices-390x844.png");

  await decisionDialog.getByRole("button", { name: /Already tracked/ }).click();
  await decisionDialog.getByLabel("Select an existing expense").selectOption(music.id);
  await expect(decisionDialog.getByRole("button", { name: "Link 3 charges" })).toBeEnabled();
  await capture(page, "15-already-tracked-selection-390x844.png");

  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function blockedRelationshipWrite(key: string, value: string) {
      if (key.includes("renewal-ledger-links-v1")) throw new Error("Simulated relationship write failure");
      return original.call(this, key, value);
    };
  });
  await decisionDialog.getByRole("button", { name: "Link 3 charges" }).click();
  await expect(decisionDialog.getByRole("alert")).toContainText("Your choice is still here.");
  await expect(decisionDialog.getByLabel("Select an existing expense")).toHaveValue(music.id);
  await capture(page, "16-suggestion-decision-failure-390x844.png");
});

test("shows expanded detector evidence, the final linking command, and a retained save failure", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const extendedTransactions = [
    ...transactions,
    transaction("spotify-apr", "Spotify", "2026-04-15", 12.99),
  ];
  await prepare(page, {
    ...baseSeed,
    "plaid-transactions": {
      ...baseSeed["plaid-transactions"],
      data: extendedTransactions,
    },
  });
  await openBills(page);

  await page.getByRole("button", { name: "Review suggested recurring expense Spotify" }).click();
  await page.getByRole("dialog", { name: "Review Spotify" }).getByRole("button", { name: /Track as new expense/ }).click();
  await expect(page.getByText("Catalyst found 4 monthly charges.")).toBeVisible();
  await expect(page.getByRole("button", { name: "View all evidence" })).toBeVisible();
  await capture(page, "02a-evidence-collapsed-390x844.png");
  await page.getByRole("button", { name: "View all evidence" }).click();
  await expect(page.getByLabel("2026-04-15")).toBeVisible();
  await capture(page, "02b-evidence-expanded-390x844.png");

  await page.getByRole("button", { name: "Next →" }).click();
  await page.getByRole("button", { name: "Next →" }).click();
  const addAndLink = page.getByRole("button", { name: "Add expense & link 4 charges" });
  await expect(addAndLink).toBeVisible();
  await capture(page, "02c-add-and-link-command-390x844.png");

  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function blockedRelationshipWrite(key: string, value: string) {
      if (key.includes("renewal-ledger-links-v1")) throw new Error("Simulated relationship write failure");
      return original.call(this, key, value);
    };
  });
  await addAndLink.click();
  await expect(page.getByRole("alert")).toContainText("Your edits are still here. Try saving again.");
  await expect(addAndLink).toBeVisible();
  await capture(page, "17-detected-save-failure-retained-390x844.png");
  await addAndLink.scrollIntoViewIfNeeded();
  await capture(page, "17a-detected-save-failure-retry-390x844.png");
});

test("adds a detected expense with linked evidence and suppresses it after reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await openBills(page);

  await page.getByRole("button", { name: "Review suggested recurring expense Spotify" }).click();
  await page.getByRole("dialog", { name: "Review Spotify" }).getByRole("button", { name: /Track as new expense/ }).click();
  await page.getByRole("button", { name: "Next →" }).click();
  await page.getByRole("button", { name: "Next →" }).click();
  await page.getByRole("button", { name: "Add expense & link 3 charges" }).click();
  await expect(page.getByRole("dialog", { name: "Review suggested expense" })).toBeHidden();
  await expect(page.getByText("Spotify added with 3 linked charges.")).toBeVisible();
  await capture(page, "18-detected-add-success-390x844.png");

  await page.reload();
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await openBills(page);
  await expect(page.getByRole("button", { name: "Review suggested recurring expense Spotify" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Expand Spotify details" })).toBeVisible();
  await capture(page, "18a-no-repeat-after-reload-390x844.png");
});

test("auto-links an exact strong series to one uniquely matching tracked expense", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const spotifyRenewal = { ...music, id: "renewal-spotify", name: "Spotify Premium" };
  await prepare(page, { ...baseSeed, renewals: [netflix, spotifyRenewal, cloudVault] });
  await openBills(page);

  await expect(page.getByRole("button", { name: "Review suggested recurring expense Spotify" })).toHaveCount(0);
  await expect.poll(async () => {
    const store = await readAppStorage(page, "renewal-ledger-links-v1") as {
      byRenewalId?: Record<string, {
        anchors?: Array<{ transactionId?: string; origin?: string }>;
        futureMatching?: { periods?: Array<{ openedBy?: string }> };
      }>;
    };
    const record = store?.byRenewalId?.[spotifyRenewal.id];
    return {
      anchors: record?.anchors?.map((anchor) => `${anchor.transactionId}:${anchor.origin}`).sort(),
      openedBy: record?.futureMatching?.periods?.at(-1)?.openedBy,
    };
  }).toEqual({
    anchors: [
      "spotify-jul:detected_auto_match",
      "spotify-jun:detected_auto_match",
      "spotify-may:detected_auto_match",
    ],
    openedBy: "detected_auto_match",
  });
});

test("explains a unique suggested expense", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const musicCandidate = transaction("music-plan-jul", "Music plan", "2026-07-15", 12.99);
  const suggestedSeed = {
    ...baseSeed,
    "plaid-transactions": {
      ...baseSeed["plaid-transactions"],
      data: [musicCandidate, ...transactions],
    },
  };
  await prepare(page, suggestedSeed);
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Music plan" }).first().click();
  await expect(page.locator(".txn-review-recommendation")).toContainText("Music plan");
  await expect(page.locator(".txn-review-recommendation")).toContainText("Same merchant, payment source, and billing date.");
  await capture(page, "19-intelligent-expense-suggestion-440x956.png");
});

test("keeps an equal-quality competing expense match unassigned", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const musicCandidate = transaction("music-plan-jul", "Music plan", "2026-07-15", 12.99);
  const duplicate = {
    ...music,
    id: "renewal-music-duplicate",
  };
  await prepare(page, {
    ...baseSeed,
    renewals: [...baseSeed.renewals, duplicate],
    "plaid-transactions": {
      ...baseSeed["plaid-transactions"],
      data: [musicCandidate, ...transactions],
    },
  });
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Music plan" }).first().click();
  await expect(page.locator(".txn-review-link-status")).toContainText("More than one expense matches. Choose the right one.");
  await expect(page.getByText("Catalyst suggestion", { exact: true })).toHaveCount(0);
  await page.locator(".txn-transaction-review-body").evaluate((element) => { element.scrollTop = 0; });
  await capture(page, "19a-ambiguous-expense-review-440x956.png");
});

test("blocks pending linking and carries a reviewed charge into expense creation", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const pending = { ...transaction("pending-gym", "Pending Gym", "2026-07-17", 34.5), pending: true };
  await prepare(page, {
    ...baseSeed,
    "plaid-transactions": {
      ...baseSeed["plaid-transactions"],
      data: [pending, ...transactions],
    },
  });
  await openLedger(page);
  await page.getByRole("button", { name: "Edit category for Pending Gym" }).first().click();
  await expect(page.getByText("Pending activity can be linked after it posts.", { exact: true })).toBeVisible();
  await capture(page, "20-pending-link-unavailable-440x956.png");

  await page.getByRole("button", { name: "Cancel transaction review" }).click();
  await page.getByRole("button", { name: "Edit category for Spotify" }).first().click();
  await page.getByRole("button", { name: /Create expense from this transaction/ }).click();
  await expect(page.getByRole("dialog", { name: "Review suggested expense" })).toBeVisible();
  await expect(page.getByText("Starting with this posted Ledger charge", { exact: true })).toBeVisible();
  await expect(page.getByText("One charge does not establish a schedule. Review the cadence and next due date before saving.", { exact: true })).toBeVisible();
  await capture(page, "21-create-expense-from-ledger-440x956.png");
});

test("shows overlap choices before creating a duplicate expense", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const existingSpotify = {
    ...music,
    id: "renewal-existing-spotify",
    name: "Spotify",
    amount: 10,
    startedAt: "2026-02-01",
    nextDue: "2026-08-01",
  };
  await prepare(page, { ...baseSeed, renewals: [...baseSeed.renewals, existingSpotify] });
  await openBills(page);
  await page.getByRole("button", { name: "Review suggested recurring expense Spotify" }).click();
  const reviewDialog = page.getByRole("dialog", { name: "Review Spotify" });
  await expect(reviewDialog.getByRole("button", { name: /Track as new expense/ })).toBeVisible();
  await reviewDialog.getByRole("button", { name: /Already tracked/ }).click();
  await expect(reviewDialog.getByLabel("Select an existing expense")).toContainText("Spotify");
  await capture(page, "22-existing-expense-overlap-440x956.png");
});

test("opens a structured expense filter in Ledger", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await prepare(page);
  await openBills(page);
  await page.getByRole("button", { name: "Expand Cloud Vault details" }).click();
  await page.getByLabel("Spend history for Cloud Vault").getByRole("button", { name: "Review matches" }).click();
  await page.getByRole("dialog", { name: "Review matches for Cloud Vault" }).getByRole("button", { name: "View in Ledger" }).click();
  await expect(page.getByText(/Cloud Vault Ledger charges/)).toBeVisible();
  await expect(page.getByText("Confirmed and reviewable charges for this expense. Only linked charges count toward tracked spending.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "All transactions" })).toBeVisible();
  await capture(page, "23-structured-expense-ledger-filter-440x956.png");
});

test("shows the outcomes of keeping and accepting a linked price change", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await prepare(page);
  await openBills(page);
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  const detail = page.getByLabel("Spend history for Netflix");
  await detail.getByRole("button", { name: "Keep $19.99" }).click();
  await expect(detail.getByText("Price Change to Review", { exact: true })).toBeHidden();
  await expect(page.getByText("$19.99", { exact: true }).first()).toBeVisible();
  await capture(page, "24-keep-tracked-price-result-900x900.png");

  const fresh = JSON.stringify(baseSeed);
  await page.evaluate((serialized) => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    const seed = JSON.parse(serialized);
    Object.entries(seed).forEach(([key, value]) => {
      const encoded = JSON.stringify(value);
      window.localStorage.setItem(key, encoded);
      window.localStorage.setItem(`CapacitorStorage.${key}`, encoded);
    });
  }, fresh);
  await page.reload();
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeVisible();
  await openBills(page);
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  const refreshedDetail = page.getByLabel("Spend history for Netflix");
  await refreshedDetail.getByRole("button", { name: "Update tracked price" }).click();
  await page.getByRole("group", { name: "Update the tracked price?" }).getByRole("button", { name: "Confirm $22.99" }).click();
  await expect(page.getByRole("button", { name: "Expand Netflix details" })).toBeVisible();
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  const updatedDetail = page.getByLabel("Spend history for Netflix");
  await expect(updatedDetail.getByText("Price Change to Review", { exact: true })).toHaveCount(0);
  await expect(updatedDetail).toContainText("Detected price change");
  await updatedDetail.getByText(/Detected price change/).scrollIntoViewIfNeeded();
  await capture(page, "24a-updated-price-history-result-900x900.png");
});

test("surfaces compatibility repair after a canonical tracked-price save", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await prepare(page);
  await openBills(page);
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  const detail = page.getByLabel("Spend history for Netflix");
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function blockedRenewalWrite(key: string, value: string) {
      if (key === "renewals" || key === "CapacitorStorage.renewals") throw new Error("Simulated renewal write failure");
      return original.call(this, key, value);
    };
  });

  await detail.getByRole("button", { name: "Update tracked price" }).click();
  const confirmation = page.getByRole("group", { name: "Update the tracked price?" });
  await confirmation.getByRole("button", { name: "Confirm $22.99" }).click();

  const repairNotice = page.getByText("Savings Sync Needs Attention", { exact: true });
  await expect(repairNotice).toBeVisible();
  const canonicalState = await readAppStorage(page, "renewal-financial-state-v2") as {
    revision: number;
    compatibilityShadowRevision: number;
    renewals: Array<{ id?: string; amount?: number }>;
  };
  expect(canonicalState.renewals.find((renewal) => renewal.id === netflix.id)).toMatchObject({ amount: 22.99 });
  expect(canonicalState.compatibilityShadowRevision).toBeLessThan(canonicalState.revision);

  const legacyRenewals = await readAppStorage(page, "renewals") as Array<{ id?: string; amount?: number }>;
  expect(legacyRenewals.find((renewal) => renewal.id === netflix.id)).toMatchObject({ amount: 19.99 });
  await repairNotice.scrollIntoViewIfNeeded();
  await capture(page, "32-price-update-compatibility-repair-900x900.png");
});

test("retains the tracked-price choice after a relationship save failure", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await prepare(page);
  await openBills(page);
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  const detail = page.getByLabel("Spend history for Netflix");
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function blockedRelationshipWrite(key: string, value: string) {
      if (key.includes("renewal-ledger-links-v1")) throw new Error("Simulated relationship write failure");
      return original.call(this, key, value);
    };
  });

  await detail.getByRole("button", { name: "Keep $19.99" }).click();
  const error = detail.getByRole("alert").filter({ hasText: "Catalyst could not save your price choice. Try again." });
  await expect(error).toBeVisible();
  await expect(detail.getByText("Price Change to Review", { exact: true })).toBeVisible();
  await error.scrollIntoViewIfNeeded();
  await capture(page, "32a-price-keep-save-failure-900x900.png");
});

test("reviews linked, suggested, excluded, removed, and reassigned Ledger charges", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  const mixedStore = {
    ...relationshipStore,
    byRenewalId: {
      ...relationshipStore.byRenewalId,
      [cloudVault.id]: {
        ...relationshipStore.byRenewalId[cloudVault.id],
        merchantKeys: ["cloud_vault"],
        exclusions: [{
          transactionId: "electric-jun",
          fingerprint: "txnfp1_electric_jun",
          state: "excluded",
          origin: "manual",
          updatedAt: SYNCED_AT,
        }],
      },
    },
  };
  await prepare(page, {
    ...baseSeed,
    "plaid-transactions": {
      ...baseSeed["plaid-transactions"],
      data: [...transactions, transaction("cloud-apr", "Cloud Vault", "2026-04-05", 9.99)],
    },
    "renewal-ledger-links-v1": mixedStore,
  });
  await openBills(page);
  await page.getByRole("button", { name: "Expand Cloud Vault details" }).click();
  await page.getByLabel("Spend history for Cloud Vault").getByRole("button", { name: "Review matches" }).click();
  const drawer = page.getByRole("dialog", { name: "Review matches for Cloud Vault" });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByLabel("Match summary")).toContainText("3Linked1Suggested1Excluded");
  await capture(page, "25-review-matches-overview-900x900.png");

  await drawer.getByText(/Excluded activity/).click();
  await expect(drawer.getByText("You excluded this activity from this expense.", { exact: true })).toBeVisible();
  await drawer.locator(".renewal-ledger-drawer__scroll").evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await capture(page, "25a-excluded-match-expanded-900x900.png");

  await drawer.getByRole("button", { name: "Remove all links" }).click();
  const removeDialog = page.getByRole("alertdialog", { name: "Remove every Ledger link from Cloud Vault?" });
  await expect(removeDialog).toBeVisible();
  await capture(page, "26-remove-all-links-confirmation-900x900.png");
  await removeDialog.getByRole("button", { name: "Keep links" }).click();

  await drawer.getByRole("searchbox", { name: "Search posted Ledger charges" }).fill("Netflix");
  const netflixSearchResult = drawer.getByRole("checkbox", { name: /Netflix/ }).first();
  await expect(netflixSearchResult).toBeVisible();
  await netflixSearchResult.evaluate((result) => {
    const scroll = result.closest(".renewal-ledger-drawer__scroll");
    if (!(scroll instanceof HTMLElement)) return;
    scroll.scrollTop += result.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 18;
  });
  await capture(page, "25b-search-another-ledger-charge-900x900.png");
  await netflixSearchResult.check();
  await drawer.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByRole("alertdialog", { name: "Move this entry to Cloud Vault?" })).toBeVisible();
  await capture(page, "27-review-matches-reassignment-900x900.png");
});

test("saves exact links while an unsafe automatic rule stays off", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sourceMismatch = {
    ...cloudVault,
    chargedTo: "Different payment source",
    chargedToId: "different-card",
    linkedCardId: "different-card",
  };
  await prepare(page, {
    ...baseSeed,
    renewals: [netflix, music, sourceMismatch],
  });
  await openBills(page);
  await page.getByRole("button", { name: "Expand Cloud Vault details" }).click();
  await page.getByLabel("Spend history for Cloud Vault").getByRole("button", { name: "Review matches" }).click();

  const drawer = page.getByRole("dialog", { name: "Review matches for Cloud Vault" });
  const automaticSwitch = drawer.getByRole("switch", { name: /Automatically link future charges/ });
  await expect(automaticSwitch).not.toBeChecked();
  await drawer.locator(".renewal-ledger-future__switch").click();
  await expect(drawer.getByText("Automatic matching needs the expense and selected charges to use the same payment source. Exact links can still be saved.")).toBeVisible();

  const saveExactLinks = drawer.getByRole("button", { name: "Save Exact Links" });
  await expect(saveExactLinks).toBeEnabled();
  await saveExactLinks.click();
  await expect(drawer).toHaveCount(0);
  await expect.poll(async () => {
    const store = await readAppStorage(page, "renewal-ledger-links-v1") as {
      byRenewalId?: Record<string, {
        mode?: string;
        futureMatchingApproved?: boolean;
        futureMatching?: { state?: string };
      }>;
    };
    const record = store?.byRenewalId?.[cloudVault.id];
    return [record?.mode, record?.futureMatchingApproved, record?.futureMatching?.state || null];
  }).toEqual(["manual_only", false, null]);
});

test("masks match-level amounts and retains drawer choices after a failed save", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  const mixedStore = {
    ...relationshipStore,
    byRenewalId: {
      ...relationshipStore.byRenewalId,
      [cloudVault.id]: {
        ...relationshipStore.byRenewalId[cloudVault.id],
        merchantKeys: ["cloud_vault"],
        exclusions: [{
          transactionId: "electric-jun",
          fingerprint: "txnfp1_electric_jun",
          state: "excluded",
          origin: "manual",
          updatedAt: SYNCED_AT,
        }],
      },
    },
  };
  await prepare(page, {
    ...baseSeed,
    "plaid-transactions": {
      ...baseSeed["plaid-transactions"],
      data: [...transactions, transaction("cloud-apr", "Cloud Vault", "2026-04-05", 9.99)],
    },
    "renewal-ledger-links-v1": mixedStore,
  });
  await page.getByRole("button", { name: "Enable Privacy Mode" }).click();
  await openBills(page);
  await page.getByRole("button", { name: "Expand Cloud Vault details" }).click();
  await page.getByLabel("Spend history for Cloud Vault").getByRole("button", { name: "Review matches" }).click();
  const drawer = page.getByRole("dialog", { name: "Review matches for Cloud Vault" });
  const suggested = drawer.locator('section[aria-labelledby="suggested-ledger-charges-title"]');
  await suggested.getByRole("checkbox").check();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function blockedRelationshipWrite(key: string, value: string) {
      if (key.includes("renewal-ledger-links-v1")) throw new Error("Simulated relationship write failure");
      return original.call(this, key, value);
    };
  });
  await drawer.getByRole("button", { name: "Save Changes" }).click();
  await expect(drawer.getByText("Catalyst could not save these Ledger links. Your selections are preserved; try again.", { exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Try Saving Again" })).toBeVisible();
  await expect(drawer).toContainText("$••••••");
  await expect(drawer).not.toContainText("$9.99");
  await drawer.locator(".renewal-ledger-drawer__scroll").evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await capture(page, "28-private-review-matches-save-failure-900x900.png");
});

test("shows a loading skeleton while refreshed Ledger data is pending", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  await installLedgerLoadingProbe(page);
  await prepare(page);
  await openBills(page);
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  await expect(page.getByLabel("Spend history for Netflix")).toBeVisible();
  await page.evaluate(() => {
    const scope = globalThis as typeof globalThis & {
      __ledgerLoadingProbe?: { blockedKeys: Set<string>; releases: Array<() => void> };
    };
    const probe = scope.__ledgerLoadingProbe;
    if (!probe) throw new Error("Ledger loading probe is unavailable");
    probe.blockedKeys.add("plaid-transactions");
    window.dispatchEvent(new CustomEvent("catalyst-stored-transactions-updated"));
  });
  const skeleton = page.getByLabel("Loading Ledger tracking");
  try {
    await expect(skeleton).toBeVisible();
    await skeleton.scrollIntoViewIfNeeded();
    await capture(page, "33-ledger-tracking-loading-900x900.png");
  } finally {
    await page.evaluate(() => {
      const scope = globalThis as typeof globalThis & {
        __ledgerLoadingProbe?: { blockedKeys: Set<string>; releases: Array<() => void> };
      };
      const probe = scope.__ledgerLoadingProbe;
      if (!probe) return;
      probe.blockedKeys.clear();
      for (const release of probe.releases.splice(0)) release();
    });
  }
  await expect(skeleton).toBeHidden();
});

test("shows an honest empty structured filter and a cached-offline tracking state", async ({ page }) => {
  await page.setViewportSize({ width: 440, height: 956 });
  const nonCloudTransactions = transactions.filter((row) => !String(row.id).startsWith("cloud-"));
  await prepare(page, {
    ...baseSeed,
    "plaid-transactions": {
      ...baseSeed["plaid-transactions"],
      data: nonCloudTransactions,
    },
  });
  await openBills(page);
  await page.getByRole("button", { name: "Expand Cloud Vault details" }).click();
  await page.getByLabel("Spend history for Cloud Vault").getByRole("button", { name: "Review matches" }).click();
  await page.getByRole("dialog", { name: "Review matches for Cloud Vault" }).getByRole("button", { name: "View in Ledger" }).click();
  await expect(page.getByText("No Linked Charges Available", { exact: true })).toBeVisible();
  await expect(page.getByText("This expense has no available Ledger charges in the current snapshot. Its saved relationship remains intact.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show all transactions" })).toBeVisible();
  await page.getByText(/Cloud Vault Ledger charges/).evaluate((heading) => {
    heading.scrollIntoView({ block: "start" });
  });
  await capture(page, "29-empty-expense-ledger-filter-440x956.png");

  await page.getByRole("tab", { name: "Cashflow", exact: true }).click();
  await page.getByRole("button", { name: "Bills", exact: true }).click();
  await page.getByRole("button", { name: "Expand Netflix details" }).click();
  await page.evaluate(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function blockedLedgerRead(key: string) {
      if (key.includes("plaid-transactions")) throw new Error("Simulated offline Ledger read");
      return original.call(this, key);
    };
    window.dispatchEvent(new CustomEvent("catalyst-stored-transactions-updated"));
  });
  const netflixDetail = page.getByLabel("Spend history for Netflix");
  await expect(netflixDetail.getByText(/Using saved Ledger data · last synced/)).toBeVisible();
  await netflixDetail.getByText(/Using saved Ledger data · last synced/).scrollIntoViewIfNeeded();
  await capture(page, "30-cached-offline-ledger-state-440x956.png");
});
