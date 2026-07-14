import { describe, expect, it } from "vitest";

import { T } from "../constants.js";
import { VAULT_PAGE_GUTTER, VAULT_ROW_LEFT, vaultBalanceTone, vaultCreditHeaderAccent, vaultDebtHeaderAccent, vaultHeaderRowStyle, vaultInstitutionBannerStyle, vaultInstitutionGroupStyle, vaultSectionFrameStyle, vaultTitleMetaTokenStyle } from "./vaultHeaderStyles.js";

describe("vaultHeaderStyles", () => {
  it("extends category frames through the shared page gutter", () => {
    expect(VAULT_PAGE_GUTTER).toContain("clamp(");
    expect(vaultSectionFrameStyle().marginInline).toBe(`calc(-1 * ${VAULT_PAGE_GUTTER})`);
    expect(vaultSectionFrameStyle().marginBottom).toBe(0);
    expect(vaultSectionFrameStyle().borderTop).toBe(`1px solid ${T.border.default}`);
    expect(vaultSectionFrameStyle().borderBottom).toBeUndefined();
  });

  it("uses the shared centered row rhythm for Vault category headers", () => {
    expect(vaultHeaderRowStyle(T.status.green, true)).toMatchObject({
      minHeight: 56,
      padding: `10px ${VAULT_ROW_LEFT}px`,
      alignContent: "center",
      alignItems: "center",
    });
  });

  it("uses one friendly portfolio accent for card and debt section headers", () => {
    expect(vaultCreditHeaderAccent()).toBe(T.accent.portfolioCredit);
    expect(vaultDebtHeaderAccent()).toBe(vaultCreditHeaderAccent());
    expect(vaultDebtHeaderAccent()).not.toBe(T.status.red);
  });

  it("reserves the debt tone for balances actually owed", () => {
    const debtTone = "#ff4d4d";
    expect(vaultBalanceTone(120.5, debtTone)).toBe(debtTone);
    expect(vaultBalanceTone(0, debtTone)).toBe(T.text.muted);
    expect(vaultBalanceTone(0.004, debtTone)).toBe(T.text.muted);
    expect(vaultBalanceTone(-35, debtTone)).toBe(T.accent.emerald);
  });

  it("wraps each institution group in one accent-railed container", () => {
    const accent = "#a78bfa";
    const group = vaultInstitutionGroupStyle(accent);
    expect(group.borderLeft).toBe(`3px solid ${accent}8C`);
    expect(group.border).toBe(`1px solid ${accent}1F`);
    expect(group.borderRadius).toBe(10);
    // Inset from the full-bleed rows so banner AND child rows sit inside the
    // same container — that shared edge is what makes rows read as children.
    expect(group.marginInline).toBe(10);
    // The rounded corners must clip the tinted banner band.
    expect(group.overflow).toBe("hidden");
  });

  it("renders institution banners as the group's header band", () => {
    const accent = "#a78bfa";
    const collapsed = vaultInstitutionBannerStyle(accent);
    // The container owns the border and radius; the banner is flush inside it.
    expect(collapsed.borderBottom).toBe("none");
    expect(collapsed.borderRadius).toBeUndefined();
    expect(collapsed.marginInline).toBeUndefined();
    const expanded = vaultInstitutionBannerStyle(accent, { expanded: true });
    expect(expanded.borderBottom).toBe(`1px solid ${accent}1F`);
    // Inherits the entity-row grid so banner content stays aligned with rows.
    expect(expanded.display).toBe("grid");
    expect(expanded.minHeight).toBe(46);
  });

  it("keeps sync meta tokens quiet unless the sync is stale", () => {
    expect(vaultTitleMetaTokenStyle("Sync 07/09", 1, false)).toMatchObject({ color: T.text.muted, opacity: 0.82 });
    expect(vaultTitleMetaTokenStyle("Synced", 1, true)).toMatchObject({ color: T.status.amber, opacity: 0.95 });
    expect(vaultTitleMetaTokenStyle("Planned $50.00", 2, false)).toMatchObject({ color: T.accent.emerald, opacity: 0.95 });
    expect(vaultTitleMetaTokenStyle("Checking", 0, false)).toMatchObject({ color: T.text.secondary, opacity: 0.9 });
    expect(vaultTitleMetaTokenStyle("2.1% APY", 1, false)).toMatchObject({ color: T.text.muted, opacity: 0.82 });
  });
});
