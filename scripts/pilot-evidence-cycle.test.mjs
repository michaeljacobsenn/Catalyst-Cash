import { beforeAll, describe, expect, it } from "vitest";

import {
  DEFAULT_PILOT,
  PILOT_CREDIT_NOTICE,
  buildPilotPacket,
  loadPilotContext,
  pilotClock,
  runIsolatedPilot,
} from "./pilot-evidence-cycle.mjs";
import { buildCatalogRecordEvidence } from "./catalog-record-evidence.mjs";
import { buildCatalogRecordReceiptBridgeBundle } from "./catalog-record-receipt-bridge.mjs";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";

let context;
let clock;

beforeAll(async () => {
  context = await loadPilotContext();
  clock = pilotClock(context);
}, 120_000);

// Every adversarial run must land here: no credit, and the untouched debt.
async function expectZeroCredit(options, label) {
  const result = await runIsolatedPilot(context, options);
  expect(result.applied.verified, label).toBe(0);
  expect(result.applied.withheld, label).toBe(result.baseline.denominator);
  expect(result.applied.monetaryEligible, label).toBe(0);
  expect(result.applied.releaseBound, label).toBe(false);
  expect(result.pilotRow.state, label).toBe("EVIDENCE_DEBT");
  return result;
}

describe("isolated pilot, the legitimate 0 to 1", () => {
  let result;

  beforeAll(async () => {
    result = await runIsolatedPilot(context);
  }, 120_000);

  it("moves exactly one real record from withheld to verified", () => {
    expect(result.bridgeError).toBeNull();
    expect(result.validatorErrors).toEqual([]);
    expect(result.baseline.verified).toBe(0);
    expect(result.applied.verified).toBe(1);
    // The increment is exact. Nothing else moved.
    expect(result.applied.withheld).toBe(result.baseline.denominator - 1);
    expect(result.applied.denominator).toBe(result.baseline.denominator);
  });

  it("credits monetary eligibility only for the record that was proven", () => {
    expect(result.pilotRow.monetaryProofUnitCount).toBeGreaterThan(0);
    expect(result.pilotRow.automaticMonetaryGuidanceEligible).toBe(true);
    expect(result.applied.monetaryEligible).toBe(1);
  });

  it("delivers the exact identity, value and source hashes", () => {
    expect(result.pilotRow.recordValueHash).toBe(sha256Canonical(context.record.value));
    expect(result.pilotRow.proofTargetHash).toBe(context.proofPolicy.proofTargetHash);
    expect(result.pilotRow.adapterId).toBe(context.proofPolicy.adapterId);
    expect(result.pilotRow.deliveredSourceUrls).toEqual(context.proofPolicy.sourceUrlValues);
    expect(result.pilotRow.deliveredContentHashes).toHaveLength(1);
    expect(result.pilotRow.assertedFieldCount).toBe(context.proofPolicy.requiredAssertions.length);
  });

  it("carries a correct expiry bounded by the surface tight SLA", () => {
    const slaMs = context.contractSurface.freshness.tightDays * 24 * 60 * 60 * 1000;
    const observed = Date.parse(result.pilotRow.observedAt);
    const expires = Date.parse(result.pilotRow.expiresAt);
    expect(expires).toBeGreaterThan(observed);
    expect(expires - observed).toBeLessThanOrEqual(slaMs);
  });

  it("does not mark the surface current while a sibling record is still unproven", () => {
    // Partial progress must stay partial. One of two records proven is not a
    // current surface, and the surface counter must not move.
    expect(result.pilotSurface).toMatchObject({ verified: 1, denominator: 2, fullyCurrent: false });
    expect(result.applied.currentSurfaceCount).toBe(result.baseline.currentSurfaceCount);
  });

  it("takes zero authoritative credit", () => {
    expect(PILOT_CREDIT_NOTICE.authoritativeCredit).toBe("NONE");
    expect(result.credit.authoritativeCredit).toBe("NONE");
    // releaseBound is what would turn policy coverage into safe serving. This
    // builder cannot set it, and an isolated replay must never appear to.
    expect(result.applied.releaseBound).toBe(false);
    expect(result.applied.safeServingNumerator).toBe(result.applied.verified);
  });
});

