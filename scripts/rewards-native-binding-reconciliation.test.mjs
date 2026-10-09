import { describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { reconcileNativeRewardsBindings } from "./rewards-native-binding-reconciliation.mjs";

const AS_OF = "2026-09-16T17:00:00.000Z";
const OBSERVED = "2026-09-16T16:00:00.000Z";
const EXPIRES = "2026-09-17T16:00:00.000Z";

function record(recordId, overrides = {}) {
  return {
    surfaceId: "REWARDS_CATALOG",
    recordId,
    recordValueHash: sha256Canonical({ recordId }),
    adapterId: "rewards-catalog-typed-record-v2",
    adapterContractHash: "a".repeat(64),
    proofTargetHash: sha256Canonical({ recordId, proof: true }),
    sourceAuthority: "official-source",
    minimumAuthoritativeSources: 1,
    freshnessSlaDays: 1,
    evidenceDebtReasonCodes: [],
    sourceCandidates: [{ url: "https://official.example/terms" }],
    requiredAssertions: [{
      proofUnit: "record:/value", fieldPath: "/value", fieldPattern: "/value",
      role: "SOURCE_FACT", type: "string", valueHash: sha256Canonical(recordId),
    }],
    ...overrides,
  };
}

function plan(records) {
  return { records, recordSetHash: sha256Canonical(records) };
}

function binding(recordValue, overrides = {}) {
  return {
    ...recordValue,
    observedAt: OBSERVED,
    expiresAt: EXPIRES,
    sources: [{ url: "https://official.example/terms", contentHash: "b".repeat(64), captureHash: "c".repeat(64) }],
    assertions: [{
      proofUnit: "record:/value", fieldPath: "/value", fieldPattern: "/value", role: "SOURCE_FACT",
      valueHash: sha256Canonical(recordValue.recordId),
      valueType: "string", sourceIndex: 0, sourceContentHash: "b".repeat(64),
    }],
    ...overrides,
  };
}

describe("native rewards binding reconciliation; synthetic preparation only", () => {
  it("emits an outcome for every selected record and preserves independent blocking dimensions", () => {
    const ready = record("rewards-card:ready");
    const missing = record("rewards-card:missing", { evidenceDebtReasonCodes: ["SOURCE_DISCOVERY_REQUIRED"] });
    const result = reconcileNativeRewardsBindings({
      plan: plan([ready, missing]), bindings: [binding(ready)], asOf: AS_OF,
    });
    expect(result.operationalAuthorization).toBe(false);
    expect(result.bindings).toHaveLength(1);
    expect(result.outcomes).toHaveLength(2);
    expect(result.outcomes.find((outcome) => outcome.recordId === ready.recordId)).toMatchObject({
      policyStatus: "RESOLVED", bindingStatus: "MATCHED", currentnessStatus: "CURRENT",
      preparationStatus: "READY", bindingPrepared: true,
    });
    expect(result.outcomes.find((outcome) => outcome.recordId === missing.recordId)).toMatchObject({
      policyStatus: "BLOCKED", bindingStatus: "MISSING", currentnessStatus: "NOT_EVALUATED",
      preparationStatus: "BLOCKED",
      reasonCodes: expect.arrayContaining([
        "NATIVE_TO_APP_RECORD_BINDING_MISSING",
        "NATIVE_TO_APP_POLICY_BLOCKED:SOURCE_DISCOVERY_REQUIRED",
      ]),
    });
  });

  it("reports duplicate, unexpected, stale, future-invalid, wrong-source, and duplicate-assertion diagnostics", () => {
    const selected = record("rewards-card:selected");
    const unexpected = binding(record("rewards-card:unexpected"));
    const duplicate = binding(selected);
    const stale = binding(selected, { expiresAt: "2026-09-16T16:30:00.000Z" });
    const future = binding(selected, { observedAt: "2026-09-16T18:00:00.000Z" });
    const wrongSource = binding(selected, { sources: [{ url: "https://wrong.example/terms", contentHash: "b".repeat(64), captureHash: "c".repeat(64) }] });
    const duplicatedAssertion = binding(selected, { assertions: [
      ...binding(selected).assertions, structuredClone(binding(selected).assertions[0]),
    ] });
    for (const [label, bindings, reason] of [
      ["duplicate", [duplicate, structuredClone(duplicate)], "NATIVE_TO_APP_DUPLICATE_RECORD_BINDING"],
      ["stale", [stale], "NATIVE_TO_APP_STALE"],
      ["future", [future], "NATIVE_TO_APP_FUTURE_INVALID"],
      ["wrong source", [wrongSource], "NATIVE_TO_APP_SOURCE_OR_LIFECYCLE_MISMATCH"],
      ["duplicate assertion", [duplicatedAssertion], "NATIVE_TO_APP_DUPLICATE_ASSERTION"],
    ]) {
      const result = reconcileNativeRewardsBindings({ plan: plan([selected]), bindings, asOf: AS_OF });
      expect(result.outcomes[0].reasonCodes, label).toContain(reason);
      expect(result.outcomes[0].bindingPrepared, label).toBe(false);
    }
    const result = reconcileNativeRewardsBindings({ plan: plan([selected]), bindings: [unexpected], asOf: AS_OF });
    expect(result.outcomes).toHaveLength(2);
    expect(result.outcomes.find((outcome) => outcome.bindingStatus === "UNEXPECTED").reasonCodes)
      .toEqual(["NATIVE_TO_APP_UNEXPECTED_RECORD_BINDING"]);
  });

  it("refuses extra, typed-value, role, pattern, and malformed assertion profiles", () => {
    const selected = record("rewards-card:profile");
    const base = binding(selected);
    const cases = [
      ["extra", { assertions: [...base.assertions, {
        proofUnit: "record:/extra", fieldPath: "/extra", fieldPattern: "/extra", role: "SOURCE_FACT",
        valueHash: sha256Canonical("extra"), valueType: "string", sourceIndex: 0, sourceContentHash: "b".repeat(64),
      }] }, "NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH"],
      ["typed value", { assertions: [{ ...base.assertions[0], valueType: "number" }] }, "NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH"],
      ["role", { assertions: [{ ...base.assertions[0], role: "DERIVED_FACT" }] }, "NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH"],
      ["pattern", { assertions: [{ ...base.assertions[0], fieldPattern: "/other" }] }, "NATIVE_TO_APP_REQUIRED_ASSERTIONS_MISMATCH"],
    ];
    for (const [label, overrides, reason] of cases) {
      const result = reconcileNativeRewardsBindings({
        plan: plan([selected]), bindings: [binding(selected, overrides)], asOf: AS_OF,
      });
      expect(result.outcomes[0].reasonCodes, label).toContain(reason);
      expect(result.outcomes[0].bindingPrepared, label).toBe(false);
    }
    const malformed = record("rewards-card:malformed", { requiredAssertions: [{ proofUnit: "bad" }] });
    const result = reconcileNativeRewardsBindings({
      plan: plan([malformed]), bindings: [binding(malformed)], asOf: AS_OF,
    });
    expect(result.outcomes[0].reasonCodes).toContain("NATIVE_TO_APP_PLAN_ASSERTION_PROFILE_INVALID");
    expect(result.outcomes[0].bindingPrepared).toBe(false);
  });

  it("rejects uppercase or malformed content, capture, assertion, and binding hashes", () => {
    const selected = record("rewards-card:hashes");
    for (const [label, mutate] of [
      ["binding", (entry) => { entry.recordValueHash = "A".repeat(64); }],
      ["content", (entry) => { entry.sources[0].contentHash = "B".repeat(64); }],
      ["capture", (entry) => { entry.sources[0].captureHash = "short"; }],
      ["assertion value", (entry) => { entry.assertions[0].valueHash = "C".repeat(64); }],
      ["assertion source", (entry) => { entry.assertions[0].sourceContentHash = "D".repeat(64); }],
    ]) {
      const candidate = binding(selected);
      mutate(candidate);
      const result = reconcileNativeRewardsBindings({ plan: plan([selected]), bindings: [candidate], asOf: AS_OF });
      expect(result.outcomes[0].bindingPrepared, label).toBe(false);
    }
  });

  it("requires an exact hashed selected domain and rejects malformed or wildcard sources", () => {
    const selected = record("rewards-card:strict");
    expect(() => reconcileNativeRewardsBindings({
      plan: { records: [selected] }, bindings: [], asOf: AS_OF,
    })).toThrow("plan is invalid");
    expect(() => reconcileNativeRewardsBindings({
      plan: { ...plan([selected]), recordSetHash: "0".repeat(64) }, bindings: [], asOf: AS_OF,
    })).toThrow("plan is invalid");
    expect(() => reconcileNativeRewardsBindings({
      plan: plan([{ ...selected, recordId: "" }]), bindings: [], asOf: AS_OF,
    })).toThrow("plan record is invalid");
    const emptyCandidates = record("rewards-card:empty-source", { sourceCandidates: [] });
    const result = reconcileNativeRewardsBindings({
      plan: plan([emptyCandidates]), bindings: [binding(emptyCandidates)], asOf: AS_OF,
    });
    expect(result.outcomes[0].reasonCodes).toContain("NATIVE_TO_APP_SOURCE_OR_LIFECYCLE_MISMATCH");
    expect(() => reconcileNativeRewardsBindings({
      plan: plan([selected]), bindings: [{ ...binding(selected), recordId: "" }], asOf: AS_OF,
    })).toThrow("binding is invalid");
  });
});
