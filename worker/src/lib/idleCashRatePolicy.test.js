import { describe, expect, it, vi } from "vitest";

import {
  fetchOfficialIdleCashRatePolicy,
  parseOfficialMarcusSavingsRate,
} from "./idleCashRatePolicy.js";

const OFFICIAL_FIXTURE = `
  <main>
    <h2>Online Savings Account</h2>
    <strong>3.40%</strong><span>Annual Percentage Yield</span>
    <p>Annual Percentage Yield as of July 22, 2026. APY may change at any time.</p>
    <h2>High-Yield CD</h2><strong>4.10%</strong>
  </main>
`;

describe("official idle-cash rate refresh", () => {
  it("extracts only the savings APY and its dated evidence", () => {
    expect(parseOfficialMarcusSavingsRate(OFFICIAL_FIXTURE, new Date("2026-07-22T12:00:00.000Z"))).toMatchObject({
      lastUpdated: "2026-07-22",
      maxAgeDays: 7,
      benchmarkRates: [{
        apy: 3.4,
        asOf: "2026-07-22",
        maxEligibleBalanceCents: 100_000_000,
      }],
    });
  });

  it("fails closed on stale, implausible, or structurally missing rate evidence", () => {
    expect(parseOfficialMarcusSavingsRate(OFFICIAL_FIXTURE, new Date("2026-08-01T12:00:00.000Z"))).toBeNull();
    expect(parseOfficialMarcusSavingsRate(OFFICIAL_FIXTURE.replace("3.40%", "33.40%"), new Date("2026-07-22T12:00:00.000Z"))).toBeNull();
    expect(parseOfficialMarcusSavingsRate("<main>3.40% APY</main>", new Date("2026-07-22T12:00:00.000Z"))).toBeNull();
  });

  it("uses the owned official fetch path and rejects a failed response", async () => {
    const fetchWithTimeout = vi.fn(async () => ({ ok: true, text: async () => OFFICIAL_FIXTURE }));
    await expect(fetchOfficialIdleCashRatePolicy({
      fetchWithTimeout,
      now: new Date("2026-07-22T12:00:00.000Z"),
    })).resolves.toMatchObject({ lastUpdated: "2026-07-22" });
    expect(fetchWithTimeout).toHaveBeenCalledWith(
      expect.stringContaining("marcus.com"),
      { headers: { Accept: "text/html" } },
      10_000
    );
    await expect(fetchOfficialIdleCashRatePolicy({
      fetchWithTimeout: vi.fn(async () => ({ ok: false })),
    })).rejects.toThrow("idle_cash_rate_source_fetch_failed");
  });
});
