import { describe, expect, it } from "vitest";

import type { Renewal } from "../../types/index.js";
import type { BudgetLine } from "../contexts/BudgetContext.js";
import type { TransactionRecord } from "../tabs/transactionFeed/types.js";
import { computeSpendingForecast } from "./spendingForecast.js";

const budgetLines: BudgetLine[] = [
  { id: "groceries", name: "Groceries", amount: 450, bucket: "needs", icon: "cart" },
  { id: "streaming", name: "Streaming", amount: 30, bucket: "wants", icon: "tv" },
  { id: "utilities", name: "Utilities", amount: 140, bucket: "bills", icon: "bolt" },
];

function txn(id: string, date: string, category: string, amount: number): TransactionRecord {
  return { id, date, category, amount, description: category };
}

function renewal(overrides: Partial<Renewal>): Renewal {
  return {
    id: "renewal",
    name: "Streaming Plus",
    amount: 18,
    interval: 1,
    intervalUnit: "months",
    nextDue: "2026-03-20",
    category: "subscription",
    ...overrides,
  };
}

describe("computeSpendingForecast", () => {
  it("combines historical category averages with upcoming recurring items", () => {
    const forecast = computeSpendingForecast({
      lines: budgetLines,
      transactions: [
        txn("jan-grocery", "2026-01-12", "Groceries", 300),
        txn("feb-grocery", "2026-02-12", "Groceries", 500),
        txn("mar-grocery", "2026-03-05", "Groceries", 120),
        txn("feb-stream", "2026-02-08", "Streaming", 12),
      ],
      renewals: [renewal({ id: "stream", name: "Streaming", amount: 18, nextDue: "2026-03-20" })],
      payFrequency: "monthly",
      asOfDate: "2026-03-10",
      historyMonths: 2,
    });

    expect(forecast.periodStart).toBe("2026-03-01");
    expect(forecast.periodEnd).toBe("2026-03-31");
    expect(forecast.historyMonthCount).toBe(2);
    expect(forecast.linesById.groceries.projected).toBe(400);
    expect(forecast.linesById.groceries.status).toBe("under");
    expect(forecast.linesById.streaming.projected).toBe(30);
    expect(forecast.linesById.streaming.upcomingRecurring).toBe(18);
    expect(forecast.totalProjected).toBe(430);
  });

  it("forecasts recurring-only lines when there is no transaction history", () => {
    const forecast = computeSpendingForecast({
      lines: budgetLines,
      transactions: [],
      renewals: [renewal({ id: "electric", name: "Utilities", amount: 90, category: "utilities", nextDue: "2026-03-18" })],
      payFrequency: "monthly",
      asOfDate: "2026-03-10",
    });

    expect(forecast.linesById.utilities.projected).toBe(90);
    expect(forecast.linesById.utilities.currentSpend).toBe(0);
    expect(forecast.linesById.utilities.historicalAverage).toBe(0);
    expect(forecast.linesById.utilities.status).toBe("under");
    expect(forecast.recurringItemCount).toBe(1);
  });

  it("ignores recurring items due after the forecast period", () => {
    const forecast = computeSpendingForecast({
      lines: budgetLines,
      transactions: [],
      renewals: [renewal({ id: "late", name: "Streaming", amount: 90, nextDue: "2026-04-01" })],
      payFrequency: "monthly",
      asOfDate: "2026-03-10",
    });

    expect(forecast.linesById.streaming.projected).toBe(0);
    expect(forecast.recurringItemCount).toBe(0);
    expect(forecast.buckets.wants.upcomingRecurring).toBe(0);
  });

  it("uses current month spend when it already exceeds the historical average", () => {
    const forecast = computeSpendingForecast({
      lines: budgetLines,
      transactions: [
        txn("jan-grocery", "2026-01-12", "Groceries", 200),
        txn("feb-grocery", "2026-02-12", "Groceries", 250),
        txn("mar-grocery-1", "2026-03-02", "Groceries", 320),
        txn("mar-grocery-2", "2026-03-08", "Groceries", 260),
      ],
      renewals: [],
      payFrequency: "monthly",
      asOfDate: "2026-03-10",
      historyMonths: 2,
    });

    expect(forecast.linesById.groceries.historicalAverage).toBe(225);
    expect(forecast.linesById.groceries.currentSpend).toBe(580);
    expect(forecast.linesById.groceries.projected).toBe(580);
    expect(forecast.linesById.groceries.status).toBe("over");
  });

  it("expands multiple due dates for frequent recurring items inside the month", () => {
    const forecast = computeSpendingForecast({
      lines: budgetLines,
      transactions: [],
      renewals: [renewal({ id: "weekly", name: "Groceries", amount: 25, category: "essentials", interval: 1, intervalUnit: "weeks", nextDue: "2026-03-03" })],
      payFrequency: "monthly",
      asOfDate: "2026-03-10",
    });

    expect(forecast.linesById.groceries.upcomingRecurring).toBe(100);
    expect(forecast.recurringItemCount).toBe(4);
  });

  it("excludes paused renewals until the resume date", () => {
    const beforeResume = computeSpendingForecast({
      lines: budgetLines,
      transactions: [],
      renewals: [renewal({ id: "paused", name: "Streaming", status: "paused", pausedUntil: "2026-04-05", nextActiveRenewalDate: "2026-04-05", nextDue: "2026-03-20" })],
      payFrequency: "monthly",
      asOfDate: "2026-03-10",
    });
    const resumeMonth = computeSpendingForecast({
      lines: budgetLines,
      transactions: [],
      renewals: [renewal({ id: "paused", name: "Streaming", status: "paused", pausedUntil: "2026-04-05", nextActiveRenewalDate: "2026-04-05", nextDue: "2026-03-20" })],
      payFrequency: "monthly",
      asOfDate: "2026-04-01",
    });

    expect(beforeResume.recurringItemCount).toBe(0);
    expect(beforeResume.linesById.streaming.upcomingRecurring).toBe(0);
    expect(resumeMonth.recurringItemCount).toBe(1);
    expect(resumeMonth.linesById.streaming.upcomingRecurring).toBe(18);
  });

  it("uses intro pricing until the step-up date inside projections", () => {
    const forecast = computeSpendingForecast({
      lines: budgetLines,
      transactions: [],
      renewals: [
        renewal({
          id: "weekly-trial",
          name: "Groceries",
          amount: 25,
          category: "essentials",
          interval: 1,
          intervalUnit: "weeks",
          nextDue: "2026-03-10",
          introPrice: 5,
          introEndsAt: "2026-03-24",
        }),
      ],
      payFrequency: "monthly",
      asOfDate: "2026-03-10",
    });

    expect(forecast.recurringItemCount).toBe(4);
    expect(forecast.linesById.groceries.upcomingRecurring).toBe(60);
  });
});
