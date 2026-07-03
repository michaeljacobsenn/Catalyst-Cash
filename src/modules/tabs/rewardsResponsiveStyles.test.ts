import { describe, expect, it } from "vitest";

import {
  rewardsCatalogNoteTextStyle,
  rewardsCatalogRowHeaderStyle,
  rewardsHorizontalRailStyle,
  rewardsResponsiveBrowseStyle,
  rewardsResponsivePanelStyle,
} from "./rewardsResponsiveStyles.js";

describe("rewards responsive styles", () => {
  it("contains panels and browse content inside the viewport", () => {
    expect(rewardsResponsivePanelStyle).toMatchObject({
      width: "100%",
      minWidth: 0,
      maxWidth: "100%",
      overflow: "hidden",
    });
    expect(rewardsResponsiveBrowseStyle).toMatchObject({
      minWidth: 0,
      maxWidth: "100%",
      overflow: "hidden",
    });
  });

  it("lets catalog copy shrink while keeping actions visible", () => {
    expect(rewardsCatalogRowHeaderStyle.gridTemplateColumns).toBe("minmax(0, 1fr) auto");
    expect(rewardsCatalogNoteTextStyle.overflowWrap).toBe("anywhere");
    expect(rewardsHorizontalRailStyle).toMatchObject({
      minWidth: 0,
      maxWidth: "100%",
      overflowX: "auto",
    });
  });
});
