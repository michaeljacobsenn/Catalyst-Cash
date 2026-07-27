import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";

async function readBestCardSource() {
  return readFile("src/modules/tabs/CardWizardTab.tsx", "utf8");
}

async function readGeoSuggestSource() {
  return readFile("src/modules/dashboard/GeoSuggestWidget.tsx", "utf8");
}

async function readBestCardComponentsSource() {
  return readFile("src/modules/tabs/cardWizard/components.tsx", "utf8");
}

async function readBestCardResultSurfaceSource() {
  return readFile("src/modules/tabs/cardWizard/resultSurface.tsx", "utf8");
}

async function readBestCardStylesSource() {
  return readFile("src/modules/tabs/cardWizard/styles.ts", "utf8");
}

function functionBody(source: string, name: string) {
  const start = source.indexOf(`function ${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const nextPlain = source.indexOf("\nfunction ", start + 1);
  const nextExported = source.indexOf("\nexport function ", start + 1);
  const nextCandidates = [nextPlain, nextExported].filter((index) => index > start);
  const next = nextCandidates.length > 0 ? Math.min(...nextCandidates) : -1;
  return source.slice(start, next > start ? next : undefined);
}

describe("Best Card surface structure", () => {
  it("consolidates the result around a percentage HeroMetric and three distinct metric cells", async () => {
    const source = await readBestCardSource();
    const resultSource = await readBestCardResultSurfaceSource();

    expect(source).toContain("<BestCardResultSurface");
    expect(resultSource).toContain("<HeroMetric");
    expect(resultSource).toContain("label={EARNED_NOW_LABEL}");
    expect(resultSource).toContain("value={winnerValueLabel}");
    expect(resultSource).toContain("buildHeroSupport");
    expect(resultSource).toContain("data-best-card-estimated-return-cell");
    expect(resultSource).not.toContain("<StatCard");
    expect(resultSource).toContain("sectionMetricCellStyle");
    expect(resultSource).toContain("Lead over backup");
    expect(resultSource).toContain("{EARNED_NOW_LABEL}");
    expect(resultSource).toContain("Projection Shown Separately");
    expect(resultSource).toContain("Contingent Guidance Modeled");
    expect(resultSource).toContain("signupBonusProjection");
    expect(resultSource).toContain("not earned now");
    expect(resultSource).toContain("Issuer-reported later; not realized until Confirmed received.");
    expect(resultSource).toContain("+${winnerEdge.toFixed(1)} pts");
    expect(resultSource).toContain("per $100 spent, add an amount below for exact dollars.");
    expect(resultSource).not.toContain("Bonus impact");
    expect(resultSource).not.toContain("Bonus included");
    expect(resultSource).not.toContain("signupBonusYield");
    expect(resultSource).toContain("Cap status");
    expect(resultSource).toContain("No caps");
    expect(resultSource).toContain('resolvedCategoryLabel || "Selected category"');
    expect(resultSource).toContain('aria-label="Dismiss best card result"');
    expect(resultSource).not.toContain("Matched to");
    expect(source).toContain("!showDedicatedResult && <form data-best-card-command-area");
    expect(source).toContain("!showDedicatedResult && showValuations");
    expect(resultSource).not.toContain("Effective yield");
    expect(resultSource).not.toContain("Add spend");
    expect(resultSource).not.toContain("Bonus-adjusted value");
    expect(resultSource).not.toContain("winner.effectiveYield * 12");
    expect(source).not.toContain("+${rewardGap} vs backup");
    expect(source).not.toContain("Best card earns");
  });

  it("keeps a BrandMark winner icon and one real card face inside the consolidated result", async () => {
    const componentSource = await readBestCardComponentsSource();
    const resultSource = await readBestCardResultSurfaceSource();

    expect(resultSource).toContain("<BestCardFace");
    expect(resultSource).not.toContain("<CardBrandVisual");
    expect(componentSource).toContain("<BrandMark");
    expect(componentSource).toContain('data-best-card-result-card-face="true"');
    expect(componentSource).toContain('data-card-display-mode="physical"');
    expect(componentSource).toContain('aspectRatio: "3.375 / 2.125"');
    expect(componentSource).toContain('compact ? "min(100%, 160px)" : 220');
    expect(componentSource).toContain("winnerLastFour");
    expect(resultSource).not.toContain("<RewardCardToken");
  });

  it("stacks the card face above the earned-now metric on narrow phones", async () => {
    const resultSource = await readBestCardResultSurfaceSource();
    const pairStart = resultSource.indexOf('gridTemplateColumns: isNarrowPhone ? "minmax(0, 1fr)"');
    const pairEnd = resultSource.indexOf("data-best-card-result-stats", pairStart);
    const pairSource = resultSource.slice(pairStart, pairEnd);

    expect(pairStart).toBeGreaterThanOrEqual(0);
    expect(pairSource.indexOf("<BestCardFace")).toBeLessThan(pairSource.indexOf("<HeroMetric"));
    expect(pairSource).toContain('justifyContent: "center"');
    expect(pairSource).toContain('justifyItems: "center"');
    expect(pairSource).toContain("rowGap: isNarrowPhone ? 14 : 0");
    expect(pairSource).toContain('"220px minmax(0, 210px)"');
    expect(pairSource).toContain('width: "100%", textAlign: "center"');
  });

  it("keeps modernFrameStyle as pass-through and eliminates modernInsetStyle", async () => {
    const source = await readBestCardStylesSource();
    const frameBody = functionBody(source, "modernFrameStyle");

    expect(frameBody).toContain("padding: options.padding");
    expect(frameBody).not.toContain("background:");
    expect(frameBody).not.toContain("boxShadow:");
    expect(source).not.toContain("function modernInsetStyle");
  });

  it("retires first-search education after persisted merchant history exists", async () => {
    const source = await readBestCardSource();
    const message = "Search a merchant or tap a category to see the best card in your wallet";

    expect(source).toContain("loadSearchHistory");
    expect(source).toContain("setHasCompletedMerchantSearch(history.length > 0)");
    expect(source).toContain("setHasCompletedMerchantSearch(true)");
    expect(source).toContain("!hasCompletedMerchantSearch &&");
    expect(source).toContain(message);
  });

  it("keeps catalog verification inline between rules status and point values", async () => {
    const source = await readBestCardSource();
    const headerStart = source.indexOf("{/* Header */}");
    const commandStart = source.indexOf("{/* Search Bar */}", headerStart);
    const headerSource = source.slice(headerStart, commandStart);
    const firstRules = headerSource.indexOf("{runtimeStatus.statusLabel}");
    const firstFreshness = headerSource.indexOf("<CatalogFreshnessPill cards={cards} micro />", firstRules);
    const firstValues = headerSource.indexOf("<PointValuesButton />", firstFreshness);

    expect(firstRules).toBeGreaterThanOrEqual(0);
    expect(firstFreshness).toBeGreaterThan(firstRules);
    expect(firstValues).toBeGreaterThan(firstFreshness);
    expect(headerSource.match(/<CatalogFreshnessPill cards=\{cards\} micro \/>/g)).toHaveLength(2);
    expect(headerSource).not.toContain("runtimeStatus.detailLines.map");
    expect(headerSource).toContain('flexWrap: "nowrap", justifyContent: "flex-start"');

    const quickStart = source.indexOf('data-best-card-quick-picks="true"');
    const quickEnd = source.indexOf("{/* Rewards snapshot", quickStart);
    expect(source.slice(quickStart, quickEnd)).not.toContain("<CatalogFreshnessPill");
  });

  it("structures Quick picks as a canonical Card action-tile section", async () => {
    const source = await readBestCardSource();
    const quickStart = source.indexOf('data-best-card-quick-picks="true"');
    const quickEnd = source.indexOf("{/* Rewards snapshot", quickStart);
    const quickSource = source.slice(quickStart, quickEnd);
    const tileStart = quickSource.indexOf('data-best-card-quick-pick-tile="true"');
    const tileEnd = quickSource.indexOf("{leader.label}", tileStart);
    const tileSource = quickSource.slice(tileStart, tileEnd);

    expect(quickSource).toContain('data-best-card-quick-pick-tile="true"');
    expect(quickSource).toContain("leader.effectiveYield.toFixed(1)");
    expect(quickSource).toContain("leader.winner?.name");
    expect(tileSource).not.toContain("<BrandMark");
    expect(tileSource).toContain("background: `${leader.color}08`");
    expect(tileSource).toContain("boxShadow: \"none\"");
    expect(tileSource).not.toContain("linear-gradient(180deg");
    expect(tileSource).not.toContain("inset 0 1px 0");
    expect(quickSource).toContain("T.font.mono");
  });

  it("uses flat action rows for Rewards snapshot metrics", async () => {
    const source = await readBestCardSource();
    const snapshotStart = source.indexOf('data-best-card-snapshot-stats="true"');
    const snapshotEnd = source.indexOf("Largest opportunity", snapshotStart);
    const snapshotSource = source.slice(snapshotStart, snapshotEnd);

    expect(snapshotSource).toContain("<button");
    expect(source.slice(source.lastIndexOf("<section", snapshotStart), snapshotStart)).toContain("sectionOpenStyle");
    expect(snapshotSource).not.toContain("<StatCard");
    expect(snapshotSource).toContain("metric.label");
    expect(snapshotSource).toContain("metric.value");
    expect(snapshotSource).toContain("metric.detail");
  });

  it("keeps Largest opportunity in a separate flat section after Rewards snapshot", async () => {
    const source = await readBestCardSource();
    const snapshotStart = source.indexOf('data-best-card-rewards-snapshot="true"');
    const largestStart = source.indexOf('data-best-card-largest-opportunity="true"');
    const between = source.slice(snapshotStart, largestStart);

    expect(largestStart).toBeGreaterThan(snapshotStart);
    expect(between).toContain("</section>");
    expect(between).not.toContain('data-best-card-largest-opportunity="true"');
  });

  it("keeps Search Nearby canonical with an inline range row", async () => {
    const source = await readGeoSuggestSource();
    const cardStart = source.indexOf('data-geo-suggest-prominent-card="true"');
    const cardSource = source.slice(cardStart, source.indexOf(");", cardStart));

    expect(source).toContain('data-geo-suggest-range-row="inline"');
    expect(cardSource).not.toContain("T.accent.primary}10)");
    expect(cardSource).not.toContain("T.accent.primary}24");
    expect(cardSource).not.toContain("0 10px 26px");
  });

  it("places Search Nearby under point values and before the primary command", async () => {
    const source = await readBestCardSource();
    const commandStart = source.indexOf('data-best-card-command-area="true"');
    const nearbyStart = source.indexOf("data-best-card-nearby-entry");
    const quickStart = source.indexOf('data-best-card-quick-picks="true"', commandStart);
    const nearbySource = source.slice(nearbyStart, quickStart);

    expect(commandStart).toBeGreaterThanOrEqual(0);
    expect(nearbyStart).toBeGreaterThanOrEqual(0);
    expect(nearbyStart).toBeLessThan(commandStart);
    expect(quickStart).toBeGreaterThan(commandStart);
    expect(nearbySource).toContain('data-best-card-nearby-toggle="true"');
    expect(nearbySource).toContain("Use my location");
    expect(nearbySource).toContain("aria-expanded={nearbySearchExpanded}");
    expect(nearbySource).toContain('data-best-card-nearby-reveal="true"');
    expect(nearbySource).toContain("!nearbySearchExpanded) return null");
    expect(nearbySource).toContain("handleSelectMerchant(merchant, \"nearby\")");
  });

  it("keeps Rewards status and Largest opportunity behind a reveal by default", async () => {
    const source = await readBestCardSource();
    const quickStart = source.indexOf('data-best-card-quick-picks="true"');
    const statusStart = source.indexOf("data-best-card-rewards-status-entry", quickStart);
    const revealStart = source.indexOf('data-best-card-rewards-status-reveal="true"', statusStart);
    const snapshotStart = source.indexOf('data-best-card-rewards-snapshot="true"', statusStart);
    const largestStart = source.indexOf('data-best-card-largest-opportunity="true"', statusStart);
    const statusSource = source.slice(statusStart, largestStart);

    expect(statusStart).toBeGreaterThan(quickStart);
    expect(revealStart).toBeGreaterThan(statusStart);
    expect(snapshotStart).toBeGreaterThan(revealStart);
    expect(largestStart).toBeGreaterThan(revealStart);
    expect(statusSource).toContain('data-best-card-rewards-status-toggle="true"');
    expect(statusSource).toContain("See rewards status");
    expect(statusSource).toContain("aria-expanded={rewardsStatusExpanded}");
    expect(statusSource).toContain("rewardsStatusExpanded &&");
  });

  it("keeps the primary search command ahead of subordinate sections", async () => {
    const source = await readBestCardSource();
    const commandStart = source.indexOf('data-best-card-command-area="true"');
    const nearbyStart = source.indexOf("data-best-card-nearby-entry");
    const quickStart = source.indexOf('data-best-card-quick-picks="true"', commandStart);
    const rewardsStatusStart = source.indexOf("data-best-card-rewards-status-entry", quickStart);

    expect(commandStart).toBeGreaterThanOrEqual(0);
    expect(nearbyStart).toBeGreaterThanOrEqual(0);
    expect(nearbyStart).toBeLessThan(commandStart);
    expect(quickStart).toBeGreaterThan(commandStart);
    expect(rewardsStatusStart).toBeGreaterThan(quickStart);
  });

  it("uses canonical runner rows and ProBanner gating instead of a blurred teaser", async () => {
    const source = await readBestCardSource();

    expect(source).toContain("<LazyProBanner");
    expect(source).toContain('data-best-card-runners-gate="true"');
    expect(source).toContain('data-best-card-runners-list="true"');
    expect(source).toContain('data-best-card-runner-row="true"');
    expect(source).not.toContain('filter: "blur');
    expect(source).not.toContain("Unlock All Rankers");
  });

  it("keeps tracked offers visible but excludes them from automatic Best Card ranking", async () => {
    const source = await readBestCardSource();
    const offersStart = source.indexOf("const trackedActiveOffers = useMemo");
    const offersEnd = source.indexOf("\n\n  useEffect", offersStart);
    const rankingStart = source.indexOf("const recommendations = useMemo", offersEnd);
    const rankingEnd = source.indexOf("const dollarReturn", rankingStart);

    expect(source.slice(offersStart, offersEnd)).toContain("hydrateRewardOffersWithTransactions(activeOffers, rewardTransactions");
    expect(source.slice(offersStart, offersEnd)).not.toContain("FREE_REWARD_OFFER_LIMIT");
    expect(source.slice(offersStart, offersEnd)).not.toContain(".slice(");
    const rankingSource = source.slice(rankingStart, rankingEnd);
    expect(rankingSource).toContain("Automatic Best Card guidance is base-receipt only");
    expect(rankingSource).toContain("rewardOffer: null");
    expect(rankingSource).toContain("rewardOfferValue: 0");
    expect(rankingSource).not.toContain("getBestRewardOfferBoost");
  });

  it("keeps Start New Search in a results footer action row", async () => {
    const source = await readBestCardSource();
    const footerStart = source.indexOf('data-best-card-results-footer="true"');
    const footerSource = source.slice(footerStart, source.indexOf("</button>", footerStart));

    expect(footerSource).toContain("Start New Search");
    expect(footerSource).toContain('setQuery("")');
    expect(footerSource).toContain("setResolvedCategory(null)");
    expect(footerSource).toContain("setSpendAmount(\"\")");
  });

  it("keeps all hooks before the Best Card-only empty-wallet return", async () => {
    const source = await readBestCardSource();
    const emptyWalletReturn = source.indexOf("if (activeCreditCards.length === 0 && !rewardsTrackerOnly)");
    const rewardsSummaryHook = source.indexOf("const rewardsOperationalSummary = useMemo");

    expect(rewardsSummaryHook).toBeGreaterThanOrEqual(0);
    expect(emptyWalletReturn).toBeGreaterThan(rewardsSummaryHook);
    expect(source.slice(emptyWalletReturn)).not.toContain("useMemo(");
  });

  it("caps visible recent Best Card searches to the last two", async () => {
    const source = await readBestCardSource();

    expect(source).toContain("searchHistory.slice(0, 2)");
    expect(source).not.toContain("searchHistory.slice(0, 4)");
  });

  it("keeps the compact Pro banner for empty Best Card while Rewards bypasses the empty return", async () => {
    const source = await readBestCardSource();
    const emptyWalletStart = source.indexOf("if (activeCreditCards.length === 0 && !rewardsTrackerOnly)");
    const emptyWalletEnd = source.indexOf("const runnersToShow", emptyWalletStart);
    const emptyWalletSource = source.slice(emptyWalletStart, emptyWalletEnd);

    expect(emptyWalletStart).toBeGreaterThanOrEqual(0);
    expect(emptyWalletSource).toContain('data-best-card-empty-pro-banner="compact"');
    expect(emptyWalletSource).not.toContain("data-rewards-empty-pro-banner");
    expect(emptyWalletSource).toContain("<LazyProBanner compact");
    expect(emptyWalletSource).toContain('glowTone="purple"');
    expect(emptyWalletSource).toContain("iconFrame={false}");
    expect(source.indexOf("<RewardsTrackerHeader", emptyWalletEnd)).toBeGreaterThan(emptyWalletEnd);
  });
});
