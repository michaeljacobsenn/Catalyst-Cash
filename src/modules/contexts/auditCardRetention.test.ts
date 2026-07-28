import { describe, it, expect, vi, beforeEach } from "vitest";

const stored: { benefits: unknown; ledger: unknown } = { benefits: null, ledger: null };

vi.mock("../utils.js", () => ({
  db: { get: vi.fn(async () => stored.benefits) },
}));

vi.mock("../logger.js", () => ({
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../storedTransactions.js", () => ({
  getHydratedStoredTransactions: vi.fn(async () => stored.ledger),
}));

const { buildAuditCardRetentionReview: buildAuditCardRetentionReviewProduction } = await import("./auditCardRetention.js");

const card = (overrides: Record<string, unknown>) =>
  ({
    institution: "Chase",
    limit: 5000,
    balance: 0,
    annualFee: 0,
    annualFeeSource: "user_confirmed",
    annualFeeCurrencyCode: "USD",
    ...overrides,
  }) as never;

const buildAuditCardRetentionReview = (
  input: Parameters<typeof buildAuditCardRetentionReviewProduction>[0],
) => buildAuditCardRetentionReviewProduction({ ...input, currencyCode: "USD" });

describe("buildAuditCardRetentionReview", () => {
  beforeEach(() => {
    stored.benefits = null;
    stored.ledger = null;
  });

  it("uses a fresh ledger to distinguish dormant spend without inventing benefit value", async () => {
    stored.ledger = {
      data: [{ date: "2026-07-20", amount: 120, linkedCardId: "active" }],
      fetchedAt: "2026-07-24T00:00:00.000Z",
    };

    const review = await buildAuditCardRetentionReview({
      cards: [
        card({ id: "active", name: "Chase Freedom Unlimited", limit: 20000, ownedSince: "2015-01-01", _plaidAccountId: "a1" }),
        card({ id: "idle", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2023-01-01", _plaidAccountId: "a2" }),
      ],
      snapshotDate: "2026-07-24",
    });

    const idle = review?.findings.find((finding) => finding.cardName === "Chase Sapphire Reserve");
    expect(idle?.spend90Days).toBe(0);
    expect(idle).toMatchObject({
      creditsTracked: false,
      netFeeCost: null,
      verdict: "monitor",
    });
  });

  it("does not infer zero from a stale or reconnecting audit ledger", async () => {
    const cards = [
      card({ id: "active", name: "Chase Freedom Unlimited", limit: 20000, annualFee: 0, ownedSince: "2015-01-01", _plaidConnectionId: "conn-active" }),
      card({ id: "idle", name: "Chase Sapphire Reserve", limit: 3000, annualFee: 550, ownedSince: "2023-01-01", _plaidConnectionId: "conn-idle" }),
    ];

    stored.ledger = {
      data: [{ date: "2026-07-20", amount: 120, linkedCardId: "active" }],
      fetchedAt: "2026-07-10T00:00:00.000Z",
    };
    const staleReview = await buildAuditCardRetentionReview({
      cards,
      snapshotDate: "2026-07-24",
    });
    expect(staleReview?.findings.find((finding) => finding.cardName === "Chase Sapphire Reserve")?.spend90Days).toBeNull();

    stored.ledger = {
      data: [{ date: "2026-07-20", amount: 120, linkedCardId: "active" }],
      fetchedAt: "2026-07-24T00:00:00.000Z",
    };
    const reconnectReview = await buildAuditCardRetentionReview({
      cards,
      reconnectConnectionIds: new Set(["conn-idle"]),
      snapshotDate: "2026-07-24",
    });
    expect(reconnectReview?.findings.find((finding) => finding.cardName === "Chase Sapphire Reserve")?.spend90Days).toBeNull();
  });

  it("counts captured credits against the fee", async () => {
    stored.benefits = [
      { id: "b1", cardId: "csr", cardName: "Chase Sapphire Reserve", name: "Travel credit", amount: 300, usedAmount: 300, cadence: "annual" },
      { id: "b2", cardId: "csr", cardName: "Chase Sapphire Reserve", name: "Dining credit", amount: 300, usedAmount: 300, cadence: "annual" },
    ];
    stored.ledger = { data: [], fetchedAt: null };

    const review = await buildAuditCardRetentionReview({
      cards: [card({ id: "csr", name: "Chase Sapphire Reserve", limit: 20000, annualFee: 550, ownedSince: "2022-01-01" })],
      snapshotDate: "2026-07-24",
    });

    const csr = review?.findings.find((finding) => finding.cardName === "Chase Sapphire Reserve");
    expect(csr?.creditsCaptured).toBe(600);
    expect(csr?.verdict).toBe("keep");
  });

  it("degrades to unknown usage when the ledger fails to load", async () => {
    const { getHydratedStoredTransactions } = await import("../storedTransactions.js");
    vi.mocked(getHydratedStoredTransactions).mockRejectedValueOnce(new Error("db offline"));

    const review = await buildAuditCardRetentionReview({
      cards: [card({ id: "csr", name: "Chase Sapphire Reserve", limit: 20000, annualFee: 550, ownedSince: "2022-01-01" })],
      snapshotDate: "2026-07-24",
    });

    // A load failure must not read as disuse.
    const csr = review?.findings.find((finding) => finding.cardName === "Chase Sapphire Reserve");
    expect(csr?.spend90Days).toBeNull();
    expect(csr?.verdict).not.toBe("close_candidate");
  });

  it("returns null when the portfolio is empty", async () => {
    stored.ledger = { data: [], fetchedAt: null };
    await expect(buildAuditCardRetentionReview({ cards: [] })).resolves.toBeNull();
  });
});