describe("isolated pilot, adversarial cases stay at zero", () => {
  it("gives no credit for a wrong sibling identity", async () => {
    // The packet is well formed but claims to prove the other record on the
    // same surface. Borrowing a sibling's proof must not verify anything.
    const result = await runIsolatedPilot(context, {
      mutateBinding(binding) {
        binding.recordId = "deposit-insurance:US:NCUA";
      },
    });
    expect(result.applied.verified).toBe(0);
    expect(result.applied.releaseBound).toBe(false);
  }, 120_000);

  it("gives no credit for a proof target borrowed from another record", async () => {
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.proofTargetHash = "1".repeat(64);
      },
    }, "borrowed proof target");
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.recordValueHash = "2".repeat(64);
      },
    }, "borrowed record value hash");
  }, 120_000);

  // REGRESSION for the defect the September 5 review caught. This test
  // previously asserted VERIFIED and called the hole a known gap. The locator is
  // no longer allowed to stand in for the value it supposedly evidences: a
  // supported parser now re-derives the value from the source bytes and its hash
  // must equal the one the record requires.
  it("gives no credit when the extract contradicts the record it claims to prove", async () => {
    const result = await runIsolatedPilot(context, {
      extractOverrides: { coverageLimitCents: 99900000, insuredBank: "Some Other Bank" },
    });
    expect(result.applied.verified).toBe(0);
    expect(result.pilotRow.state).toBe("EVIDENCE_DEBT");
    expect(result.bridgeError).toMatch(/does not carry the asserted value/);
  }, 120_000);

  // REGRESSION for the September 5 follow-up probe. A capture stating the wrong
  // coverage limit was accepted once the coverage assertion's locator was
  // repointed at an unrelated line carrying the catalog's expected number. The
  // value was right; the field was not.
  it("gives no credit when a locator resolves the right value from the wrong field", async () => {
    const result = await runIsolatedPilot(context, {
      extractOverrides: { coverageLimitCents: 99900000 },
      extraExtractLines: ["unrelatedCoverageLimit: 25000000"],
      mutateBinding(binding) {
        const assertion = binding.assertions
          .find((entry) => entry.proofUnit === "record:/coverageLimitCents");
        assertion.locator = "unrelatedCoverageLimit: 25000000";
        assertion.locatorHash = sha256Canonical({
          sourceContentHash: assertion.sourceContentHash,
          locator: assertion.locator,
        });
      },
    });
    expect(result.applied.verified).toBe(0);
    expect(result.pilotRow.state).toBe("EVIDENCE_DEBT");
    expect(result.bridgeError).toMatch(/LOCATOR_FIELD_DOES_NOT_MATCH_ASSERTION/);
  }, 120_000);

  it("gives no credit when the capture describes a different entity", async () => {
    await expectZeroCredit({
      mutateBinding(binding) {
        for (const assertion of binding.assertions) assertion.entityKey = "deposit-insurance:US:NCUA";
      },
    }, "wrong entity key");
  }, 120_000);

  it("gives no credit for a wrong value in a single field", async () => {
    await expectZeroCredit({
      extractOverrides: { coverageLimitCents: 25000001 },
    }, "wrong value");
  }, 120_000);

  it("gives no credit for a wrong entity in a single field", async () => {
    await expectZeroCredit({
      extractOverrides: { insuredBank: "A Different Bank, N.A." },
    }, "wrong entity");
  }, 120_000);

  it("gives no credit when a unit or precision changes", async () => {
    // 250000.00 dollars is the same money as 25000000 cents, and must still fail:
    // the record's field is denominated in cents and the source must say so.
    for (const value of [250000, 25000000.0001, "25,000,000"]) {
      await expectZeroCredit({ extractOverrides: { coverageLimitCents: value } }, `unit ${value}`);
    }
  }, 240_000);

  it("gives no credit when a locator is substituted for another field's line", async () => {
    await expectZeroCredit({
      mutateBinding(binding) {
        const agency = binding.assertions.find((entry) => entry.proofUnit === "record:/agency");
        const bank = binding.assertions.find((entry) => entry.proofUnit === "record:/insuredBank");
        // Point the agency assertion at the bank's line, keeping every hash
        // internally consistent. The parser resolves the bank's value and its
        // hash will not match the agency's required hash.
        agency.locator = bank.locator;
        agency.locatorHash = sha256Canonical({
          sourceContentHash: agency.sourceContentHash,
          locator: agency.locator,
        });
      },
    }, "locator substitution");
  }, 120_000);

  it("gives no credit for an extraction no supported parser can resolve", async () => {
    const result = await runIsolatedPilot(context, { parserOverride: "handwave-v9" });
    expect(result.applied.verified).toBe(0);
    expect(result.bridgeError).toMatch(/unsupported or ambiguous/);
  }, 120_000);

  it("gives no credit for an unsupported parser or adapter contract", async () => {
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.adapterContractHash = "f".repeat(64);
      },
    }, "adapter contract mismatch");
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.adapterId = "some-other-adapter-v1";
      },
    }, "adapter id mismatch");
  }, 120_000);

  it("gives no credit when a required field assertion is absent", async () => {
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.assertions = binding.assertions.slice(1);
      },
    }, "missing assertion");
  }, 120_000);

  it("gives no credit for expired evidence", async () => {
    const expired = pilotClock(context);
    await expectZeroCredit({
      clock: { ...expired, expiresAt: expired.observedAt },
    }, "expired");
  }, 120_000);

  it("gives no credit for future-dated evidence", async () => {
    const base = pilotClock(context);
    const future = new Date(Date.parse(base.asOf) + 72 * 60 * 60 * 1000).toISOString();
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.observedAt = future;
        binding.sources[0].observedAt = future;
      },
    }, "future dated");
  }, 120_000);

  it("gives no credit when the host or redirect chain changes", async () => {
    await expectZeroCredit({ hostname: "mirror.example" }, "redirect host swap");
    await expectZeroCredit({
      mutateBinding(binding) {
        binding.sources[0].redirectHosts = ["interstitial.example"];
      },
    }, "redirect chain mismatch");
  }, 120_000);

  it("gives no credit when the stored bytes no longer match the committed hash", async () => {
    // Altered after the binding committed to a hash, which is the real attack.
    // Re-hashing the tampered bytes would be a different, self-consistent
    // capture, so the mutation deliberately happens at the artifact.
    for (const options of [
      { tamperCaptureArtifact: (bytes) => Buffer.concat([bytes, Buffer.from("<!-- tampered -->")]) },
      { tamperExtractArtifact: (bytes) => Buffer.concat([bytes, Buffer.from("extra: injected\n")]) },
    ]) {
      const result = await runIsolatedPilot(context, options);
      expect(result.bridgeError).toBeTruthy();
      expect(result.applied.verified).toBe(0);
      expect(result.applied.releaseBound).toBe(false);
    }
  }, 180_000);

  it("gives no credit without an independent judge acknowledgement", async () => {
    await expectZeroCredit({ omitJudgeAck: true }, "missing judge ack");
  }, 120_000);

  it("gives no credit when review and approval collapse into one actor", async () => {
    await expectZeroCredit({
      mutateHostPacket(packet) {
        packet.approvedBy = packet.reviewedBy;
      },
    }, "reviewer equals approver");
  }, 120_000);

  it("gives no credit when the freshness SLA is exceeded", async () => {
    const base = pilotClock(context);
    const late = new Date(Date.parse(base.observedAt) + 30 * 24 * 60 * 60 * 1000).toISOString();
    await expectZeroCredit({ asOf: late }, "sla exceeded");
  }, 120_000);
});

