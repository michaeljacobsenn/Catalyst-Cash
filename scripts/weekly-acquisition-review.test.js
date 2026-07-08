import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  available,
  evaluateKillCriteria,
  trailingCompletedWeek,
  unavailable,
  weekFromEnding,
} from "./lib/weekly-acquisition-core.mjs";
import {
  amplitudeCollapsedValue,
  chartTotal,
  fetchAmplitude,
  fetchRevenueCat,
  upsertDemandLog,
} from "./weekly-acquisition-review.mjs";

const start = "2026-07-13";
const manual = (value) => available(value, "test", "manual");
const missing = unavailable("missing", "test");

function evaluate(weekEnd, overrides = {}) {
  return evaluateKillCriteria({
    experimentStart: start,
    weekEnd,
    attributableInstalls: manual(1),
    cleanInstalls: manual(50),
    repeatableGrowth: manual(false),
    growthChannel: "",
    firstAudits: manual(10),
    organicPaidConversions: manual(1),
    ...overrides,
  });
}

describe("weekly acquisition week math", () => {
  it("uses the previous completed Monday-Sunday week from a Wednesday", () => {
    expect(trailingCompletedWeek("2026-07-08")).toEqual({
      start: "2026-06-29",
      end: "2026-07-05",
    });
  });

  it("uses the immediately preceding week when run on Monday", () => {
    expect(trailingCompletedWeek("2026-07-13")).toEqual({
      start: "2026-07-06",
      end: "2026-07-12",
    });
  });

  it("builds a Monday-Sunday window from an explicit Sunday", () => {
    expect(weekFromEnding("2026-08-16")).toEqual({
      start: "2026-08-10",
      end: "2026-08-16",
    });
  });

  it("rejects a non-Sunday week ending", () => {
    expect(() => weekFromEnding("2026-08-15")).toThrow("must be a Sunday");
  });
});

describe("weekly acquisition kill criteria", () => {
  it("stays WATCH before the Day 30 boundary", () => {
    const result = evaluate("2026-08-11");
    expect(result.checkpoint).toEqual({ day: null, elapsedDays: 29 });
    expect(result.active.status).toBe("WATCH");
  });

  it("evaluates Day 30 exactly at the boundary", () => {
    const result = evaluate("2026-08-12");
    expect(result.checkpoint).toEqual({ day: 30, elapsedDays: 30 });
    expect(result.active.status).toBe("PASS");
  });

  it("triggers the Day 30 kill criterion for zero attributable installs", () => {
    const result = evaluate("2026-08-12", { attributableInstalls: manual(0) });
    expect(result.active.status).toBe("KILL-TRIGGERED");
  });

  it("keeps Day 30 on WATCH when attribution is unavailable", () => {
    const result = evaluate("2026-08-12", { attributableInstalls: missing });
    expect(result.active.status).toBe("WATCH");
  });

  it("moves from Day 30 to Day 60 at the exact boundary", () => {
    expect(evaluate("2026-09-10").checkpoint).toEqual({ day: 30, elapsedDays: 59 });
    expect(evaluate("2026-09-11").checkpoint).toEqual({ day: 60, elapsedDays: 60 });
  });

  it("passes Day 60 with at least 50 clean installs", () => {
    expect(evaluate("2026-09-11", { cleanInstalls: manual(50) }).active.status).toBe("PASS");
  });

  it("passes Day 60 on repeatable channel growth below 50 installs", () => {
    const result = evaluate("2026-09-11", {
      cleanInstalls: manual(12),
      repeatableGrowth: manual(true),
      growthChannel: "ASO",
    });
    expect(result.active.status).toBe("PASS");
    expect(result.active.evidence).toContain("ASO");
  });

  it("triggers Day 60 only when both alternatives definitively fail", () => {
    const kill = evaluate("2026-09-11", {
      cleanInstalls: manual(49),
      repeatableGrowth: manual(false),
    });
    const watch = evaluate("2026-09-11", {
      cleanInstalls: manual(49),
      repeatableGrowth: missing,
    });
    expect(kill.active.status).toBe("KILL-TRIGGERED");
    expect(watch.active.status).toBe("WATCH");
  });

  it("moves from Day 60 to Day 90 at the exact boundary", () => {
    expect(evaluate("2026-10-10").checkpoint).toEqual({ day: 60, elapsedDays: 89 });
    expect(evaluate("2026-10-11").checkpoint).toEqual({ day: 90, elapsedDays: 90 });
  });

  it("passes Day 90 at 20% activation with one organic paid conversion", () => {
    const result = evaluate("2026-10-11", {
      cleanInstalls: manual(50),
      firstAudits: manual(10),
      organicPaidConversions: manual(1),
    });
    expect(result.active.status).toBe("PASS");
    expect(result.activation).toBe(0.2);
  });

  it("triggers Day 90 when either threshold definitively fails", () => {
    const lowActivation = evaluate("2026-10-11", {
      cleanInstalls: manual(50),
      firstAudits: manual(9),
      organicPaidConversions: manual(1),
    });
    const noPaid = evaluate("2026-10-11", {
      cleanInstalls: manual(50),
      firstAudits: manual(10),
      organicPaidConversions: manual(0),
    });
    expect(lowActivation.active.status).toBe("KILL-TRIGGERED");
    expect(noPaid.active.status).toBe("KILL-TRIGGERED");
  });

  it("keeps Day 90 on WATCH when a needed threshold is unavailable and no known threshold fails", () => {
    const result = evaluate("2026-10-11", {
      cleanInstalls: manual(50),
      firstAudits: manual(10),
      organicPaidConversions: missing,
    });
    expect(result.active.status).toBe("WATCH");
  });
});

