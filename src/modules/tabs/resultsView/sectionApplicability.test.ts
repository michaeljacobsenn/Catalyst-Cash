import { describe, expect, it } from "vitest";

import type { AuditRecord } from "../../../types/index.js";

import {
  buildResultsInvestmentsSummary,
  buildResultsSectionApplicability,
} from "./model";

describe("resultsView section applicability", () => {
  it("marks empty investment summaries as non-applicable when no holdings or pressure are present", () => {
    const audit = {
      date: "2026-05-26",
      ts: "2026-05-26T12:00:00.000Z",
      isTest: false,
      form: { date: "2026-05-26" },
      parsed: { dashboardCard: [], consistency: {} },
    } as AuditRecord;

    const { investmentsApplicable, investmentsDataPresent, investmentsGuidanceApplicable } = buildResultsInvestmentsSummary(audit, {
      balance: "$0.00",
      asOf: "2026-05-26",
      gateStatus: "Open",
      netWorth: "$0.00",
    });

    expect(investmentsDataPresent).toBe(false);
    expect(investmentsGuidanceApplicable).toBe(false);
    expect(investmentsApplicable).toBe(false);
  });

  it("keeps investment hold guidance applicable when empty holdings meet debt pressure", () => {
    const audit = {
      date: "2026-05-26",
      ts: "2026-05-26T12:00:00.000Z",
      isTest: false,
      form: {
        date: "2026-05-26",
        debts: [{ name: "Chase", balance: 1250 }],
      },
      parsed: { dashboardCard: [], consistency: {} },
    } as AuditRecord;

    const { investmentsApplicable, investmentsDataPresent, investmentsGuidanceApplicable } = buildResultsInvestmentsSummary(audit, {
      balance: "$0.00",
      asOf: "2026-05-26",
      gateStatus: "Guarded. Safety first.",
    });

    expect(investmentsDataPresent).toBe(false);
    expect(investmentsGuidanceApplicable).toBe(true);
    expect(investmentsApplicable).toBe(true);
  });

  it("suppresses non-applicable empty result sections while preserving dated rows", () => {
    expect(
      buildResultsSectionApplicability({
        sections: {
          radar: "None",
          longRange: "0 items",
          forwardRadar: "Not applicable",
          investments: "No investment data",
        },
      })
    ).toEqual({
      radarApplicable: false,
      longRangeRadarApplicable: false,
      forwardRadarApplicable: false,
      investmentsApplicable: false,
    });

    expect(
      buildResultsSectionApplicability({
        sections: {
          radar: "None",
          longRange: "0 items",
          forwardRadar: "Not applicable",
          investments: "No investment data",
        },
        radarRows: [{ date: "2026-06-30", label: "Insurance renewal", amount: "$120.00" }],
      }).radarApplicable
    ).toBe(true);
  });
});
