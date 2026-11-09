// Hostile caller data cannot create a private TEST signing phase, writer operation or ACK.
import { describe, expect, it } from "vitest";
import * as day from "./freshness-pilot-day-state.mjs";
import { prepareOriginalPilotTestFullSigningEnvironment, readOriginalPilotTestSigningContext,
  readOriginalPilotTestAcknowledgement } from "./freshness-pilot-environment.mjs";
import { readOriginalFullRenewalEvaluationCount } from "./freshness-pilot-anchor-renewal.mjs";

describe("C185 private original signing custody refuses fabricated entry", () => {
  it.each([null, {}, Object.freeze({}), new Proxy({}, { get() { throw Error("must not inspect token fields"); } })])("refuses fabricated owner and ticket", async token => {
    await expect(day.armPilotTestObservedSigning(token)).rejects.toThrow();
    await expect(prepareOriginalPilotTestFullSigningEnvironment(token)).rejects.toThrow();
    await expect(readOriginalPilotTestSigningContext(token)).rejects.toThrow();
    expect(() => readOriginalFullRenewalEvaluationCount(token, token)).toThrow();
    expect(() => readOriginalPilotTestAcknowledgement(token, token)).toThrow();
  });
  it.each(["request", "reservation-begin", "reservation-seal", "reservation-complete", "journal-prepare", "journal-complete", "custody", "ACK", "release-prepare", "release-complete", "completion"])("%s cannot invoke payload accessors before authenticating a private handle", async phase => {
    let hooks = 0;
    const payload = new Proxy({}, { get() { hooks++; throw Error("forbidden payload access"); } });
    const token = Object.freeze({});
    const call = () => {
      if (phase === "request") return day.bindPilotTestObservedSigningRequest(token, token, payload);
      if (phase === "reservation-begin") return day.beginPilotTestObservedRecordReservation({ handle: token, binding: payload, row: payload });
      if (phase === "reservation-seal") return day.sealPilotTestObservedRecordReservation(token, payload);
      if (phase === "reservation-complete") return day.completePilotTestObservedRecordReservation(token, payload);
      if (phase === "journal-prepare") return day.preparePilotTestObservedSigningJournal(token, payload);
      if (phase === "journal-complete") return day.completePilotTestObservedSigningJournal(token, payload);
      if (phase === "custody") return day.admitPilotTestObservedCustody(token, token, payload);
      if (phase === "ACK") return day.observePilotTestOriginalAcknowledgement(token, token, payload);
      if (phase === "release-prepare") return day.preparePilotTestObservedSignedRelease(token, payload, payload);
      if (phase === "release-complete") return day.completePilotTestObservedSignedRelease(token);
      return day.inspectPilotTestObservedSigningCompletion(token, token);
    };
    // Ordinary unobserved reservation/journal preparation is a no-op; it grants no phase.
    if (["reservation-begin", "journal-prepare"].includes(phase)) expect(call()).toBe(null);
    else if (phase === "ACK") await expect(call()).rejects.toThrow();
    else expect(call).toThrow();
    expect(hooks).toBe(0);
  });
});