describe("demand-log upsert", () => {
  const week = { start: "2026-07-06", end: "2026-07-12" };
  const row = "| 2026-07-06 → 07-12 | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | Δ0 | 0 | test row |";

  it("seeds a mergeable fragment when the demand log is absent (CI checkout)", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "acq-review-"));
    const logPath = path.join(dir, "metrics", "demand-log.md");
    await upsertDemandLog(row, week, logPath);
    const written = await fs.readFile(logPath, "utf8");
    expect(written).toContain("Demand log fragment");
    expect(written).toContain("| Week (Mon–Sun) |");
    expect(written.trimEnd().endsWith(row)).toBe(true);
  });

  it("appends to an existing log and replaces the same week idempotently", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "acq-review-"));
    const logPath = path.join(dir, "demand-log.md");
    await fs.writeFile(logPath, "# Demand log\n\n| header |\n|---|\n| 2026-06-29 → 07-05 | old |\n", "utf8");
    await upsertDemandLog(row, week, logPath);
    await upsertDemandLog(row.replace("test row", "updated row"), week, logPath);
    const lines = (await fs.readFile(logPath, "utf8")).trimEnd().split("\n");
    expect(lines.filter((line) => line.startsWith("| 2026-07-06 → 07-12 |"))).toHaveLength(1);
    expect(lines.at(-1)).toContain("updated row");
    expect(lines.some((line) => line.startsWith("| 2026-06-29 → 07-05 |"))).toBe(true);
  });
});

