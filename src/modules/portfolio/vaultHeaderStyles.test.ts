import { describe, expect, it } from "vitest";

import { T } from "../constants.js";
import { VAULT_PAGE_GUTTER, vaultBalanceTone, vaultInstitutionBannerStyle, vaultSectionFrameStyle, vaultTitleMetaTokenStyle } from "./vaultHeaderStyles.js";

describe("vaultHeaderStyles", () => {
  it("extends category frames through the shared page gutter", () => {
    expect(VAULT_PAGE_GUTTER).toContain("clamp(");
    expect(vaultSectionFrameStyle().marginInline).toBe(`calc(-1 * ${VAULT_PAGE_GUTTER})`);
  });

  it("reserves the debt tone for balances actually owed", () => {
    const debtTone = "#ff4d4d";
    expect(vaultBalanceTone(120.5, debtTone)).toBe(debtTone);
    expect(vaultBalanceTone(0, debtTone)).toBe(T.text.muted);
    expect(vaultBalanceTone(0.004, debtTone)).toBe(T.text.muted);
    expect(vaultBalanceTone(-35, debtTone)).toBe(T.accent.emerald);
  });

  it("marks institution banners with an accent bar and a left-anchored wash", () => {
    const accent = "#a78bfa";
    const banner = vaultInstitutionBannerStyle(accent);
    expect(banner.boxShadow).toBe(`inset 3px 0 0 ${accent}8C`);
    expect(banner.background).toContain("linear-gradient(90deg");
    expect(banner.background).toContain("transparent");
    // Inherits the entity-row grid so banner content stays aligned with rows.
    expect(banner.display).toBe("grid");
    expect(banner.minHeight).toBe(46);
  });

  it("keeps sync meta tokens quiet unless the sync is stale", () => {
    expect(vaultTitleMetaTokenStyle("Sync 07/09", 1, false)).toMatchObject({ color: T.text.muted, opacity: 0.82 });
    expect(vaultTitleMetaTokenStyle("Synced", 1, true)).toMatchObject({ color: T.status.amber, opacity: 0.95 });
    expect(vaultTitleMetaTokenStyle("Planned $50.00", 2, false)).toMatchObject({ color: T.accent.emerald, opacity: 0.95 });
    expect(vaultTitleMetaTokenStyle("Checking", 0, false)).toMatchObject({ color: T.text.secondary, opacity: 0.9 });
    expect(vaultTitleMetaTokenStyle("2.1% APY", 1, false)).toMatchObject({ color: T.text.muted, opacity: 0.82 });
  });
});
