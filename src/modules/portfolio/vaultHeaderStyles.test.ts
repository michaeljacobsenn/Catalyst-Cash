import { describe, expect, it } from "vitest";

import { VAULT_PAGE_GUTTER, vaultSectionFrameStyle } from "./vaultHeaderStyles.js";

describe("vaultHeaderStyles", () => {
  it("extends category frames through the shared page gutter", () => {
    expect(VAULT_PAGE_GUTTER).toContain("clamp(");
    expect(vaultSectionFrameStyle().marginInline).toBe(`calc(-1 * ${VAULT_PAGE_GUTTER})`);
  });
});
