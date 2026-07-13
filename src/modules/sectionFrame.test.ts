import { describe, expect, it } from "vitest";

import { T } from "./constants.js";
import {
  SECTION_ROW_MIN_HEIGHT,
  SECTION_ROW_PADDING_BLOCK,
  sectionListRowStyle,
  sectionOpenStyle,
  sectionMetricCellStyle,
  sectionRowRhythmStyle,
} from "./sectionFrame.js";
import {
  rewardsMetricCellStyle,
  rewardsOpenSectionStyle,
} from "./tabs/rewardsSectionFrame.js";

describe("section frame helpers", () => {
  it("centers opt-in list rows with one shared vertical rhythm", () => {
    expect(sectionRowRhythmStyle()).toMatchObject({
      minHeight: SECTION_ROW_MIN_HEIGHT,
      padding: `${SECTION_ROW_PADDING_BLOCK}px 0px`,
      display: "grid",
      alignContent: "center",
      boxSizing: "border-box",
    });
    expect(sectionListRowStyle()).toMatchObject({
      minHeight: SECTION_ROW_MIN_HEIGHT,
      padding: "12px 0px",
      alignContent: "center",
    });
  });

  it("uses the stronger divider alpha for purple open sections", () => {
    expect(sectionOpenStyle(T.status.purple).borderTop).toBe(`1px solid ${T.status.purple}52`);
    expect(sectionOpenStyle(T.accent.primary).borderTop).toBe(`1px solid ${T.accent.primary}52`);
  });

  it("uses the standard divider alpha for non-purple open sections", () => {
    expect(sectionOpenStyle(T.status.green).borderTop).toBe(`1px solid ${T.status.green}32`);
  });

  it("keeps rewards aliases wired to the shared helpers", () => {
    expect(rewardsOpenSectionStyle(T.status.purple)).toEqual(sectionOpenStyle(T.status.purple));
    expect(rewardsMetricCellStyle(T.status.green)).toEqual(sectionMetricCellStyle(T.status.green));
  });
});
