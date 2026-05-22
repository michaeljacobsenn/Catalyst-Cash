import { describe, expect, it } from "vitest";

import { T } from "./constants.js";
import {
  sectionOpenStyle,
  sectionMetricCellStyle,
} from "./sectionFrame.js";
import {
  rewardsMetricCellStyle,
  rewardsOpenSectionStyle,
} from "./tabs/rewardsSectionFrame.js";

describe("section frame helpers", () => {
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
