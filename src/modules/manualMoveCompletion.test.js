import { describe, expect, it } from "vitest";
import { applyManualMoveCompletion, isUndoableMoveEffect, restoreManualMoveCompletion } from "./manualMoveCompletion.js";

describe("applyManualMoveCompletion", () => {
  it("reduces a manual non-card debt and its single manual checking source", () => {
    const result = applyManualMoveCompletion({
      moveText: "Pay $200 toward Student Loan this week.",
      bankAccounts: [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: 1200 }],
      financialConfig: {
        nonCardDebts: [{ id: "debt-1", name: "Student Loan", balance: 5000, minPayment: 100, apr: 6.5 }],
      },
    });

    expect(result.applied).toBe(true);
    expect(isUndoableMoveEffect(result.effect)).toBe(true);
    expect(result.updatedFinancialConfig.nonCardDebts[0].balance).toBe(4800);
    expect(result.updatedBankAccounts[0].balance).toBe(1000);
  });

  it("captures inverse balances and restores manual debt payments exactly", () => {
    const cards = [{ id: "card-1", name: "Manual Card", balance: "333.50" }];
    const bankAccounts = [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: "1200.25" }];
    const financialConfig = {
      nonCardDebts: [{ id: "debt-1", name: "Student Loan", balance: "5000.75", minPayment: 100, apr: 6.5 }],
    };

    const applied = applyManualMoveCompletion({
      moveText: "Pay $200 toward Student Loan this week.",
      cards,
      bankAccounts,
      financialConfig,
    });
    const restored = restoreManualMoveCompletion({
      effect: applied.effect,
      cards: applied.updatedCards,
      bankAccounts: applied.updatedBankAccounts,
      financialConfig: applied.updatedFinancialConfig,
    });

    expect(restored.restored).toBe(true);
    expect(restored.updatedCards.map((card) => card.balance)).toEqual(cards.map((card) => card.balance));
    expect(restored.updatedBankAccounts.map((account) => account.balance)).toEqual(bankAccounts.map((account) => account.balance));
    expect(restored.updatedFinancialConfig.nonCardDebts.map((debt) => debt.balance)).toEqual(financialConfig.nonCardDebts.map((debt) => debt.balance));
  });

  it("clears freshness for a derived card-payment balance and restores prior evidence on undo", () => {
    const cards = [{
      id: "card-1",
      institution: "Chase",
      name: "Sapphire Preferred",
      balance: 900,
      balanceObservedAt: "2026-07-01T12:00:00.000Z",
    }];
    const applied = applyManualMoveCompletion({
      moveText: "Pay $150 toward Sapphire Preferred.",
      cards,
      bankAccounts: [],
      financialConfig: {},
    });

    expect(applied.applied).toBe(true);
    expect(applied.updatedCards[0]).toMatchObject({
      balance: 750,
      balanceObservedAt: null,
    });

    const restored = restoreManualMoveCompletion({
      effect: applied.effect,
      cards: applied.updatedCards,
      bankAccounts: [],
      financialConfig: {},
    });
    expect(restored.updatedCards[0]).toMatchObject({
      balance: 900,
      balanceObservedAt: "2026-07-01T12:00:00.000Z",
    });
  });

  it("skips live plaid-linked cards and leaves them preview-only", () => {
    const result = applyManualMoveCompletion({
      moveText: "Pay $150 toward Sapphire Preferred.",
      cards: [
        {
          id: "card-1",
          institution: "Chase",
          name: "Sapphire Preferred",
          balance: 900,
          _plaidAccountId: "plaid-card-1",
          _plaidBalance: 900,
        },
      ],
      bankAccounts: [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: 1200 }],
      financialConfig: {},
    });

    expect(result.applied).toBe(false);
    expect(result.updatedCards[0].balance).toBe(900);
    expect(result.updatedBankAccounts[0].balance).toBe(1200);
  });

  it("increments manual investment balances and contribution YTD where applicable", () => {
    const financialConfig = {
      investmentRoth: 5000,
      rothContributedYTD: 1200,
    };
    const result = applyManualMoveCompletion({
      moveText: "Contribute $300 to Roth this week.",
      bankAccounts: [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: 2000 }],
      financialConfig,
    });
    const restored = restoreManualMoveCompletion({
      effect: result.effect,
      cards: result.updatedCards,
      bankAccounts: result.updatedBankAccounts,
      financialConfig: result.updatedFinancialConfig,
    });

    expect(result.applied).toBe(true);
    expect(result.updatedFinancialConfig.investmentRoth).toBe(5300);
    expect(result.updatedFinancialConfig.rothContributedYTD).toBe(1500);
    expect(result.updatedBankAccounts[0].balance).toBe(1700);
    expect(restored.updatedFinancialConfig.investmentRoth).toBe(financialConfig.investmentRoth);
    expect(restored.updatedFinancialConfig.rothContributedYTD).toBe(financialConfig.rothContributedYTD);
    expect(restored.updatedBankAccounts[0].balance).toBe(2000);
  });

  it("removes financial fields on undo when the apply created them", () => {
    const result = applyManualMoveCompletion({
      moveText: "Contribute $300 to Roth this week.",
      bankAccounts: [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: 2000 }],
      financialConfig: {},
    });
    const restored = restoreManualMoveCompletion({
      effect: result.effect,
      cards: result.updatedCards,
      bankAccounts: result.updatedBankAccounts,
      financialConfig: result.updatedFinancialConfig,
    });

    expect(result.updatedFinancialConfig.investmentRoth).toBe(300);
    expect(restored.updatedFinancialConfig).not.toHaveProperty("investmentRoth");
    expect(restored.updatedFinancialConfig).not.toHaveProperty("rothContributedYTD");
  });

  it("moves money from manual savings to manual checking for explicit floor-protection transfers", () => {
    const result = applyManualMoveCompletion({
      moveText: "Transfer $250 from savings to checking to protect your floor.",
      bankAccounts: [
        { id: "checking-1", accountType: "checking", bank: "Ally", name: "Checking", balance: 800 },
        { id: "savings-1", accountType: "savings", bank: "Ally", name: "Savings", balance: 2000 },
      ],
      financialConfig: {},
    });

    expect(result.applied).toBe(true);
    expect(result.updatedBankAccounts.find((account) => account.id === "checking-1")?.balance).toBe(1050);
    expect(result.updatedBankAccounts.find((account) => account.id === "savings-1")?.balance).toBe(1750);
  });

  it("uses an explicit funding-source assignment when multiple manual checking accounts exist", () => {
    const result = applyManualMoveCompletion({
      moveText: "Pay $200 toward Student Loan this week.",
      assignment: { sourceAccountId: "checking-2" },
      bankAccounts: [
        { id: "checking-1", accountType: "checking", bank: "Ally", name: "Household Checking", balance: 1200 },
        { id: "checking-2", accountType: "checking", bank: "Chase", name: "Business Checking", balance: 700 },
      ],
      financialConfig: {
        nonCardDebts: [{ id: "debt-1", name: "Student Loan", balance: 5000, minPayment: 100, apr: 6.5 }],
      },
    });

    expect(result.applied).toBe(true);
    expect(result.updatedFinancialConfig.nonCardDebts[0].balance).toBe(4800);
    expect(result.updatedBankAccounts.find((account) => account.id === "checking-1")?.balance).toBe(1200);
    expect(result.updatedBankAccounts.find((account) => account.id === "checking-2")?.balance).toBe(500);
  });

  it("does not mutate balances for preserve-floor reminder phrasing", () => {
    const result = applyManualMoveCompletion({
      moveText: "Keep checking above $900 until next payday.",
      bankAccounts: [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: 1200 }],
      financialConfig: {},
    });

    expect(result.applied).toBe(false);
    expect(result.effect).toBeNull();
    expect(result.updatedBankAccounts[0].balance).toBe(1200);
  });

  it("treats legacy boolean applied effects as non-undoable", () => {
    const cards = [{ id: "card-1", name: "Manual Card", balance: 100 }];
    const restored = restoreManualMoveCompletion({ effect: true, cards, bankAccounts: [], financialConfig: {} });

    expect(isUndoableMoveEffect(true)).toBe(false);
    expect(restored.restored).toBe(false);
    expect(restored.updatedCards).toBe(cards);
  });

  it("leaves demo-style callers without an effect when apply is skipped", () => {
    const result = applyManualMoveCompletion({
      moveText: "Keep checking above $900 until next payday.",
      bankAccounts: [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: 1200 }],
      financialConfig: {},
    });

    expect(result.applied).toBe(false);
    expect(result.effect).toBeNull();
  });

  it("supports clearing the stored effect while preserving move check sync data", () => {
    const applied = applyManualMoveCompletion({
      moveText: "Pay $200 toward Student Loan this week.",
      bankAccounts: [{ id: "checking-1", accountType: "checking", bank: "Manual Bank", name: "Checking", balance: 1200 }],
      financialConfig: {
        nonCardDebts: [{ id: "debt-1", name: "Student Loan", balance: 5000, minPayment: 100, apr: 6.5 }],
      },
    });
    const current = {
      ts: "audit-1",
      moveChecks: { 0: true },
      appliedMoveEffects: { 0: applied.effect },
    };
    const nextAppliedMoveEffects = { ...current.appliedMoveEffects };
    delete nextAppliedMoveEffects[0];
    const updatedCurrent = {
      ...current,
      moveChecks: { ...current.moveChecks, 0: false },
      appliedMoveEffects: nextAppliedMoveEffects,
    };
    const history = [current].map((record) => (record.ts === current.ts ? updatedCurrent : record));

    expect(updatedCurrent.moveChecks[0]).toBe(false);
    expect(updatedCurrent.appliedMoveEffects[0]).toBeUndefined();
    expect(history[0].appliedMoveEffects[0]).toBeUndefined();
  });
});
