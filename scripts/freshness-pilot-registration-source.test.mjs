import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OFFICIAL_HOST_APPROVER, OFFICIAL_HOST_REVIEWER, PILOT_REGISTRATION_POLICY_SHA256,
  completePilotRegistrationSource, derivePilotRegistrationTemplate, pilotRegistrationSourceId, readPilotRegistrationPolicy,
} from "./freshness-pilot-registration-source.mjs";

const POLICY = readPilotRegistrationPolicy();
const MANIFEST = JSON.parse(fs.readFileSync("catalog/option-b-pilot-manifest-two-record.json", "utf8"));
const AT = "2026-10-01T12:00:00.000Z";
const cohort = (recordId) => MANIFEST.selectedRecords.find((record) => record.recordId === recordId);

describe("pilot registration source derivation", () => {
  it("derives each cohort record's source from the pinned policy, with the capture's evidence left to derive", () => {
    for (const reviewed of POLICY.records) {
      const template = derivePilotRegistrationTemplate({ policy: POLICY, cohortRecord: cohort(reviewed.recordId), verifiedAt: AT });
      expect(template.facts).toEqual([reviewed.sourceFact]);
      expect(template.facts[0]).not.toBe(reviewed.sourceFact);
      expect(template.urls).toEqual([{ url: reviewed.sourceUrl, role: "PRIMARY", allowedHosts: [new URL(reviewed.sourceUrl).hostname],
        selector: null, contentType: "HTML" }]);
      expect(template.recipe.selectors).toEqual([]);
      expect(template.recipe.dropPatterns).toEqual([]);
      expect(template.probation).toEqual({ requiredSuccesses: 1, successfulNights: 0 });
      expect(template.sourceId).toBe(pilotRegistrationSourceId({ recordId: reviewed.recordId, sourceUrl: reviewed.sourceUrl }));
      expect(template.sourceId).toMatch(/^pilot-registration:[a-f0-9]{48}$/u);
      expect(template.metadata.officialHostAttestations).toEqual([{ hostname: reviewed.allowedHosts[0], reviewedBy: OFFICIAL_HOST_REVIEWER,
        approvedBy: OFFICIAL_HOST_APPROVER, verifiedAt: AT, expiresAt: "2027-03-30T12:00:00.000Z", evidenceHash: null }]);
    }
    expect(POLICY.records.map((record) => record.recordId).sort()).toEqual(MANIFEST.selectedRecords.map((record) => record.recordId).sort());
  });

  it("gives each record a distinct, stable id", () => {
    const ids = POLICY.records.map((record) => pilotRegistrationSourceId(record));
    expect(new Set(ids).size).toBe(ids.length);
    expect(pilotRegistrationSourceId(POLICY.records[0])).toBe(pilotRegistrationSourceId({ ...POLICY.records[0] }));
  });

  it("refuses a record outside the policy and a cohort URL the policy does not name", () => {
    expect(() => derivePilotRegistrationTemplate({ policy: POLICY, cohortRecord: { ...cohort(POLICY.records[0].recordId), recordId: "rewards-card:other" },
      verifiedAt: AT })).toThrow(expect.objectContaining({ code: "REGISTRATION_RECORD_OUTSIDE_POLICY" }));
    expect(() => derivePilotRegistrationTemplate({ policy: POLICY, cohortRecord: { ...cohort(POLICY.records[0].recordId), sourceUrl: "https://www.paypal.com/elsewhere" },
      verifiedAt: AT })).toThrow(expect.objectContaining({ code: "REGISTRATION_URL_OUTSIDE_POLICY" }));
    expect(() => derivePilotRegistrationTemplate({ policy: POLICY, cohortRecord: cohort(POLICY.records[0].recordId), verifiedAt: "yesterday" }))
      .toThrow(expect.objectContaining({ code: "REGISTRATION_TIME_INVALID" }));
  });

  it("completes the template with exactly the captured hash and refuses anything else", () => {
    const template = derivePilotRegistrationTemplate({ policy: POLICY, cohortRecord: cohort(POLICY.records[0].recordId), verifiedAt: AT });
    const completed = completePilotRegistrationSource(template, "a".repeat(64));
    expect(completed.metadata.officialHostAttestations[0].evidenceHash).toBe("a".repeat(64));
    expect({ ...completed, metadata: null }).toEqual({ ...template, metadata: null });
    expect(template.metadata.officialHostAttestations[0].evidenceHash).toBeNull();
    expect(() => completePilotRegistrationSource(completed, "b".repeat(64)))
      .toThrow(expect.objectContaining({ code: "REGISTRATION_TEMPLATE_INVALID" }));
    expect(() => completePilotRegistrationSource(template, "short")).toThrow(expect.objectContaining({ code: "REGISTRATION_EVIDENCE_HASH_INVALID" }));
  });

  it("holds the policy to its pin", () => {
    expect(PILOT_REGISTRATION_POLICY_SHA256).toBe("6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf");
    expect(() => readPilotRegistrationPolicy("catalog/pilot-record-proof-spec.json")).toThrow(expect.objectContaining({ code: "REGISTRATION_POLICY_PIN_MISMATCH" }));
  });
});
