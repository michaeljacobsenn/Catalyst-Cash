import { describe, expect, it } from "vitest";
import { classifyRetainedWelcomeBonus, classifyRetainedWelcomeBonusDebt } from "./retained-welcome-bonus-evidence.mjs";

const bonus = {
  id: "bonus:target-60000-1000-90",
  cardName: "Target Rewards Card",
  rewardAmount: 60000,
  rewardCurrency: "CHOICE_POINTS",
  spendRequired: 1000,
  spendWindowDays: 90,
  source: "https://example.com/cards",
  cardMatchers: [{ names: ["Target Rewards Card"] }],
};

describe("retained welcome-bonus evidence", () => {
  it("accepts an exact product, amount, spend, and window relation in one retained block", () => {
    const capture = { text: "target rewards card offer", blocks: [{ text: "Target Rewards Card: earn 60,000 bonus points after you spend $1,000 on purchases in the first 3 months." }] };
    expect(classifyRetainedWelcomeBonus({ bonus, capture, evidenceBlockIndex: 0 })).toMatchObject({
      supported: true,
      reason: "EXACT_PRODUCT_OFFER_RELATION_PROVED",
    });
  });

  it("refuses to borrow an otherwise exact offer from a sibling product", () => {
    const capture = { text: "target select rewards card offer", blocks: [{ text: "Target Select Rewards Card: earn 60,000 bonus points after you spend $1,000 on purchases in the first 3 months." }] };
    expect(classifyRetainedWelcomeBonus({ bonus, capture, evidenceBlockIndex: 0 })).toMatchObject({
      supported: false,
      reason: "PRODUCT_IDENTITY_MISSING",
    });
  });

  it("accepts a separately identified product only when the offer block repeats its variant phrase", () => {
    const select = { ...bonus, cardName: "Target Select Rewards Card", cardMatchers: [{ names: ["Target Select Rewards Card"] }] };
    const capture = { text: "target cards", blocks: [
      { text: "Target Select Rewards Card terms and introductory offer details." },
      { text: "Target Select rewards: earn 60,000 bonus points after you spend $1,000 on purchases in the first 3 months." },
    ] };
    expect(classifyRetainedWelcomeBonus({ bonus: select, capture, evidenceBlockIndex: 1, identityEvidenceBlockIndex: 0, offerProductPhrase: "target select" }).supported).toBe(true);
    expect(classifyRetainedWelcomeBonus({ bonus: select, capture, evidenceBlockIndex: 1, identityEvidenceBlockIndex: 0, offerProductPhrase: "target premier" }).supported).toBe(false);
  });

  it("refuses an amount without the modeled spend window", () => {
    const capture = { text: "target rewards card offer", blocks: [{ text: "Target Rewards Card: earn 60,000 bonus points after you spend $1,000 on purchases." }] };
    expect(classifyRetainedWelcomeBonus({ bonus, capture, evidenceBlockIndex: 0 })).toMatchObject({
      supported: false,
      reason: "SPEND_WINDOW_MISSING",
    });
  });

  it("requires on-approval language for an instant cash offer", () => {
    const instant = { ...bonus, id: "bonus:target-100-instant", rewardAmount: 100, rewardCurrency: "CASH", spendRequired: 0, spendWindowDays: 0, instantOffer: true };
    const acceptedUpon = { text: "offer", blocks: [{ text: "Target Rewards Card: get a $100 gift card upon approval." }] };
    const acceptedOn = { text: "offer", blocks: [{ text: "Target Rewards Card: get a $100 gift card on approval." }] };
    const refused = { text: "offer", blocks: [{ text: "Target Rewards Card: get a $100 gift card after opening your account." }] };
    expect(classifyRetainedWelcomeBonus({ bonus: instant, capture: acceptedUpon, evidenceBlockIndex: 0 }).supported).toBe(true);
    expect(classifyRetainedWelcomeBonus({ bonus: instant, capture: acceptedOn, evidenceBlockIndex: 0 }).supported).toBe(true);
    expect(classifyRetainedWelcomeBonus({ bonus: instant, capture: refused, evidenceBlockIndex: 0 }).supported).toBe(false);
  });

  it("accepts an exact cash-rewards bonus without treating unrelated cash text as the unit", () => {
    const cash = { ...bonus, id: "bonus:target-500-cash", rewardAmount: 500, rewardCurrency: "CASH", spendRequired: 5000 };
    const accepted = { text: "offer", blocks: [{ text: "Target Rewards Card: get a $500 cash rewards bonus after you make $5,000 in purchases within 90 days." }] };
    const refused = { text: "offer", blocks: [{ text: "Target Rewards Card: get $500 after you make $5,000 in purchases within 90 days." }] };
    expect(classifyRetainedWelcomeBonus({ bonus: cash, capture: accepted, evidenceBlockIndex: 0 }).supported).toBe(true);
    expect(classifyRetainedWelcomeBonus({ bonus: cash, capture: refused, evidenceBlockIndex: 0 }).supported).toBe(false);
  });

  it("derives unavailable-offer debt from retained blocks and refuses an offer mutation", () => {
    const profile = {
      bonus,
      reason: "SOURCE_TEMPORARILY_UNAVAILABLE_WITHOUT_EXACT_OFFER",
      decisiveBlockIndexes: [0],
      requiredPhrases: ["target rewards card", "temporarily unavailable"],
      forbiddenPhrases: ["60,000 bonus points", "$1,000"],
    };
    const retained = { text: "Target Rewards Card: this page is temporarily unavailable.", blocks: [{ text: "Target Rewards Card: this page is temporarily unavailable." }] };
    expect(classifyRetainedWelcomeBonusDebt({ ...profile, capture: retained })).toMatchObject({
      supported: false,
      reason: profile.reason,
      decisiveEvidence: { blockIndexes: [0] },
    });

    const contradicted = { text: "Target Rewards Card: this page is temporarily unavailable. Earn 60,000 bonus points after $1,000 in purchases.", blocks: [{ text: "Target Rewards Card: this page is temporarily unavailable. Earn 60,000 bonus points after $1,000 in purchases." }] };
    expect(() => classifyRetainedWelcomeBonusDebt({ ...profile, capture: contradicted })).toThrow("debt refusal contradicted");
  });
});
