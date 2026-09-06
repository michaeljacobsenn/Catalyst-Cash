import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { DECISION_SECTION_SURFACES } from "../shared/recordCurrentness.js";
import {
  CONSUMER_BEHAVIOUR,
  buildConsumerMatrix,
  findGateCallSites,
} from "./freshness-consumer-matrix.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

describe("the matrix stays tied to the code", () => {
  it("declares a behaviour for every decision section, and no others", () => {
    // A section added to the runtime map with no declared behaviour would
    // otherwise appear in the matrix as an empty row.
    expect(Object.keys(CONSUMER_BEHAVIOUR).sort()).toEqual(Object.keys(DECISION_SECTION_SURFACES).sort());
  });

  it("finds gate calls that span a line break", () => {
    // shared/financialPolicy.js and financialSafetySupportResources.js both
    // wrap the argument onto its own line. A line-oriented grep reported them
    // as ungated, which would have been a false finding about two live gates.
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "consumer-matrix-"));
    try {
      fs.mkdirSync(path.join(directory, "shared"), { recursive: true });
      fs.writeFileSync(path.join(directory, "shared", "wrapped.js"),
        'const ok = isDecisionSectionRuntimeAuthorized(\n  "FINANCIAL_POLICY_CATALOG",\n);\nexport default ok;\n');
      const sites = findGateCallSites(directory, ["FINANCIAL_POLICY_CATALOG", "PUBLIC_OFFERS"]);
      expect(sites.get("FINANCIAL_POLICY_CATALOG")).toEqual([{ file: "shared/wrapped.js", calls: 1 }]);
      expect(sites.get("PUBLIC_OFFERS")).toEqual([]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("flags a section that claims the capability gate but never calls it", () => {
    const matrix = buildConsumerMatrix({
      payloadKeys: ["REWARDS_CATALOG"],
      gateSites: new Map([["REWARDS_CATALOG", []]]),
      recordDebt: new Map(),
    });
    expect(matrix.inconsistent).toEqual(["REWARDS_CATALOG"]);
  });

  it("does not flag a section that uses its own gate instead", () => {
    // A different mechanism is still a gate. Reporting it as ungated would be
    // a false alarm, and reporting it as capability-gated would be a false
    // assurance that it expires with the capability.
    const matrix = buildConsumerMatrix({
      payloadKeys: ["PUBLIC_OFFERS"],
      gateSites: new Map([["PUBLIC_OFFERS", []]]),
      recordDebt: new Map(),
    });
    expect(matrix.inconsistent).toEqual([]);
    expect(matrix.rows[0].gate).toBe("SECTION_SPECIFIC");
  });

  it("separates unproven delivery from a surface with nothing to prove", () => {
    const matrix = buildConsumerMatrix({
      payloadKeys: ["CANCELLATION_LINKS", "MERCHANT_DATABASE", "FINANCIAL_POLICY_CATALOG"],
      gateSites: new Map([
        ["CANCELLATION_LINKS", [{ file: "a.ts", calls: 1 }]],
        ["MERCHANT_DATABASE", [{ file: "b.js", calls: 1 }]],
        ["FINANCIAL_POLICY_CATALOG", [{ file: "c.js", calls: 1 }]],
      ]),
      recordDebt: new Map([
        ["CANCELLATION_LINKS", { records: 202, debt: 0 }],
        ["TAX_POLICY_TABLES", { records: 70, debt: 67 }],
      ]),
    });
    const byKey = Object.fromEntries(matrix.rows.map((row) => [row.payloadKey, row.deliveryProof]));
    expect(byKey.CANCELLATION_LINKS).toBe("LOCAL");
    // A deterministic-policy surface has no external source to prove; calling
    // that "unproven" would invent an obligation.
    expect(byKey.MERCHANT_DATABASE).toBe("NOT_RECORD_TRACKED");
    expect(byKey.FINANCIAL_POLICY_CATALOG).toBe("PARTIALLY_UNAVAILABLE");
  });

  it("reports how refresh actually happens rather than assuming a resume loop", () => {
    const matrix = buildConsumerMatrix({ payloadKeys: [], gateSites: new Map(), recordDebt: new Map() });
    expect(matrix.refresh.onRead).toMatch(/re-checks expiry on every call/);
    expect(matrix.refresh.resumeCoordinator).toMatch(/not duplicated/);
  });

  it("agrees with the live repository: every section is gated somewhere", () => {
    const payloadKeys = Object.keys(DECISION_SECTION_SURFACES).sort();
    const matrix = buildConsumerMatrix({
      payloadKeys,
      gateSites: findGateCallSites(ROOT, payloadKeys),
      recordDebt: new Map(),
    });
    expect(matrix.ungated).toEqual([]);
    expect(matrix.inconsistent).toEqual([]);
  });
});
