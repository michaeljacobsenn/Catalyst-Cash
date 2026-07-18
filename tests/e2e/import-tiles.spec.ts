import { expect, test } from "@playwright/test";
import { openImportFromWelcome, seedStorage } from "./helpers/appHarness";

// Regression guard for setup-wizard import-tile alignment (fixed in 898c2fb2).
// Measures the rendered geometry of the two Import Data tiles and captures
// a screenshot for eyeball review.

test("import tiles render aligned with matched icon geometry", async ({ page }) => {
  await seedStorage(page, {});
  await page.goto("/");
  await openImportFromWelcome(page);

  const restore = page.getByText("Restore from Backup", { exact: true }).locator("xpath=ancestor::button[1]");
  const spreadsheet = page.getByText("Import Spreadsheet", { exact: true }).locator("xpath=ancestor::button[1]");
  await expect(restore).toBeVisible();
  await expect(spreadsheet).toBeVisible();

  // Entrance transitions run for ~200ms; poll until both icons' geometry is
  // stable across consecutive reads so we measure the settled layout.
  const iconOf = (tile: typeof restore) => tile.locator("svg").first();
  let previous = "";
  await expect(async () => {
    const current = JSON.stringify([
      await iconOf(restore).boundingBox(),
      await iconOf(spreadsheet).boundingBox(),
    ]);
    const stable = current === previous;
    previous = current;
    expect(stable).toBe(true);
  }).toPass({ intervals: [250, 250, 250, 500], timeout: 10000 });

  const restoreBox = await restore.boundingBox();
  const spreadsheetBox = await spreadsheet.boundingBox();
  const restoreIcon = await restore.locator("svg").first().boundingBox();
  const spreadsheetIcon = await spreadsheet.locator("svg").first().boundingBox();
  const restoreTitle = await page.getByText("Restore from Backup", { exact: true }).boundingBox();
  const spreadsheetTitle = await page.getByText("Import Spreadsheet", { exact: true }).boundingBox();

  console.log("TILE  restore   ", JSON.stringify(restoreBox));
  console.log("TILE  spreadsheet", JSON.stringify(spreadsheetBox));
  console.log("ICON  restore   ", JSON.stringify(restoreIcon));
  console.log("ICON  spreadsheet", JSON.stringify(spreadsheetIcon));
  console.log("TITLE restore   ", JSON.stringify(restoreTitle));
  console.log("TITLE spreadsheet", JSON.stringify(spreadsheetTitle));

  // Same left edge, same width, icons at identical x with identical size,
  // titles starting at identical x — the measurable definition of "aligned".
  expect(Math.abs((restoreBox?.x ?? 0) - (spreadsheetBox?.x ?? 1))).toBeLessThanOrEqual(0.5);
  expect(Math.abs((restoreBox?.width ?? 0) - (spreadsheetBox?.width ?? 1))).toBeLessThanOrEqual(0.5);
  expect(Math.abs((restoreIcon?.x ?? 0) - (spreadsheetIcon?.x ?? 1))).toBeLessThanOrEqual(0.5);
  expect(Math.abs((restoreIcon?.width ?? 0) - (spreadsheetIcon?.width ?? 1))).toBeLessThanOrEqual(0.5);
  expect(Math.abs((restoreIcon?.height ?? 0) - (spreadsheetIcon?.height ?? 1))).toBeLessThanOrEqual(0.5);
  expect(Math.abs((restoreTitle?.x ?? 0) - (spreadsheetTitle?.x ?? 1))).toBeLessThanOrEqual(0.5);

  const section = restore.locator("xpath=ancestor::*[3]");
  await section.screenshot({ path: "test-results/import-tiles.png" });
});
