import { describe, expect, it } from "vitest";

import type { BankAccount, Card, ParsedMoveItem } from "../types/index.js";
import { buildMoveCompletionSuggestions } from "./auditMoveDetection.js";
import type { RenewalLedgerTransaction } from "./renewalLedgerLinks/types.js";

const cards: Card[] = [
  {
    id: "card-sapphire",
    institution: "Chase",
    name: "Sapphire Preferred",
    nickname: "Sapphire",
    _plaidAccountId: "plaid-card-sapphire",
  },
];

const bankAccounts: BankAccount[] = [
  {
    id: "bank-checking",
    bank: "Ally",
    accountType: "checking",
    name: "Spending",
    _plaidAccountId: "plaid-checking",
  },
  {
    id: "bank-vault",
    bank: "Ally",
    accountType: "savings",
    name: "Vault",
    _plaidAccountId: "plaid-vault",
  },
];

function cardMove(amount = 150): ParsedMoveItem {
  return {
    tag: null,
    done: false,
    text: `Pay $${amount} to Sapphire this week.`,
    amount,
    semanticKind: "card-payment",
    targetLabel: "Sapphire",
  };
}

function savingsMove(amount = 500): ParsedMoveItem {
  return {
    tag: null,
    done: false,
    text: `Transfer $${amount} to Ally Vault.`,
    amount,
    semanticKind: "bank-savings-increase",
    targetLabel: "Ally Vault",
  };
}

function checkingMove(amount = 400): ParsedMoveItem {
  return {
    tag: null,
    done: false,
    text: `Transfer $${amount} from savings to Ally Spending checking.`,
    amount,
    semanticKind: "bank-checking-increase",
    sourceLabel: "Ally Vault",
    targetLabel: "Ally Spending",
  };
}

function paymentTransaction(
  overrides: Partial<RenewalLedgerTransaction> = {},
): RenewalLedgerTransaction {
  return {
    id: "txn-payment",
    date: "2026-07-19",
    amount: 150,
    isCredit: true,
    category: "Transaction Payments",
    subcategory: "Credit Card Payment",
    linkedCardId: "card-sapphire",
    ...overrides,
  };
}

function transferTransaction(
  overrides: Partial<RenewalLedgerTransaction> = {},
): RenewalLedgerTransaction {
  return {
    id: "txn-transfer",
    date: "2026-07-20",
    amount: 500,
    isCredit: true,
    category: "Transfer",
    linkedBankAccountId: "bank-vault",
    ...overrides,
  };
}

function build(
  moveItems: ParsedMoveItem[],
  transactions: RenewalLedgerTransaction[],
  overrides: Partial<Parameters<typeof buildMoveCompletionSuggestions>[0]> = {},
) {
  return buildMoveCompletionSuggestions({
    moveItems,
    cards,
    bankAccounts,
    financialConfig: {},
    transactions,
    auditCreatedAt: "2026-07-18T12:00:00.000Z",
    decisions: {},
    ...overrides,
  });
}

