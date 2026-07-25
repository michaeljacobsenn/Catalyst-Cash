import { describe, it, expect } from "vitest";
import { buildScrubber } from "./scrubber.js";

describe("PII Scrubber — buildScrubber", () => {
  it("keeps catalog-matched card products and their issuer intact", () => {
    const cards = [{ name: "Chase Sapphire Preferred", institution: "Chase" }];
    const { scrub } = buildScrubber(cards);

    // Product identity is public and is what makes fee / earn-rate / downgrade
    // reasoning possible, so it must survive verbatim.
    const text = "Pay your Chase Sapphire Preferred balance at Chase.";
    expect(scrub(text)).toBe(text);
  });

  it("still scrubs user-authored card names and institutions", () => {
    const cards = [{ name: "My Emergency Backup Card", institution: "Sunrise Credit Union" }];
    const { scrub, hasMappings } = buildScrubber(cards);

    expect(hasMappings).toBe(true);
    const scrubbed = scrub("My Emergency Backup Card sits at Sunrise Credit Union.");

    expect(scrubbed).not.toContain("My Emergency Backup Card");
    expect(scrubbed).not.toContain("Sunrise Credit Union");
    expect(scrubbed).toContain("Credit Card 1");
    expect(scrubbed).toContain("Bank 1");
  });

  it("always scrubs nicknames, including on catalog-matched products", () => {
    const cards = [
      { name: "Chase Sapphire Preferred", institution: "Chase", nickname: "Mom shared card" },
    ];
    const { scrub } = buildScrubber(cards);

    // getCardLabel renders "Nickname (Card Name)" into prompt text.
    const scrubbed = scrub("Mom shared card (Chase Sapphire Preferred) is due.");

    expect(scrubbed).not.toContain("Mom shared card");
    expect(scrubbed).toContain("Card Nickname");
    expect(scrubbed).toContain("Chase Sapphire Preferred");
  });

  it("protects a passed-through product name from a shorter mapping inside it", () => {
    // The unmatched card maps "Chase" -> "Bank 1". Without sentinel masking that
    // would rewrite the matched product into "Bank 1 Sapphire Preferred".
    const cards = [
      { name: "Chase Sapphire Preferred", institution: "Chase" },
      { name: "My Backup Wallet Card", institution: "Chase" },
    ];
    const { scrub } = buildScrubber(cards);
    const scrubbed = scrub("Chase Sapphire Preferred beats My Backup Wallet Card.");

    expect(scrubbed).toContain("Chase Sapphire Preferred");
    expect(scrubbed).not.toContain("My Backup Wallet Card");
    expect(scrubbed).not.toContain("Bank 1 Sapphire");
  });

  it("unscrub restores original names", () => {
    const cards = [{ name: "Discover It", institution: "Discover" }];
    const { scrub, unscrub } = buildScrubber(cards);

    const original = "Transfer $500 to pay off Discover It.";
    const scrubbed = scrub(original);
    const restored = unscrub(scrubbed);

    expect(restored).toContain("Discover It");
  });

  it("handles renewal scrubbing", () => {
    const renewals = [{ name: "Netflix Premium", chargedTo: "checking" }, { name: "Spotify Family" }];
    const { scrub } = buildScrubber([], renewals);

    const text = "Netflix Premium renews next week. Spotify Family is $15.99.";
    const scrubbed = scrub(text);

    expect(scrubbed).not.toContain("Netflix Premium");
    expect(scrubbed).not.toContain("Spotify Family");
    expect(scrubbed).toContain("Subscription");
  });

  it("handles non-card debts", () => {
    const config = {
      nonCardDebts: [{ name: "Student Loan XYZ" }],
    };
    const { scrub } = buildScrubber([], [], config);

    const text = "Your Student Loan XYZ payment is due.";
    const scrubbed = scrub(text);

    expect(scrubbed).not.toContain("Student Loan XYZ");
    expect(scrubbed).toContain("Loan 1");
  });

  it("handles income sources", () => {
    const config = {
      incomeSources: [{ name: "Acme Corporation" }],
    };
    const { scrub } = buildScrubber([], [], config);

    const text = "Your paycheck from Acme Corporation arrives Friday.";
    const scrubbed = scrub(text);

    expect(scrubbed).not.toContain("Acme Corporation");
    expect(scrubbed).toContain("Income Source 1");
  });

  it("handles budget categories", () => {
    const config = {
      budgetCategories: [{ name: "Groceries Fund" }],
    };
    const { scrub } = buildScrubber([], [], config);

    const text = "Groceries Fund is over budget.";
    const scrubbed = scrub(text);

    expect(scrubbed).not.toContain("Groceries Fund");
    expect(scrubbed).toContain("Category 1");
  });

  it("handles planning and linked-account labels used by audit snapshots", () => {
    const config = {
      savingsGoals: [{ name: "Emergency House Fund" }],
      otherAssets: [{ name: "Vintage Guitar" }],
      plaidInvestments: [{ name: "Taxable Brokerage", institution: "Fidelity" }],
    };
    const form = {
      cashAccounts: [{ name: "Michael 360 Checking", bank: "Capital One" }],
    };
    const { scrub } = buildScrubber([], [], config, form);

    const text = "Emergency House Fund, Vintage Guitar, Taxable Brokerage at Fidelity, and Michael 360 Checking at Capital One.";
    const scrubbed = scrub(text);

    expect(scrubbed).not.toContain("Emergency House Fund");
    expect(scrubbed).not.toContain("Vintage Guitar");
    expect(scrubbed).not.toContain("Taxable Brokerage");
    expect(scrubbed).not.toContain("Fidelity");
    expect(scrubbed).not.toContain("Michael 360 Checking");
    expect(scrubbed).not.toContain("Capital One");
  });

  it("handles form debts", () => {
    const form = {
      debts: [{ name: "Auto Loan Wells Fargo" }],
    };
    const { scrub } = buildScrubber([], [], {}, form);

    const text = "Auto Loan Wells Fargo balance is $12,000.";
    const scrubbed = scrub(text);

    expect(scrubbed).not.toContain("Auto Loan Wells Fargo");
  });

  it("does not scrub very short names (< 3 chars)", () => {
    const cards = [{ name: "AB", institution: "CD" }];
    const { scrub, hasMappings } = buildScrubber(cards);

    expect(hasMappings).toBe(false);
    const text = "AB and CD are short.";
    expect(scrub(text)).toBe(text);
  });

  it("replaces longer names before shorter ones", () => {
    const cards = [
      { name: "Reserve Wallet Sleeve", institution: "Bayside Trust" },
      { name: "Reserve Wallet", institution: "Bayside Trust" },
    ];
    const { scrub } = buildScrubber(cards);

    const text = "Reserve Wallet Sleeve is better than Reserve Wallet.";
    const scrubbed = scrub(text);

    // Both should be replaced, and the longer name must not be partially replaced
    // (which would leave a stray "Sleeve" behind).
    expect(scrubbed).not.toContain("Reserve Wallet");
    expect(scrubbed).not.toContain("Sleeve");
  });

  it("is case-insensitive when scrubbing", () => {
    const cards = [{ name: "Vacation Fund Card" }];
    const { scrub } = buildScrubber(cards);

    const text = "VACATION FUND CARD is great.";
    const scrubbed = scrub(text);

    expect(scrubbed).not.toContain("VACATION FUND CARD");
  });

  it("handles empty inputs gracefully", () => {
    const { scrub, unscrub, hasMappings } = buildScrubber();

    expect(hasMappings).toBe(false);
    expect(scrub("")).toBe("");
    expect(scrub(null)).toBe(null);
    expect(unscrub("")).toBe("");
    expect(unscrub(null)).toBe(null);
  });

  it("scrub/unscrub roundtrip preserves original text", () => {
    const cards = [{ name: "Wells Fargo Platinum", institution: "Wells Fargo" }];
    const renewals = [{ name: "Amazon Prime" }];
    const config = { nonCardDebts: [{ name: "Car Loan" }] };
    const { scrub, unscrub } = buildScrubber(cards, renewals, config);

    const original = "Pay Wells Fargo Platinum $200. Amazon Prime renews. Car Loan payment due.";
    const result = unscrub(scrub(original));

    expect(result).toBe(original);
  });

  it("handles special regex characters in names without throwing", () => {
    const cards = [{ name: "Card (Plus+)" }];
    // Should not throw even with regex-special chars in the name
    expect(() => buildScrubber(cards)).not.toThrow();
    const { scrub } = buildScrubber(cards);
    const text = "Your Card (Plus+) statement is ready.";
    // scrub should not throw either — result may or may not scrub depending on regex escaping
    expect(() => scrub(text)).not.toThrow();
  });

  it("handles overlapping name substrings correctly", () => {
    // "Chase" is a substring of "Chase Sapphire" — longer name must be replaced first
    const cards = [
      { name: "Chase Sapphire", institution: "Chase" },
      { name: "Chase", institution: "Chase" },
    ];
    const { scrub } = buildScrubber(cards);
    const text = "Chase Sapphire has a higher limit than Chase.";
    const scrubbed = scrub(text);
    // "Chase Sapphire" should not be partially scrubbed
    expect(scrubbed).not.toContain("Chase Sapphire");
    expect(scrubbed).not.toContain("Chase");
  });

  it("handles very long card names", () => {
    const longName = "A".repeat(120);
    const cards = [{ name: longName }];
    const { scrub } = buildScrubber(cards);
    const text = `Your ${longName} payment is due.`;
    const scrubbed = scrub(text);
    expect(scrubbed).not.toContain(longName);
  });

  it("handles card names containing emoji", () => {
    const cards = [{ name: "My Card 💳 Premium" }];
    const { scrub, unscrub } = buildScrubber(cards);
    const text = "Pay My Card 💳 Premium balance.";
    const scrubbed = scrub(text);
    expect(scrubbed).not.toContain("My Card 💳 Premium");
    const restored = unscrub(scrubbed);
    expect(restored).toContain("My Card 💳 Premium");
  });

  it("multiple scrub/unscrub cycles are idempotent", () => {
    const cards = [{ name: "Amex Gold", institution: "Amex" }];
    const { scrub, unscrub } = buildScrubber(cards);
    const original = "Pay Amex Gold $200.";
    // Cycle 1
    const s1 = scrub(original);
    const u1 = unscrub(s1);
    expect(u1).toBe(original);
    // Cycle 2 (scrub the restored text again)
    const s2 = scrub(u1);
    const u2 = unscrub(s2);
    expect(u2).toBe(original);
  });
});