describe("API response parsing and degradation", () => {
  const week = { start: "2026-06-29", end: "2026-07-05" };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("extracts a RevenueCat chart total from a summary shape", () => {
    const payload = { summary: { total: { active_delta: 2 } } };
    expect(chartTotal(payload, ["delta", "movement", "active"], "test")).toBe(2);
  });

  it("refuses an ambiguous RevenueCat aggregate instead of guessing", () => {
    const payload = { summary: { totals: { alpha_total: 5, beta_total: 7 } } };
    expect(() => chartTotal(payload, ["alpha", "beta"], "test")).toThrow("unrecognized aggregate shape");
  });

  it("extracts a collapsed Amplitude uniques value", () => {
    expect(amplitudeCollapsedValue({ data: { seriesCollapsed: [[{ value: 4 }]] } }, "app_opened")).toBe(4);
  });

  it("refuses conflicting Amplitude collapsed values instead of guessing", () => {
    const payload = { data: { seriesCollapsed: [[{ value: 4 }, { value: 9 }]] } };
    expect(() => amplitudeCollapsedValue(payload, "app_opened")).toThrow("unrecognized uniques shape");
  });

  it("marks every Amplitude event UNAVAILABLE when credentials are missing", async () => {
    vi.stubEnv("AMPLITUDE_API_KEY", "");
    vi.stubEnv("AMPLITUDE_SECRET_KEY", "");
    const result = await fetchAmplitude(week);
    expect(result.app_opened.status).toBe("unavailable");
    expect(result.app_opened.reason).toContain("AMPLITUDE_API_KEY is missing");
    expect(Object.keys(result)).toHaveLength(9);
  });

  it("refuses weeks that end before the clean-data floor", async () => {
    vi.stubEnv("AMPLITUDE_API_KEY", "key");
    vi.stubEnv("AMPLITUDE_SECRET_KEY", "secret");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchAmplitude({ start: "2026-06-15", end: "2026-06-21" });
    expect(result.app_opened.status).toBe("unavailable");
    expect(result.app_opened.reason).toContain("clean-data floor");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clips the Amplitude query start to the date floor and uses GETs only", async () => {
    vi.stubEnv("AMPLITUDE_API_KEY", "key");
    vi.stubEnv("AMPLITUDE_SECRET_KEY", "secret");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: { seriesCollapsed: [[{ value: 4 }]] },
    })));
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchAmplitude(week);

    expect(result.app_opened).toMatchObject({ status: "available", value: 4 });
    expect(result.app_opened.source).toContain("2026-07-03..2026-07-05");
    expect(fetchMock).toHaveBeenCalledTimes(9);
    for (const [url, options] of fetchMock.mock.calls) {
      expect(String(url)).toContain("start=20260703");
      expect(String(url)).toContain("end=20260705");
      expect(options?.method).toBeUndefined();
    }
  });

  it("degrades Amplitude HTTP errors to UNAVAILABLE with the reason", async () => {
    vi.stubEnv("AMPLITUDE_API_KEY", "key");
    vi.stubEnv("AMPLITUDE_SECRET_KEY", "secret");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "rate limited" }), { status: 429 })));
    const result = await fetchAmplitude(week);
    expect(result.app_opened.status).toBe("unavailable");
    expect(result.app_opened.reason).toContain("rate limited");
  });

  it("marks every RevenueCat metric UNAVAILABLE when the key is missing", async () => {
    vi.stubEnv("REVENUECAT_SECRET_KEY", "");
    const result = await fetchRevenueCat(week);
    for (const key of ["activeDelta", "newCustomers", "transactions", "revenue"]) {
      expect(result[key].status).toBe("unavailable");
      expect(result[key].reason).toContain("REVENUECAT_SECRET_KEY is missing");
    }
  });

  it("parses RevenueCat charts and metrics on the documented shapes with GETs only", async () => {
    vi.stubEnv("REVENUECAT_SECRET_KEY", "rc-key");
    vi.stubEnv("REVENUECAT_PROJECT_ID", "proj_test");
    const fetchMock = vi.fn(async (url) => {
      const target = String(url);
      if (target.includes("/charts/actives_movement")) {
        return new Response(JSON.stringify({ summary: { total: { active_delta: 2 } } }));
      }
      if (target.includes("/charts/customers_new")) {
        return new Response(JSON.stringify({ summary: { total: { new_customers: 5 } } }));
      }
      if (target.includes("/charts/revenue")) {
        return new Response(JSON.stringify({ summary: { total: { transactions: 3, revenue: 13 } } }));
      }
      if (target.includes("/metrics/revenue")) {
        return new Response(JSON.stringify({ value: 12.99 }));
      }
      throw new Error(`unexpected fetch: ${target}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchRevenueCat(week);

    expect(result.activeDelta).toMatchObject({ status: "available", value: 2 });
    expect(result.newCustomers).toMatchObject({ status: "available", value: 5 });
    expect(result.transactions).toMatchObject({ status: "available", value: 3 });
    expect(result.revenue).toMatchObject({ status: "available", value: 12.99 });
    for (const [url, options] of fetchMock.mock.calls) {
      expect(String(url)).toContain("start_date=2026-06-29");
      expect(options?.method).toBeUndefined();
    }
  });

  it("degrades a single failing RevenueCat chart without losing the others", async () => {
    vi.stubEnv("REVENUECAT_SECRET_KEY", "rc-key");
    vi.stubEnv("REVENUECAT_PROJECT_ID", "proj_test");
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const target = String(url);
      if (target.includes("/charts/actives_movement")) {
        return new Response(JSON.stringify({ message: "boom" }), { status: 500 });
      }
      if (target.includes("/charts/")) {
        return new Response(JSON.stringify({ summary: { total: { new_customers: 5, transactions: 3 } } }));
      }
      return new Response(JSON.stringify({ value: 12.99 }));
    }));

    const result = await fetchRevenueCat(week);

    expect(result.activeDelta.status).toBe("unavailable");
    expect(result.activeDelta.reason).toContain("boom");
    expect(result.newCustomers.status).toBe("available");
    expect(result.revenue).toMatchObject({ status: "available", value: 12.99 });
  });
});
