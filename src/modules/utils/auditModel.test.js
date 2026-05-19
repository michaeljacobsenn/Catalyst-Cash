import { describe, expect, it } from "vitest";

import {
  coerceNextAction,
  formatNextActionText,
  normalizeNextAction,
  summarizeNextActionForExport,
} from "./auditModel.js";

describe("next action model helpers", () => {
  it("coerces legacy flattened next-action strings no worse than normalizeNextAction", () => {
    const legacy = "Route $450 to savings this week";

    expect(coerceNextAction(legacy)).toEqual(normalizeNextAction(legacy));
    expect(coerceNextAction(legacy)).toEqual({
      title: "Next Action.",
      detail: "Route $450 to savings this week.",
      amount: null,
    });
  });

  it("hydrates legacy multiline flattened strings into title, detail, and amount fields", () => {
    expect(coerceNextAction("Fund Roth IRA\nSend $2,175.00 from Checking to Roth IRA\n$2,175.00")).toEqual({
      title: "Fund Roth IRA.",
      detail: "Send $2,175.00 from Checking to Roth IRA.",
      amount: "$2,175.00",
    });
  });

  it("preserves structured next-action fields while normalizing text and amount", () => {
    expect(
      coerceNextAction({
        title: "Fund Roth IRA",
        detail: "Send money from Checking to Roth IRA",
        amount: 2175,
        priority: "required",
        semanticKind: "investment-contribution",
        sourceLabel: "Checking",
        targetLabel: "Roth IRA",
        routeLabel: "Checking to Roth IRA",
        targetKey: "investmentRoth",
        contributionKey: "rothContributedYTD",
        transactional: true,
        dueDate: "2026-05-22",
      })
    ).toEqual({
      title: "Fund Roth IRA.",
      detail: "Send money from Checking to Roth IRA.",
      amount: "$2,175.00",
      priority: "required",
      semanticKind: "investment-contribution",
      sourceLabel: "Checking",
      targetLabel: "Roth IRA",
      routeLabel: "Checking to Roth IRA",
      targetKey: "investmentRoth",
      contributionKey: "rothContributedYTD",
      transactional: true,
      dueDate: "2026-05-22",
    });
  });

  it("formats flattened display and export summaries from the structured object", () => {
    const action = {
      title: "Fund Roth IRA",
      detail: "Send $2,175.00 from Checking to Roth IRA",
      amount: "$2,175.00",
    };

    expect(formatNextActionText(action)).toBe("Fund Roth IRA.\nSend $2,175.00 from Checking to Roth IRA.\n$2,175.00");
    expect(summarizeNextActionForExport(action)).toBe("Fund Roth IRA. | Send $2,175.00 from Checking to Roth IRA. | $2,175.00");
  });
});
