import { describe, expect, it } from "vitest";

import {
  buildIssuerIndex,
  contractObligation,
  hostOf,
  isUsableSource,
  planSourceCohorts,
  sectionRows,
} from "./catalog-source-cohorts.mjs";

const REWARDS_RULE = {
  sectionId: "REWARDS_CATALOG",
  rowAdapter: "object-entries",
  rowIdField: null,
  evidence: { source: { mode: "row-field", field: "source" } },
};

const OFFERS_RULE = {
  sectionId: "PUBLIC_OFFERS",
  rowAdapter: "array-field",
  rowIdField: "id",
  evidence: { source: { mode: "row-field", field: "source" } },
};

const PICKER = {
  issuers: {
    Chase: { personal: ["Chase A", "Chase B"], business: ["Chase C"], discontinued: ["Chase D"] },
    Citi: { personal: ["Citi A"] },
  },
};

describe("source cohort planning", () => {
  it("indexes cards from every issuer group, discontinued included", () => {
    // A discontinued card still has an issuer and its row still needs a source.
    const index = buildIssuerIndex(PICKER);
    expect(index.get("Chase D")).toBe("Chase");
    expect(index.get("Chase C")).toBe("Chase");
    expect(index.get("Citi A")).toBe("Citi");
    expect(index.size).toBe(5);
  });

  it("reads rows through each section's declared adapter", () => {
    expect(sectionRows({ REWARDS_CATALOG: { "Chase A": { source: "https://chase.com/a" } } }, REWARDS_RULE))
      .toEqual([{ id: "Chase A", source: "https://chase.com/a" }]);
    expect(sectionRows({ PUBLIC_OFFERS: [{ id: "pub:one", source: "https://x.example/o" }] }, OFFERS_RULE))
      .toEqual([{ id: "pub:one", source: "https://x.example/o" }]);
  });

  it("counts only https sources as usable", () => {
    expect(isUsableSource("https://chase.com/a")).toBe(true);
    expect(isUsableSource("http://chase.com/a")).toBe(false);
    expect(isUsableSource("")).toBe(false);
    expect(isUsableSource(undefined)).toBe(false);
    expect(hostOf("https://www.chase.com/a")).toBe("chase.com");
  });

  it("groups debt by issuer and measures what one capture would bind", () => {
    const plan = planSourceCohorts({
      sections: [{
        rule: REWARDS_RULE,
        rows: [
          { id: "Chase A", source: "https://creditcards.chase.com/a" },
          { id: "Chase B", source: undefined },
          { id: "Chase C", source: "" },
          { id: "Citi A", source: undefined },
          { id: "Unknown Card", source: undefined },
        ],
      }],
      issuerIndex: buildIssuerIndex(PICKER),
    });
    expect(plan.debtRowCount).toBe(4);
    const chase = plan.cohorts.find((cohort) => cohort.issuer === "Chase");
    expect(chase.sharedCaptureRows).toBe(2);
    expect(chase.alreadyCovered).toBe(1);
    // A sibling already citing a host is evidence the source exists; it is not
    // a decision to fetch it.
    expect(chase.knownHosts).toEqual([{ host: "creditcards.chase.com", rows: 1 }]);
    // Rows no issuer index claims are the expensive tail and are counted apart
    // from the batchable work.
    expect(plan.unattributedRows).toBe(1);
    expect(plan.attributedRows).toBe(3);
  });

  it("orders by acquisition tier before size", () => {
    const plan = planSourceCohorts({
      sections: [
        { rule: { ...REWARDS_RULE, sectionId: "CARD_ART" }, rows: [
          { id: "Chase A" }, { id: "Chase B" }, { id: "Chase C" }, { id: "Chase D" },
        ] },
        { rule: REWARDS_RULE, rows: [{ id: "Citi A" }] },
      ],
      issuerIndex: buildIssuerIndex(PICKER),
    });
    // Tier 1 money-and-lifecycle work comes first even though the tier 3 cohort
    // is four times the size.
    expect(plan.cohorts[0].sectionId).toBe("REWARDS_CATALOG");
    expect(plan.cohorts[0].tier).toBe(1);
  });

  it("keeps a section with no source field out of the acquisition plan", () => {
    // Every row is in debt by construction. Declaring the field is a contract
    // change; grouping it by issuer would misrepresent it as capture work.
    const plan = planSourceCohorts({
      sections: [{
        rule: { sectionId: "LOYALTY_PROGRAMS", rowAdapter: "array-field", rowIdField: "id", evidence: { source: { mode: "absent" } } },
        rows: [{ id: "aeroplan" }, { id: "amtrak" }],
      }],
      issuerIndex: new Map(),
    });
    expect(plan.debtRowCount).toBe(0);
    expect(plan.structuralDebt).toEqual([
      expect.objectContaining({ sectionId: "LOYALTY_PROGRAMS", rowCount: 2 }),
    ]);
  });

  it("ignores a section whose class carries no source evidence at all", () => {
    const plan = planSourceCohorts({
      sections: [{
        rule: { sectionId: "VALUATIONS", rowAdapter: "array-field", rowIdField: "id", evidence: { source: { mode: null } } },
        rows: [{ id: "one" }, { id: "two" }],
      }],
      issuerIndex: new Map(),
    });
    expect(plan.debtRowCount).toBe(0);
    expect(plan.structuralDebt).toEqual([]);
  });
});

describe("coverage claims stay within what was actually established", () => {
  it("labels the ten-cohort figure as ordering, not proof", () => {
    // A common issuer does not imply a common qualifying page, and nothing here
    // has looked at one.
    const plan = planSourceCohorts({
      sections: [{ rule: REWARDS_RULE, rows: [{ id: "Chase A" }, { id: "Chase B" }, { id: "Citi A" }] }],
      issuerIndex: buildIssuerIndex(PICKER),
    });
    expect(plan.coverageClaim).toBe("POTENTIAL_RESEARCH_ORDERING_ONLY");
    expect(plan.potentialResearchCoverageRows).toBe(3);
    expect(plan).not.toHaveProperty("rowsInTopTenCaptures");
  });

  it("reads the real obligation from the contract, not from the audit's silence", () => {
    // The section audit cannot express LOYALTY_PROGRAMS' source requirement.
    // That is a gap in the audit, not an absence of obligation.
    const contract = {
      surfaces: [{
        id: "LOYALTY_PROGRAMS",
        classification: "external",
        risk: "high",
        evidenceClass: "official-program-and-partner-terms",
        sources: {
          minimumPrimarySources: 1,
          officialOnly: true,
          roleRequirements: [{ role: "PROGRAM_TERMS" }, { role: "TRANSFER_TERMS" }],
        },
      }],
    };
    expect(contractObligation(contract, "LOYALTY_PROGRAMS")).toEqual({
      surfaceId: "LOYALTY_PROGRAMS",
      classification: "external",
      risk: "high",
      evidenceClass: "official-program-and-partner-terms",
      minimumPrimarySources: 1,
      officialOnly: true,
      requiredRoles: ["PROGRAM_TERMS", "TRANSFER_TERMS"],
    });
    expect(contractObligation(contract, "NOT_A_SURFACE")).toBeNull();
  });
});
