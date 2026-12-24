// The approval-time generator for a successor grant record, over the retained 431-start history.
// Nothing here records a grant: the production approved record stays unchanged, and every record built here is a
// disposable one checked by the same resolver the admission paths use.
import { retiredPilotObservationBytes } from "./test-helpers/retired-pilot-inputs.mjs";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { RECORDED_SUCCESSOR_GRANTS, resolveApprovedLedgerGrant, validateSuccessorGrants } from "./acquisition-approved-extension.mjs";
import { buildSuccessorGrantRecord, endOfCivilDate, prepareInactiveFreshnessWindowDraft, prepareInactiveCancellationRefreshDraft } from "./acquisition-successor-grant-record.mjs";

import { A6_FRESHNESS_CAPACITY, validateA6FreshnessCapacity } from "../shared/a6FreshnessCapacity.js";

const FIXTURE_431 = new URL("./test-fixtures/approved-ledger-prefix-431.jsonl", import.meta.url);
const DAY = 86_400_000;

describe("the successor grant record, computed at approval and never applied", () => {
  const bytes = fs.readFileSync(FIXTURE_431);
  const approvedAt = new Date(Date.now() - 60_000).toISOString();
  const base = { ledgerBytes: bytes, grantId: "successor-seven-cycles-test", requestStarts: 678, approvedAt,
    effectiveFrom: approvedAt, approvalReference: "disposable TEST record; not an approval" };

  it("builds the recommended 678 programme over the retained history and the resolver puts it in force", () => {
    const civil = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10);
    const { record, sourceLine } = buildSuccessorGrantRecord({ ...base, lastCycleCivilDate: civil });
    expect(record).toMatchObject({ requestStarts: 678, browserSeconds: 1800, predecessorGrantId: "approved-extension-600-20260910",
      baselineLines: 431, expiresAt: new Date(endOfCivilDate(civil)).toISOString() });
    expect(resolveApprovedLedgerGrant(bytes, { successors: [record], now: new Date(approvedAt) }).ceilings.requestStarts).toBe(678);
    expect(sourceLine).toContain('"requestStarts":678');
    // The live chain is untouched.
    expect(RECORDED_SUCCESSOR_GRANTS).toMatchObject([{ grantId: "approved-catalog-refresh-1250-20261004", requestStarts: 1250 }]);
  });

  it("expires at the earlier of the last cycle's civil midnight and 45 days", () => {
    const far = new Date(Date.now() + 90 * DAY).toISOString().slice(0, 10);
    const { record } = buildSuccessorGrantRecord({ ...base, lastCycleCivilDate: far });
    expect(Date.parse(record.expiresAt) - Date.parse(record.effectiveFrom)).toBe(45 * DAY);
  });

  it("the end of a civil date is the next local midnight, across both offsets of the zone", () => {
    expect(new Date(endOfCivilDate("2026-10-05")).toISOString()).toBe("2026-10-06T04:00:00.000Z");
    expect(new Date(endOfCivilDate("2026-12-05")).toISOString()).toBe("2026-12-06T05:00:00.000Z");
    expect(new Date(endOfCivilDate("2026-11-01")).toISOString()).toBe("2026-11-02T05:00:00.000Z");
  });

  it("refuses an impossible civil date rather than rolling it into the next month (review F8)", () => {
    for (const civil of ["2026-02-30", "2026-13-01", "2026-04-31", "2026-9-01"]) {
      expect(() => endOfCivilDate(civil)).toThrow(expect.objectContaining({ code: "CIVIL_DATE_INVALID" }));
    }
  });

  it("a second link's source line carries the whole recorded chain (review F8)", () => {
    const first = buildSuccessorGrantRecord({ ...base, lastCycleCivilDate: new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10) }).record;
    const effectiveFrom = first.expiresAt;
    const second = buildSuccessorGrantRecord({ ...base, grantId: "successor-second-link-test", requestStarts: 700,
      predecessorGrantId: first.grantId, predecessors: [first], approvedAt: effectiveFrom, effectiveFrom,
      lastCycleCivilDate: new Date(Date.parse(effectiveFrom) + 5 * DAY).toISOString().slice(0, 10) });
    expect(second.sourceLine).toContain(JSON.stringify(first));
    expect(second.sourceLine).toContain(JSON.stringify(second.record));
  });

  it("refuses what the resolver would refuse: a ceiling that does not raise 600, a torn ledger, a non-canonical instant", () => {
    const civil = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10);
    expect(() => buildSuccessorGrantRecord({ ...base, lastCycleCivilDate: civil, requestStarts: 600 })).toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
    expect(() => buildSuccessorGrantRecord({ ...base, lastCycleCivilDate: civil, ledgerBytes: bytes.subarray(0, bytes.length - 1) }))
      .toThrow(expect.objectContaining({ code: "LEDGER_BYTES_INVALID" }));
    expect(() => buildSuccessorGrantRecord({ ...base, lastCycleCivilDate: civil, approvedAt: "2026-10-01" }))
      .toThrow(expect.objectContaining({ code: "INSTANT_INVALID" }));
    const changed = Buffer.from(bytes);
    changed[10] ^= 1;
    expect(() => buildSuccessorGrantRecord({ ...base, lastCycleCivilDate: civil, ledgerBytes: changed }))
      .toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_CONTINUITY_FAILED" }));
  });
});


