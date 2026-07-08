import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  available,
  evaluateKillCriteria,
  trailingCompletedWeek,
  unavailable,
  weekFromEnding,
} from "./lib/weekly-acquisition-core.mjs";
import { upsertDemandLog } from "./weekly-acquisition-review.mjs";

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
