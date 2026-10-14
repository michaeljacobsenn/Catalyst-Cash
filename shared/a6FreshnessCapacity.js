// Direct approval is dated October 5; its original receipt instant was not exposed.
// recordedAt/effectiveFrom are the actual prospective record time, never a backdated receipt.
// Capacity ends at the existing October 7 expiry; this creates no capture or execution authority.
export const A6_FRESHNESS_CAPACITY = Object.freeze({
  "schemaVersion": 1,
  "type": "a6-freshness-capacity-binding",
  "grantId": "approved-freshness-accounting-1250-20261005",
  "predecessorGrantId": "approved-extension-600-20260910",
  "approvalReference": "Direct user message 2026-10-05 in Codex parent /root: Approve the freshness accounting correction and 103-request reservation within the existing 1,250 ceiling, preserving all usage and existing pilot limits. Proceed with implementation, qualification and the required Worker deployment.",
  "approvedDate": "2026-10-05",
  "approvalReceivedAt": null,
  "recordedAt": "2026-10-05T21:06:49.549Z",
  "effectiveFrom": "2026-10-05T21:06:49.549Z",
  "expiresAt": "2026-10-07T14:45:00.000Z",
  "ledgerPath": "/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/acquisition-ledger.jsonl",
  "baselineLines": 870,
  "baselineStarts": 870,
  "baselineSha256": "60e0139a262ae2c754ff3bad8a39ba739ecafeca98ad487aa17e6a3eb030401b",
  "globalCeiling": 1250,
  "programmeStarts": 72,
  "reserveStarts": 31,
  "reservationStarts": 103,
  "scope": "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY",
  "futurePilotMaxStarts": 20,
  "futureGroupMaxStarts": 10
});

export function validateA6FreshnessCapacity(value) {
  const approved = A6_FRESHNESS_CAPACITY;
  if (!value || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join("\n") !== Object.keys(approved).sort().join("\n")
    || Object.keys(approved).some(key => value[key] !== approved[key])) {
    throw new TypeError("a6_freshness_capacity_invalid");
  }
  return approved;
}


// Reviewed design only. There is no approval instant, grant, active window or resolver override.
export const A6_PROSPECTIVE_WINDOW_DESIGN = Object.freeze({
  schemaVersion: 1, type: "a6-prospective-window-design", state: "INACTIVE", executionAuthority: false,
  sourceIntakeSha256: "ed85cf399837e5e2b760bce256d14670787c5218268e7805ab9e397f9261faf0",
  cancellationUrlSetSha256: "42ee079c11cde638ec85cb29abc6c0a0a39800d0ec74891f6139718057c0cca0",
  baselineStarts: 884, baselineSha256: "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd",
  operatingCeilingBefore: 913, proposedOperatingCeiling: 1133, overallCeiling: 1250,
  maximumNewStarts: 249, generalMaximum: 245, programmeMaximum: 4, reservation: 103,
  maximumWindowMsAfterExplicitApproval: 86400000,
  phaseMaxima: Object.freeze({ integration: 237, registrationOnePay: 2, registrationPayPal: 2,
    anchor: 4, scoped: 4, scopedGroups: Object.freeze([2, 2]) }),
});
