import { expect, test, type Page } from "@playwright/test";

import { CORE_JOURNEY_SEED, mockBaseApi, seedStorage } from "./helpers/appHarness";

const REWARDS_KEYS = {
  "cw-signup-bonuses": [],
  "cw-active-offers": [],
  "cw-card-incentives": [],
  "loyalty-programs": [],
  "plaid-transactions": [],
};

const PRO_STATE = {
  tier: "pro",
  isLifetime: true,
  expiresAt: null,
};

const FREE_STATE = {
  tier: "free",
  isLifetime: false,
  expiresAt: null,
};

const MATCHED_CARDS = [
  {
    id: "rewards-freedom",
    type: "credit",
    institution: "Chase",
    issuer: "Chase",
    network: "Visa",
    name: "Freedom Unlimited",
    nickname: "Freedom",
    lastFour: "1234",
    limit: 12000,
    balance: 0,
    apr: 24.99,
  },
  {
    id: "rewards-reserve",
    type: "credit",
    institution: "Chase",
    issuer: "Chase",
    network: "Visa",
    name: "Chase Sapphire Reserve",
    nickname: "Reserve",
    lastFour: "5678",
    limit: 24000,
    balance: 0,
    apr: 24.99,
  },
];

async function openRewards(page: Page) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Portfolio" }).click();
  await expect(page.getByRole("button", { name: "Best Card", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Rewards", exact: true }).click();
  await expect(page.locator('[data-rewards-tracker-stage="true"]')).toBeVisible();
}

async function openChooser(page: Page) {
  await page.locator('[data-rewards-action-launcher="true"]').click();
  const chooser = page.getByRole("dialog", { name: "Add or browse rewards" });
  await expect(chooser).toBeVisible();
  await expect(chooser.getByText("What Do You Want to Track?", { exact: true })).toBeVisible();
  return chooser;
}

test.describe("Rewards universal category flow", () => {
  test.beforeEach(async ({ page }) => {
    await mockBaseApi(page, "live");
  });

  test("uses four categories and keeps Pro offer browsing in its own card-filtered popup", async ({ page }) => {
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      ...REWARDS_KEYS,
      "subscription-state": PRO_STATE,
      "card-portfolio": MATCHED_CARDS,
    });

    await openRewards(page);

    await expect(page.locator('[data-rewards-wallet-empty-state="true"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: "Build Your Rewards Wallet", exact: true })).toBeVisible();
    await expect(page.locator('[data-rewards-tracker-header="true"]')).toHaveCount(0);
    await expect(page.locator("[data-rewards-tracker-section-header]")).toHaveCount(0);

    const chooser = await openChooser(page);
    await expect(chooser.locator("[data-rewards-category-choice]")).toHaveCount(4);
    await expect
      .poll(() =>
        chooser.locator("[data-rewards-category-choice]").evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute("data-rewards-category-choice")),
        ),
      )
      .toEqual(["bonus", "offer", "incentive", "points"]);
    await expect(chooser.getByText(/^Browse bonuses$/i)).toHaveCount(0);

    await chooser.locator('[data-rewards-category-choice="offer"]').click();
    const offerBrowser = page.getByRole("dialog", { name: "Browse Offers" });
    await expect(offerBrowser).toBeVisible();
    await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(1);
    await expect(offerBrowser.getByLabel("Browse Offers entry path")).toHaveValue("browse");
    await expect(offerBrowser.locator('[data-rewards-add-manually="true"]')).toHaveCount(0);
    await expect(offerBrowser.locator('[data-rewards-offer-browse="catalog"]')).toBeVisible();
    await expect(
      page.locator(
        '[data-rewards-section-content="activated-offers"] [data-rewards-offer-browse="catalog"]',
      ),
    ).toHaveCount(0);

    await offerBrowser.getByRole("button", { name: "Back to reward categories" }).click();
    await expect(chooser).toBeVisible();
    await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(1);
    await chooser.locator('[data-rewards-category-choice="offer"]').click();
    await expect(offerBrowser).toBeVisible();

    const cardFilter = offerBrowser.getByLabel("Filter public offers by card");
    await expect(cardFilter).toHaveValue("all");
    await cardFilter.selectOption("rewards-reserve");
    await expect(cardFilter).toHaveValue("rewards-reserve");

    const rows = offerBrowser.locator('[data-rewards-list-row="catalog-offer"]');
    await expect(rows.first()).toBeVisible();
    await expect
      .poll(async () => {
        const labels = await rows.allTextContents();
        return (
          labels.length > 0 &&
          labels.every((label) => label.includes("Reserve")) &&
          labels.every((label) => !label.includes("Freedom"))
        );
      })
      .toBe(true);

    await rows.first().getByRole("button", { name: /^Track / }).click();
    await expect(offerBrowser).toBeHidden();
    await expect(
      page.locator('[data-rewards-tracker-section-header="activated-offers"]'),
    ).toBeVisible();
    await expect(page.locator('[data-rewards-wallet-empty-state="true"]')).toHaveCount(0);
    await expect(page.locator('[data-rewards-tracker-header="true"]')).toBeVisible();
    await expect(page.locator("[data-rewards-tracker-section-header]")).toHaveCount(1);
  });

  test("keeps every manual route available on Free while all three browsers stay Pro", async ({ page }) => {
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      ...REWARDS_KEYS,
      "subscription-state": FREE_STATE,
      "card-portfolio": MATCHED_CARDS,
    });

    await openRewards(page);

    const browseCategories = [
      { target: "bonus", dialog: "Browse Bonuses", catalog: '[data-rewards-bonus-browse="catalog"]' },
      { target: "offer", dialog: "Browse Offers", catalog: '[data-rewards-offer-browse="catalog"]' },
      { target: "incentive", dialog: "Browse Incentives", catalog: "[data-card-incentive-browse]" },
    ] as const;

    for (const category of browseCategories) {
      const chooser = await openChooser(page);
      await chooser.locator(`[data-rewards-category-choice="${category.target}"]`).click();
      const browser = page.getByRole("dialog", { name: category.dialog });
      await expect(browser.locator('[data-rewards-browse-pro-gate="true"]')).toBeVisible();
      await expect(browser.locator(category.catalog)).toHaveCount(0);
      await expect(browser.getByLabel(`${category.dialog} entry path`)).toHaveValue("browse");
      await expect(browser.locator('[data-rewards-add-manually="true"]')).toHaveCount(0);
      await browser.getByRole("button", { name: "Back to reward categories" }).click();
      const returnedChooser = page.getByRole("dialog", { name: "Add or browse rewards" });
      await expect(returnedChooser).toBeVisible();
      await returnedChooser.getByRole("button", { name: "Close rewards editor" }).click();
    }

    let chooser = await openChooser(page);
    await chooser.locator('[data-rewards-category-choice="offer"]').click();
    let browser = page.getByRole("dialog", { name: "Browse Offers" });
    await browser.locator('[data-rewards-entry-path-select="true"]').selectOption("manual");
    await expect(page.getByRole("dialog", { name: "Add activated offer" })).toBeVisible();
    await expect(page.getByLabel("Offer merchant")).toBeVisible();
    await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Back to browse offers" }).click();
    await expect(browser).toBeVisible();
    await browser.getByRole("button", { name: "Back to reward categories" }).click();

    chooser = page.getByRole("dialog", { name: "Add or browse rewards" });
    await chooser.locator('[data-rewards-category-choice="points"]').click();
    await expect(page.getByRole("dialog", { name: "Add loyalty balance" })).toBeVisible();
    await expect(page.locator('[data-loyalty-program-form="true"]')).toBeVisible();
    await page.getByRole("button", { name: "Back to reward categories" }).click();

    chooser = page.getByRole("dialog", { name: "Add or browse rewards" });
    await chooser.locator('[data-rewards-category-choice="incentive"]').click();
    browser = page.getByRole("dialog", { name: "Browse Incentives" });
    await browser.locator('[data-rewards-entry-path-select="true"]').selectOption("manual");
    await expect(page.getByRole("dialog", { name: "Add card incentive" })).toBeVisible();
    await page.getByRole("button", { name: "Back to browse incentives" }).click();
    await expect(browser).toBeVisible();
    await browser.getByRole("button", { name: "Back to reward categories" }).click();

    chooser = page.getByRole("dialog", { name: "Add or browse rewards" });
    await chooser.locator('[data-rewards-category-choice="bonus"]').click();
    browser = page.getByRole("dialog", { name: "Browse Bonuses" });
    await browser.locator('[data-rewards-entry-path-select="true"]').selectOption("manual");
    await expect(page.getByRole("dialog", { name: "Add Welcome Bonus" })).toBeVisible();
    await page.getByRole("button", { name: "Back to browse bonuses" }).click();
    await expect(browser).toBeVisible();
    await browser.getByRole("button", { name: "See Pro", exact: true }).click();
    await expect(page.getByText("Pro unlocks capacity, depth, and continuity")).toBeVisible();
  });

  test("stays actionable with no cards or tracked rewards", async ({ page }) => {
    await seedStorage(page, {
      ...CORE_JOURNEY_SEED,
      ...REWARDS_KEYS,
      "subscription-state": FREE_STATE,
      "card-portfolio": [],
    });

    await openRewards(page);

    await expect(page.locator('[data-rewards-wallet-empty-state="true"]')).toBeVisible();
    await expect(page.getByRole("heading", { name: "Build Your Rewards Wallet", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add a Card", exact: true })).toBeVisible();

    for (const sectionId of [
      "welcome-bonuses",
      "activated-offers",
      "loyalty-balances",
      "card-incentives",
      "rewards-history",
    ]) {
      await expect(
        page.locator(`[data-rewards-tracker-section-header="${sectionId}"]`),
      ).toHaveCount(0);
    }

    const chooser = await openChooser(page);
    await expect(chooser.locator('[data-rewards-category-choice="bonus"]')).toBeDisabled();
    await expect(chooser.locator('[data-rewards-category-choice="incentive"]')).toBeDisabled();
    await expect(chooser.locator('[data-rewards-category-choice="offer"]')).toBeEnabled();
    await expect(chooser.locator('[data-rewards-category-choice="points"]')).toBeEnabled();

    await chooser.locator('[data-rewards-category-choice="points"]').click();
    await expect(page.getByRole("dialog", { name: "Add loyalty balance" })).toBeVisible();
    await page.getByRole("button", { name: "Close rewards editor" }).click();

    let nextChooser = await openChooser(page);
    await nextChooser.locator('[data-rewards-category-choice="offer"]').click();
    const offerBrowser = page.getByRole("dialog", { name: "Browse Offers" });
    await expect(offerBrowser.locator('[data-rewards-browse-pro-gate="true"]')).toBeVisible();
    await offerBrowser.getByLabel("Browse Offers entry path").selectOption("manual");
    await expect(page.getByRole("dialog", { name: "Add activated offer" })).toBeVisible();
    await expect(page.getByLabel("Offer merchant")).toBeVisible();
    await page.getByRole("button", { name: "Close rewards editor" }).click();

    nextChooser = await openChooser(page);
    await nextChooser.getByRole("button", { name: "Add Card", exact: true }).click();
    await expect(page.getByRole("button", { name: "Credit Card", exact: true })).toBeVisible();
  });
});
