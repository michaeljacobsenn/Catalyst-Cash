import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { DECISION_SECTION_SURFACES } from "../shared/recordCurrentness.js";
import {
  CONSUMER_BEHAVIOUR,
  buildConsumerMatrix,
  findGateCallSites,
} from "./freshness-consumer-matrix.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
      recordInventory: { available: true, reason: null, bySurface: new Map([["X", { records: 1, debt: 0 }]]) },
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
      recordInventory: { available: true, reason: null, bySurface: new Map([["X", { records: 1, debt: 0 }]]) },
    });
    expect(matrix.inconsistent).toEqual([]);
    expect(matrix.rows[0].gate).toBe("SECTION_SPECIFIC");
  });

  it("separates source readiness from delivery, and never claims delivery", () => {
    const matrix = buildConsumerMatrix({
      payloadKeys: ["CANCELLATION_LINKS", "MERCHANT_DATABASE", "FINANCIAL_POLICY_CATALOG"],
      gateSites: new Map([
        ["CANCELLATION_LINKS", [{ file: "a.ts", calls: 1 }]],
        ["MERCHANT_DATABASE", [{ file: "b.js", calls: 1 }]],
        ["FINANCIAL_POLICY_CATALOG", [{ file: "c.js", calls: 1 }]],
      ]),
      recordInventory: {
        available: true,
        reason: null,
        bySurface: new Map([
          ["CANCELLATION_LINKS", { records: 202, debt: 0 }],
          ["TAX_POLICY_TABLES", { records: 70, debt: 67 }],
        ]),
      },
    });
    const byKey = Object.fromEntries(matrix.rows.map((row) => [row.payloadKey, row.sourceReadiness]));
    // transportEligible means a usable source strategy exists. It is not
    // evidence, and it is not delivery.
    expect(byKey.CANCELLATION_LINKS).toBe("ALL_RECORDS_HAVE_A_SOURCE_STRATEGY");
    expect(byKey.MERCHANT_DATABASE).toBe("NOT_IN_RECORD_INVENTORY");
    expect(byKey.FINANCIAL_POLICY_CATALOG).toBe("SOURCE_DISCOVERY_OUTSTANDING");
    // No row claims delivery, whatever its readiness.
    expect(matrix.rows.every((row) => row.deliveryProof === "NOT_ESTABLISHED_LOCALLY")).toBe(true);
  });

  it("keeps expiry enforcement separate from obtaining a newer release", () => {
    // Enforcing an expiry is not acquiring an update. An app that reliably does
    // the first can still never do the second, and one "refresh" heading hid
    // that.
    const matrix = buildConsumerMatrix({
      payloadKeys: [],
      gateSites: new Map(),
      recordInventory: { available: true, reason: null, bySurface: new Map([["X", { records: 1, debt: 0 }]]) },
    });
    expect(matrix.expiryEnforcement.onRead).toMatch(/re-checks expiry on every call/);
    expect(matrix.releaseAcquisition.established).toBe(false);
    expect(matrix).not.toHaveProperty("refresh");
  });

  it("labels gate call sites as candidates rather than proof of guarding", () => {
    const matrix = buildConsumerMatrix({
      payloadKeys: ["REWARDS_CATALOG"],
      gateSites: new Map([["REWARDS_CATALOG", [{ file: "a.js", calls: 1 }]]]),
      recordInventory: { available: true, reason: null, bySurface: new Map([["REWARDS_CATALOG", { records: 1, debt: 0 }]]) },
    });
    // A grep finds where the gate is called, not that every consumer passes
    // through one.
    expect(matrix.rows[0].candidateGuardCallSites).toHaveLength(1);
    expect(matrix.rows[0]).not.toHaveProperty("gateCallSites");
  });

  it("keeps an unusable record inventory unknown instead of finished", () => {
    for (const inventory of [
      { available: false, reason: "watch plan threw", bySurface: new Map() },
      { available: false, reason: "the record watch plan produced no surfaces", bySurface: new Map() },
    ]) {
      const matrix = buildConsumerMatrix({
        payloadKeys: ["CANCELLATION_LINKS"],
        gateSites: new Map([["CANCELLATION_LINKS", [{ file: "a.ts", calls: 1 }]]]),
        recordInventory: inventory,
      });
      // Not NOT_IN_RECORD_INVENTORY: that reads as a finished state and would
      // turn a broken inventory into a clean matrix.
      expect(matrix.rows[0].sourceReadiness).toBe("UNKNOWN");
      expect(matrix.rows[0].recordCount).toBeNull();
      expect(matrix.recordInventoryAvailable).toBe(false);
    }
  });

  it("agrees with the live repository: every section is gated somewhere", () => {
    const payloadKeys = Object.keys(DECISION_SECTION_SURFACES).sort();
    const matrix = buildConsumerMatrix({
      payloadKeys,
      gateSites: findGateCallSites(ROOT, payloadKeys),
      recordInventory: { available: true, reason: null, bySurface: new Map([["X", { records: 1, debt: 0 }]]) },
    });
    expect(matrix.ungated).toEqual([]);
    expect(matrix.inconsistent).toEqual([]);
  });
});
