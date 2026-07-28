import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

async function readText(path: string) {
  return readFile(path, "utf8");
}

function sliceBetween(source: string, startNeedle: string, endNeedle: string) {
  const start = source.indexOf(startNeedle);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endNeedle, start + startNeedle.length);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

// Device QA (build 71): the Value Proof and Potential Opportunities sections
// blinked on Home because foreground rehydrates re-published unchanged state
// with new identities, flipping the data hooks back to loading and unmounting
// both sections until the async reload landed.
describe("Home surface stability", () => {
  it("value proof and potential opportunities hooks refresh without re-entering loading", async () => {
    const valueProofSource = await readText("src/modules/valueProof/useValueProof.ts");
    const opportunitiesSource = await readText("src/modules/potentialOpportunities/usePotentialOpportunities.ts");

    expect(valueProofSource).toContain("const hasLoadedRef = useRef(false)");
    expect(valueProofSource).toContain("if (!hasLoadedRef.current) setState");
    expect(valueProofSource).not.toMatch(/^\s*setState\(\(previous\) => \(\{ \.\.\.previous, loading: true \}\)\);/m);

    expect(opportunitiesSource).toContain("const hasLoadedSourcesRef = useRef(false)");
    expect(opportunitiesSource).toContain("if (!hasLoadedSourcesRef.current) setSourceReady(false)");
    expect(opportunitiesSource).not.toMatch(/^\s*setSourceReady\(false\);/m);
    expect(opportunitiesSource).toContain("loading: !sourceReady || !preferencesReady");
  });

  it("audit rehydrate does not blank current/history before the async reload lands", async () => {
    const auditSource = await readText("src/modules/contexts/AuditContext.tsx");
    const rehydrateSource = sliceBetween(auditSource, "const rehydrateAudit = useCallback", "const [hist, moves, cur");

    expect(rehydrateSource).not.toContain("setCurrent(null)");
    expect(rehydrateSource).not.toContain("setHistory([])");
    expect(rehydrateSource).not.toContain("setMoveChecks({})");
    expect(auditSource).toContain('import { keepIdentityIfEqual } from "./stateIdentity.js"');
  });

  it("portfolio and settings rehydrates preserve state identity when content is unchanged", async () => {
    const portfolioSource = await readText("src/modules/contexts/PortfolioContext.tsx");
    const settingsSource = await readText("src/modules/contexts/SettingsContext.tsx");

    expect(portfolioSource).toContain('import { keepIdentityIfEqual } from "./stateIdentity.js"');
    expect(portfolioSource).toContain("keepIdentityIfEqual(renewalsRef.current, activeRenewals)");
    expect(portfolioSource).toContain("keepIdentityIfEqual(cardsRef.current, normalizedHydratedCards)");
    expect(portfolioSource).toContain("keepIdentityIfEqual(cardsRef.current, normalizedFinalCards)");
    expect(settingsSource).toContain("if (JSON.stringify(state) === JSON.stringify(next)) return state");
  });

  it("context providers publish memoized values", async () => {
    const providers = [
      "src/modules/contexts/SettingsContext.tsx",
      "src/modules/contexts/PortfolioContext.tsx",
      "src/modules/contexts/AuditContext.tsx",
      "src/modules/contexts/NavigationContext.tsx",
      "src/modules/contexts/SecurityContext.tsx",
      "src/modules/contexts/BudgetContext.tsx",
      "src/modules/contexts/OverlayContext.tsx",
    ];
    for (const path of providers) {
      const source = await readText(path);
      expect(source, `${path} should memoize its provider value`).toMatch(/=\s*useMemo[<(]/);
    }
  });

  it("potential opportunities amber emphasis lives in the border, not a background wash", async () => {
    const surfaceSource = await readText("src/modules/potentialOpportunities/PotentialOpportunitiesSurface.tsx");
    const sectionSource = sliceBetween(surfaceSource, 'data-potential-opportunities="true"', "</section>");

    expect(sectionSource).toContain('border: "1px solid rgba(245, 158, 11, 0.38)"');
    expect(sectionSource).toContain("borderRadius: T.radius.sm");
    expect(sectionSource).not.toContain('background: "rgba(245, 158, 11, 0.06)"');
    expect(sectionSource).not.toContain("boxShadow: T.shadow");
  });

  it("normal Home wires the complete opportunity undo and restored-focus lifecycle", async () => {
    const dashboardSource = await readText("src/modules/tabs/DashboardTab.tsx");
    const surfaceProps = sliceBetween(
      dashboardSource,
      "<PotentialOpportunitiesSurface",
      "/>"
    );

    expect(dashboardSource).toContain("Boolean(potentialOpportunities.recentlyNotRelevantItem)");
    expect(surfaceProps).toContain("recentlyNotRelevantItem={potentialOpportunities.recentlyNotRelevantItem}");
    expect(surfaceProps).toContain("onUndoNotRelevant={potentialOpportunities.restoreNotRelevantOpportunity}");
    expect(surfaceProps).toContain("onRestoredOpportunityConsumed={potentialOpportunities.consumeRestoredOpportunityPin}");
  });
});
