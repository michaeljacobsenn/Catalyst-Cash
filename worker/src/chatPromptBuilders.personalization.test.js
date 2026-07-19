import { describe, expect, it } from "vitest";

import { getChatSystemPrompt } from "./chatPromptBuilders.js";

function getPromptForFinancialBrief(financialBrief) {
  return getChatSystemPrompt(
    null,
    {},
    [],
    [],
    [],
    null,
    "",
    null,
    null,
    "openai",
    "",
    [],
    null,
    null,
    financialBrief,
    "What should I focus on right now?"
  );
}

describe("chatPromptBuilders personalization", () => {
  it("renders stated goals and money feeling from the compact chat brief", () => {
    const prompt = getPromptForFinancialBrief({
      profile: {
        intents: ["maximize_rewards", "cut_subscriptions", "explore"],
        primaryIntent: "maximize_rewards",
        moneyFeeling: "optimizing",
      },
      snapshot: { status: "YELLOW", mode: "STANDARD", healthScore: 68 },
      cash: { checking: 2400, available: 650 },
    });

    expect(prompt).toContain("## Stated Goals & Money Feeling");
    expect(prompt).toContain("1. Maximize Card Rewards (primary)");
    expect(prompt).toContain("2. Cut Subscriptions and Bills");
    expect(prompt).toContain("Money Feeling: Optimizing");
    expect(prompt).toContain("Money Feeling Tone: Optimizing");
    expect(prompt).toContain("efficiency-forward");
    expect(prompt).toContain("never changes calculations");
    expect(prompt).toContain("next-action target");
    expect(prompt).toContain("weight the primary stated goal when it changes emphasis");
    expect(prompt).not.toContain("Just Looking Around");
  });

  it("omits the stated-goals chat brief section when no goals are present", () => {
    const prompt = getPromptForFinancialBrief({
      profile: { intents: [], moneyFeeling: "stressed" },
      snapshot: { status: "YELLOW", mode: "STANDARD", healthScore: 62 },
      cash: { checking: 1200, available: 100 },
    });

    expect(prompt).toContain("Money Feeling Tone: Stressed");
    expect(prompt).toContain("gentler, reassuring language");
    expect(prompt).not.toContain("## Stated Goals & Money Feeling");
    expect(prompt).not.toContain("Stated Goals");
    expect(prompt).not.toContain("Get Out of Debt");
    expect(prompt).not.toContain("Build Savings");
  });
});
