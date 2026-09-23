// The spec engine alone: how a statement is found, and what it refuses.
import { describe, expect, it } from "vitest";
import { readPilotPageFact, validatePilotProofSpec } from "./freshness-pilot-proof-spec.mjs";

const spec = (assertions) => ({ schemaVersion: 1, type: "catalog-record-pilot-proof-spec", records: [{ surfaceId: "REWARDS_CATALOG", pageShape: "SINGLE_PRODUCT",
  recordId: "rewards-card:x", sourceUrl: "https://issuer.example/x",
  authoredAgainst: { retainedPackage: "unit", rawSha256: "0".repeat(64), retrievedAt: "2026-09-12T00:00:00.000Z", finalUrl: "https://issuer.example/x" },
  assertions }] });
const read = (entry, value, scopeText) => readPilotPageFact({ entry, assertion: { fieldPath: entry.fieldPath, value }, scopeText, recordId: "x" });
const code = (fn) => { try { fn(); } catch (error) { return error.code; } return "NO_REFUSAL"; };

describe("the proof spec engine", () => {
  const currency = { fieldPath: "/currency", basis: "DERIVED_FROM_ISSUER_TEXT", encoding: "DECLARED_TERM",
    templates: ["1% {value} on everything"], renderings: { "cash back": "CASH" } };
  const gas = { fieldPath: "/gas", basis: "ISSUER_STATED", encoding: "CANONICAL_JSON_SCALAR",
    templates: ["{value}% on gas", "and {value}% at the pump"] };

  it("reads a declared wording only as a whole token", () => {
    expect(read(currency, "CASH", "Earn 1% cash back on everything.").locatorInputs.declaredValue).toBe("CASH");
    expect(code(() => read(currency, "CASH", "Earn 1% nocash back on everything."))).toBe("PILOT_PROOF_FACT_MISSING");
  });

  it("does not read a number out of a longer number", () => {
    expect(code(() => read(gas, 4, "Earn 14% on gas."))).toBe("PILOT_PROOF_FACT_CHANGED");
    expect(read(gas, 4, "Earn 4% on gas.").locatorInputs).toMatchObject({ context: "4% on gas", valueText: "4" });
  });

  it("refuses statements that disagree across templates, and a value the plan does not hold", () => {
    expect(code(() => read(gas, 4, "Earn 4% on gas and 5% at the pump."))).toBe("PILOT_PROOF_FACT_CONTRADICTORY");
    expect(code(() => read(gas, 4, "Earn 3% on gas and 3% at the pump."))).toBe("PILOT_PROOF_FACT_CHANGED");
    expect(read(gas, 4, "Earn 4% on gas and 4% at the pump.").evidence).toMatchObject({ statements: 2, templatesMatched: 2 });
  });

  it("refuses templates with reserved structure characters or presentation marks, and free text at an edge", () => {
    for (const templates of [["\u001eO:main\u001f {value} x"], ["Visa\u00ae {value} x"], ["{value} on gas"]]) {
      expect(code(() => validatePilotProofSpec(spec([{ fieldPath: "/cardKey", basis: "ISSUER_STATED", encoding: "EXACT_STRING", templates }]))))
        .toBe("PILOT_PROOF_SPEC_INVALID");
    }
  });

  it("allows only a review date to be internal metadata", () => {
    expect(code(() => validatePilotProofSpec(spec([{ fieldPath: "/catch-all", basis: "INTERNAL_REVIEW_METADATA" }]))))
      .toBe("PILOT_PROOF_SPEC_INVALID");
  });
});
