import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DECISION_RUNTIME_PAYLOAD_KEYS,
  getDecisionRuntimeRevision,
  getDecisionSectionRuntimeAuthorization,
  grantDecisionSectionRuntimeAuthorization,
  isDecisionSectionRuntimeAuthorized,
  revokeAllDecisionSectionRuntimeAuthorizations,
  revokeDecisionSectionRuntimeAuthorization,
  getSoonestDecisionRuntimeExpiry,
  subscribeDecisionRuntimeAuthorizations,
} from "./recordCurrentnessRuntime.js";
import { DECISION_SECTION_SURFACES } from "./recordCurrentness.js";

const NOW = new Date("2026-07-28T12:00:00.000Z");
const CAPABILITY = Object.freeze({
  payloadKey: "FINANCIAL_POLICY_CATALOG",
  releaseId: "release-v19.1-test",
  payloadValueHash: "a".repeat(64),
  expiresAt: "2026-07-28T13:00:00.000Z",
});

afterEach(() => revokeAllDecisionSectionRuntimeAuthorizations());

describe("record-currentness runtime authorization", () => {
  it("derives exact runtime closure from the signed decision-section contract", () => {
    expect(DECISION_RUNTIME_PAYLOAD_KEYS)
      .toEqual(Object.keys(DECISION_SECTION_SURFACES).sort());
    expect(DECISION_RUNTIME_PAYLOAD_KEYS).toHaveLength(13);
  });

  it("grants a release-bound capability only until its exact expiry", () => {
    expect(grantDecisionSectionRuntimeAuthorization(CAPABILITY, { now: NOW })).toBe(true);
    expect(isDecisionSectionRuntimeAuthorized(CAPABILITY.payloadKey, { now: NOW })).toBe(true);
    expect(getDecisionSectionRuntimeAuthorization(CAPABILITY.payloadKey, { now: NOW }))
      .toMatchObject(CAPABILITY);
    expect(isDecisionSectionRuntimeAuthorized(CAPABILITY.payloadKey, {
      now: new Date(CAPABILITY.expiresAt),
    })).toBe(false);
    expect(getDecisionSectionRuntimeAuthorization(CAPABILITY.payloadKey, { now: NOW }))
      .toBeNull();
  });

  it("rejects fabricated, unknown, malformed, or already-expired capabilities", () => {
    expect(grantDecisionSectionRuntimeAuthorization({
      ...CAPABILITY,
      payloadKey: "UNKNOWN_SECTION",
    }, { now: NOW })).toBe(false);
    expect(grantDecisionSectionRuntimeAuthorization({
      ...CAPABILITY,
      payloadValueHash: "not-a-hash",
    }, { now: NOW })).toBe(false);
    expect(grantDecisionSectionRuntimeAuthorization({
      ...CAPABILITY,
      expiresAt: NOW.toISOString(),
    }, { now: NOW })).toBe(false);
    expect(isDecisionSectionRuntimeAuthorized(CAPABILITY.payloadKey, { now: NOW })).toBe(false);
  });

  it("supports one-key and all-key revocation", () => {
    expect(grantDecisionSectionRuntimeAuthorization(CAPABILITY, { now: NOW })).toBe(true);
    revokeDecisionSectionRuntimeAuthorization(CAPABILITY.payloadKey);
    expect(isDecisionSectionRuntimeAuthorized(CAPABILITY.payloadKey, { now: NOW })).toBe(false);

    for (const payloadKey of DECISION_RUNTIME_PAYLOAD_KEYS) {
      expect(grantDecisionSectionRuntimeAuthorization({
        ...CAPABILITY,
        payloadKey,
      }, { now: NOW })).toBe(true);
    }
    revokeAllDecisionSectionRuntimeAuthorizations();
    expect(DECISION_RUNTIME_PAYLOAD_KEYS.every((payloadKey) =>
      !isDecisionSectionRuntimeAuthorized(payloadKey, { now: NOW }))).toBe(true);
  });

  it("reports the soonest live expiry, and nothing when none is held", () => {
    // The refresh coordinator schedules against this so a reachable client
    // renews before a grant lapses rather than after.
    expect(getSoonestDecisionRuntimeExpiry()).toBeNull();
    expect(grantDecisionSectionRuntimeAuthorization(CAPABILITY, { now: NOW })).toBe(true);
    expect(getSoonestDecisionRuntimeExpiry()).toBe(Date.parse(CAPABILITY.expiresAt));
    revokeAllDecisionSectionRuntimeAuthorizations();
    expect(getSoonestDecisionRuntimeExpiry()).toBeNull();
  });

  it("notifies subscribers when capabilities change or expire", () => {
    const listener = vi.fn();
    const initialRevision = getDecisionRuntimeRevision();
    const unsubscribe = subscribeDecisionRuntimeAuthorizations(listener);

    expect(grantDecisionSectionRuntimeAuthorization(CAPABILITY, { now: NOW })).toBe(true);
    expect(getDecisionRuntimeRevision()).toBe(initialRevision + 1);
    expect(listener).toHaveBeenCalledTimes(1);

    expect(isDecisionSectionRuntimeAuthorized(CAPABILITY.payloadKey, {
      now: new Date(CAPABILITY.expiresAt),
    })).toBe(false);
    expect(getDecisionRuntimeRevision()).toBe(initialRevision + 2);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    expect(grantDecisionSectionRuntimeAuthorization(CAPABILITY, { now: NOW })).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