describe("buildMoveCompletionSuggestions", () => {
  it("matches an exact post-audit card payment to its target account", () => {
    expect(build([cardMove()], [paymentTransaction()])).toEqual([
      expect.objectContaining({
        moveIndex: 0,
        transactionId: "txn-payment",
        transactionDate: "2026-07-19",
        amountCents: 15000,
        targetId: "card-sapphire",
        targetLabel: "Sapphire",
        kind: "card-payment",
      }),
    ]);
  });

  it("matches supported savings transfers through local and Plaid account aliases", () => {
    const savingsResult = build(
      [savingsMove()],
      [transferTransaction({ linkedBankAccountId: null, accountId: "plaid_plaid-vault" })],
    );
    const checkingResult = build(
      [checkingMove()],
      [transferTransaction({ id: "txn-checking", amount: 400, accountId: "plaid-checking", linkedBankAccountId: null })],
    );

    expect(savingsResult[0]).toMatchObject({ kind: "bank-savings-increase", targetId: "bank-vault" });
    expect(checkingResult[0]).toMatchObject({ kind: "bank-checking-increase", targetId: "bank-checking" });
  });

  it("accepts the inclusive $2 or 2% amount boundary and rejects near misses", () => {
    expect(build([cardMove(50)], [paymentTransaction({ amount: 52 })])).toHaveLength(1);
    expect(build([cardMove(50)], [paymentTransaction({ amount: 52.01 })])).toEqual([]);
    expect(build([cardMove(1000)], [paymentTransaction({ amount: 1020 })])).toHaveLength(1);
    expect(build([cardMove(1000)], [paymentTransaction({ amount: 1020.01 })])).toEqual([]);
  });

  it("rejects purchases, pending movements, wrong target accounts, and zero amounts", () => {
    expect(build([cardMove()], [paymentTransaction({ category: "Shopping", subcategory: "Retail" })])).toEqual([]);
    expect(build([cardMove()], [paymentTransaction({ pending: true })])).toEqual([]);
    expect(build([cardMove()], [paymentTransaction({ linkedCardId: "another-card" })])).toEqual([]);
    expect(build([cardMove()], [paymentTransaction({ amount: 0 })])).toEqual([]);
  });

  it("rejects recognized outgoing payments and transfers from the target account", () => {
    expect(build(
      [cardMove()],
      [paymentTransaction({ isCredit: false })],
    )).toEqual([]);
    expect(build(
      [savingsMove()],
      [transferTransaction({ category: "Transfer Out", isCredit: false })],
    )).toEqual([]);
  });

  it("accepts only transactions from the audit day through day 35", () => {
    expect(build([cardMove()], [paymentTransaction({ date: "2026-07-18" })])).toHaveLength(1);
    expect(build([cardMove()], [paymentTransaction({ date: "2026-08-22" })])).toHaveLength(1);
    expect(build([cardMove()], [paymentTransaction({ date: "2026-07-17" })])).toEqual([]);
    expect(build([cardMove()], [paymentTransaction({ date: "2026-08-23" })])).toEqual([]);
    expect(build([cardMove()], [paymentTransaction({ date: "not-a-date" })])).toEqual([]);
  });

  it("skips checked, done, and applied moves, including an explicit false check with an applied effect", () => {
    expect(build([cardMove()], [paymentTransaction()], { moveChecks: { 0: true } })).toEqual([]);
    expect(build([{ ...cardMove(), done: true }], [paymentTransaction()])).toEqual([]);
    expect(build([cardMove()], [paymentTransaction()], {
      moveChecks: { 0: false },
      appliedMoveEffects: { 0: { balancePosted: true } },
    })).toEqual([]);
  });

  it("respects dismissals and pins an existing non-dismissed decision to its evidence", () => {
    const transactions = [
      paymentTransaction({ id: "txn-old", amount: 150.5 }),
      paymentTransaction({ id: "txn-new", amount: 150 }),
    ];
    expect(build([cardMove()], transactions, {
      decisions: {
        0: {
          transactionId: "txn-old",
          suggestedAt: "2026-07-19T12:00:00.000Z",
        },
      },
    })[0]).toMatchObject({ transactionId: "txn-old" });

    expect(build([cardMove()], [paymentTransaction({ id: "txn-new" })], {
      decisions: {
        0: {
          transactionId: "txn-old",
          suggestedAt: "2026-07-19T12:00:00.000Z",
        },
      },
    })).toEqual([]);

    expect(build([cardMove()], transactions, {
      decisions: {
        0: {
          transactionId: "txn-old",
          suggestedAt: "2026-07-19T12:00:00.000Z",
          dismissedAt: "2026-07-19T12:05:00.000Z",
        },
      },
    })).toEqual([]);
  });

  it("greedily assigns each transaction and move at most once by closest amount", () => {
    const suggestions = build(
      [cardMove(100), cardMove(101)],
      [paymentTransaction({ id: "txn-shared", amount: 100.9 })],
    );
    expect(suggestions).toEqual([
      expect.objectContaining({ moveIndex: 1, transactionId: "txn-shared" }),
    ]);

    const closest = build(
      [cardMove(100)],
      [
        paymentTransaction({ id: "txn-far", amount: 101.5 }),
        paymentTransaction({ id: "txn-close", amount: 100.25 }),
      ],
    );
    expect(closest).toEqual([
      expect.objectContaining({ moveIndex: 0, transactionId: "txn-close" }),
    ]);
  });

  it("returns no suggestions for invalid audits, unsupported or unresolved moves, and missing targets", () => {
    const unsupported: ParsedMoveItem = {
      tag: null,
      done: false,
      text: "Invest $150 in a Roth IRA.",
      amount: 150,
      semanticKind: "investment-contribution",
      targetLabel: "Roth IRA",
      transactional: true,
    };
    const unresolved: ParsedMoveItem = { tag: null, done: false, text: "Review the budget." };
    expect(build([cardMove()], [paymentTransaction()], { auditCreatedAt: "invalid" })).toEqual([]);
    expect(build([unsupported, unresolved], [paymentTransaction()])).toEqual([]);
    expect(build([{
      ...cardMove(),
      text: "Pay $150 to Missing Card.",
      targetLabel: "Missing Card",
    }], [paymentTransaction()])).toEqual([]);
    expect(buildMoveCompletionSuggestions()).toEqual([]);
  });

  it("uses deterministic move-order tie breaking", () => {
    const suggestions = build(
      [cardMove(150), cardMove(150)],
      [paymentTransaction({ id: "txn-z" }), paymentTransaction({ id: "txn-a" })],
    );
    expect(suggestions).toEqual([
      expect.objectContaining({ moveIndex: 0, transactionId: "txn-a" }),
      expect.objectContaining({ moveIndex: 1, transactionId: "txn-z" }),
    ]);
  });
});