describe("inactive prospective window intake preserves actual authority", () => {
  const ledgerBytes = fs.readFileSync(new URL("./test-fixtures/approved-ledger-prefix-884.jsonl", import.meta.url));
  const cancellationUrls = JSON.parse(retiredPilotObservationBytes())
    .observations.map(row => row.url);
  const input = { ledgerBytes, cancellationUrls };

  it("prepares the exact distinct inactive snapshot and independently bounded phase model", () => {
    const before = Buffer.from(ledgerBytes), history = JSON.stringify(RECORDED_SUCCESSOR_GRANTS);
    const draft = prepareInactiveFreshnessWindowDraft(input);
    expect(draft).toMatchObject({ state: "INACTIVE", executionAuthority: false, grant: null,
      approvedAt: null, effectiveFrom: null, expiresAt: null,
      snapshot: { starts: 884, programmeStarts: 0, nonProgrammeStarts: 884 },
      design: { operatingCeilingBefore: 913, proposedOperatingCeiling: 1133, overallCeiling: 1250,
        maximumNewStarts: 249, generalMaximum: 245, programmeMaximum: 4, reservation: 103,
        phaseMaxima: { integration: 237, registrationOnePay: 2, registrationPayPal: 2, anchor: 4, scoped: 4, scopedGroups: [2, 2] } },
      constraints: { bootstrapFirstHopMinimum: 6, generalMinimum: 4, programmeMinimum: 2, noPhaseBorrowing: true } });
    expect(draft.cancellationUrls).toHaveLength(137);
    expect(draft.pilotUrls).toEqual(["https://www.onepay.com/credit-card",
      "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard"]);
    expect(draft.attribution.scopedCampaigns).toEqual(["approved-option-b-two-record-pilot-20260929-group-0",
      "approved-option-b-two-record-pilot-20260929-group-1"]);
    expect(draft.attribution.anchor).toBe("GENERAL");
    expect(draft.design.generalMaximum + draft.design.programmeMaximum).toBe(draft.design.maximumNewStarts);
    expect(draft.snapshot.starts + draft.design.maximumNewStarts).toBe(draft.design.proposedOperatingCeiling);
    expect(ledgerBytes.equals(before)).toBe(true); expect(JSON.stringify(RECORDED_SUCCESSOR_GRANTS)).toBe(history);
    expect(draft).not.toHaveProperty("sourceLine"); expect(draft).not.toHaveProperty("record");
  });

  it("cannot become live capacity or an equal-ceiling successor, and leaves the real resolver expired", () => {
    const draft = prepareInactiveFreshnessWindowDraft(input);
    expect(() => validateA6FreshnessCapacity(draft)).toThrow("a6_freshness_capacity_invalid");
    expect(() => validateA6FreshnessCapacity(draft.design)).toThrow("a6_freshness_capacity_invalid");
    expect(() => validateSuccessorGrants([draft])).toThrow(expect.objectContaining({ code: "ACQUISITION_GRANT_INVALID" }));
    expect(resolveApprovedLedgerGrant(ledgerBytes, { now: new Date("2026-10-14T00:00:00.000Z") }))
      .toMatchObject({ grantId: "approved-extension-600-20260910", ceilings: { requestStarts: 600 } });
    expect(A6_FRESHNESS_CAPACITY.globalCeiling).toBe(1250);
    expect(A6_FRESHNESS_CAPACITY.expiresAt).toBe("2026-10-07T14:45:00.000Z");
  });

  it("keeps the returned phase limits, URLs, snapshot and historical records immutable", () => {
    const draft = prepareInactiveFreshnessWindowDraft(input);
    for (const mutate of [
      () => { draft.executionAuthority = true; },
      () => { draft.design.phaseMaxima.scopedGroups[0] = 10; },
      () => { draft.snapshot.starts = 0; },
      () => { draft.cancellationUrls.push("https://extra.invalid"); },
      () => { draft.retainedGrantHistory[0].expiresAt = "2099-01-01T00:00:00.000Z"; },
    ]) expect(mutate).toThrow(TypeError);
  });

  it.each(["torn", "rewritten", "appended", "empty"])("refuses %s ledger bytes instead of resetting or rebasing usage", kind => {
    let bytes = Buffer.from(ledgerBytes);
    if (kind === "torn") bytes = bytes.subarray(0, -1);
    if (kind === "rewritten") bytes[30] ^= 1;
    if (kind === "appended") bytes = Buffer.concat([bytes, Buffer.from(JSON.stringify({ type: "START", at: "2026-10-14T00:00:00.000Z", campaign: "TEST:later-usage" }) + "\n")]);
    if (kind === "empty") bytes = Buffer.alloc(0);
    expect(() => prepareInactiveFreshnessWindowDraft({ ...input, ledgerBytes: bytes }))
      .toThrow(expect.objectContaining({ code: "INACTIVE_WINDOW_LEDGER_SNAPSHOT_CHANGED" }));
  });

  it.each(["missing", "extra", "duplicate", "substituted"])("refuses %s URL targets without an invented scope", kind => {
    const urls = [...cancellationUrls];
    if (kind === "missing") urls.pop();
    if (kind === "extra") urls.push("https://extra.invalid");
    if (kind === "duplicate") urls[0] = urls[1];
    if (kind === "substituted") urls[0] = "https://extra.invalid";
    expect(() => prepareInactiveFreshnessWindowDraft({ ...input, cancellationUrls: urls }))
      .toThrow(expect.objectContaining({ code: "INACTIVE_WINDOW_TARGET_SET_CHANGED" }));
  });

  it.each(["approvedAt", "effectiveFrom", "requestStarts", "operatingCeiling", "approvalReference"])("refuses caller-provided %s authority fields", key => {
      expect(() => prepareInactiveFreshnessWindowDraft({ ...input, [key]: "caller-override" }))
        .toThrow(expect.objectContaining({ code: "INACTIVE_WINDOW_INPUT_INVALID" }));
    });
});

it("C249 refresh draft refuses accessors and proxies before I/O and never becomes a grant", () => {
  let traps = 0;
  const proxy = new Proxy({}, { getPrototypeOf() { traps++; return Object.prototype; }, ownKeys() { traps++; return []; } });
  const accessor = { journalPath: "/never-read", records: [], get ledgerBytes() { traps++; return Buffer.alloc(0); } };
  for (const input of [proxy, accessor, {}, { journalPath: "/never-read", records: [], ledgerBytes: Buffer.alloc(0) }])
    expect(() => prepareInactiveCancellationRefreshDraft(input)).toThrow();
  expect(traps).toBe(0);
});