describe("isolated pilot, crash points and idempotency", () => {
  it("credits a replayed identical packet exactly once", async () => {
    // The crash-between-apply-and-acknowledge case: the same proof arrives
    // twice. It must not double count and must not lose the record.
    const first = await runIsolatedPilot(context);
    const second = await runIsolatedPilot(context);
    expect(first.applied.verified).toBe(1);
    expect(second.applied.verified).toBe(1);
    expect(second.applied.withheld).toBe(first.applied.withheld);
  }, 180_000);

  it("refuses a packet carrying the same binding twice", async () => {
    const evidence = await buildCatalogRecordEvidence({ root: context.root, asOf: clock.asOf });
    const duplicated = buildPilotPacket(
      { ...context, recordContractHash: evidence.recordContractHash },
      {},
    );
    expect(duplicated.binding.recordId).toBe(DEFAULT_PILOT.recordId);
    const artifacts = duplicated.packet.artifacts.map((artifact) =>
      artifact.kind !== "RECORD_BINDINGS"
        ? artifact
        : {
          ...artifact,
          bytes: Buffer.from(JSON.stringify(
            [duplicated.binding, duplicated.binding], null, 2) + "\n"),
        });
    expect(() => buildCatalogRecordReceiptBridgeBundle({ ...duplicated.packet, artifacts }))
      .toThrow();
  }, 120_000);

  it("leaves the whole denominator withheld when no packet is applied", async () => {
    // A repeated unchanged fetch, or no work at all, must never quietly clear
    // pending debt.
    const evidence = await buildCatalogRecordEvidence({ root: context.root, asOf: clock.asOf });
    expect(evidence.rawEvidence.numerator).toBe(0);
    expect(evidence.serving.withheld).toBe(evidence.rawEvidence.denominator);
    expect(evidence.serving.releaseBound).toBe(false);
  }, 120_000);

  it("reports a refused packet as zero credit rather than as a harness failure", async () => {
    const result = await runIsolatedPilot(context, {
      tamperCaptureArtifact: () => Buffer.from("unrelated bytes"),
    });
    expect(result.bridgeError).toBeTruthy();
    expect(result.applied.verified).toBe(0);
  }, 120_000);
});
