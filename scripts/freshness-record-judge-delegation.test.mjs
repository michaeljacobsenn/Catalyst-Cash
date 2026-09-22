// The bounded record-judge delegation, with disposable TEST keys and an inactive document.
//
// Nothing here issues, installs or activates anything: the delegations are built in memory,
// signed with Ed25519 keys generated for the test and discarded with it. What is under test is
// the line the delegation draws — deterministic re-affirmation of an unchanged configuration is
// permitted; a change in what is being approved is refused and named.
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  validateRecordJudgeDelegation, authorizeDelegatedRecordJudgeSigning, delegatedRecordJudgeSigner,
  delegationCoreHash, delegationSigningBytes, assertionSetHash, isValidatedDelegation,
  DELEGATED_APPROVAL_CONDITIONS, DELEGATION_TYPE, DELEGATION_CAPABILITY, DELEGATION_AUTHORIZATION_TYPE,
} from "./freshness-record-judge-delegation.mjs";

const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const SNAPSHOT = "4".repeat(40);
const NOW = new Date("2026-09-22T12:00:00.000Z");
const STATE_ROOT = "/pilot/control-v19/bounded-pilot";

function testRoleKey(principalId) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    credentialId: "test-" + principalId, principalId,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    validFrom: "2026-09-01T00:00:00.000Z", validUntil: "2026-12-01T00:00:00.000Z",
    privateKey,
  };
}

const ASSERTIONS = [{ fieldPath: "/cardKey", value: "pilot-card" }, { fieldPath: "/rate", value: 1.5 }];

function baselineRecord(index) {
  return {
    surfaceId: "REWARDS_CATALOG", recordId: "rewards-card:pilot-" + index,
    recordValueHash: sha("value-" + index), proofTargetHash: sha("target-" + index),
    adapterId: "pilot-html-v2", adapterContractHash: sha("adapter"),
    sourceId: "pilot-source-" + index, sourceUrl: `https://issuer-${index}.example/card`,
    redirectHosts: [`issuer-${index}.example`],
    finalUrl: `https://issuer-${index}.example/card`,
    sourceRole: "PRIMARY", registryEntryHash: sha("registry-" + index),
    captureKind: "WATCHER_RAW_RESPONSE_BYTES", captureMediaType: "text/html",
    extractionAlgorithm: "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2", extractionContractHash: sha("extraction"),
    officialHostApprovalHash: sha("approval-" + index),
    sourceAuthority: "official-issuer-product-or-program-terms", bindingSchemaVersion: 4,
    assertionSetHash: assertionSetHash(ASSERTIONS),
    maxEvidenceLifetimeMs: 86_400_000,
  };
}

function signedDelegation({ roleKeys, overrides = {}, coreOverrides = {} } = {}) {
  const core = {
    schemaVersion: 1, type: DELEGATION_TYPE, delegationId: "pilot-record-judge-delegation-1",
    ownerPrincipalId: "catalystcash-mac-cycle", ownerEpoch: 1,
    timezone: "America/New_York", maxAnchorsPerCivilDay: 1,
    appSnapshotCommit: SNAPSHOT, releaseClass: "SCOPED_PILOT", stateRoot: STATE_ROOT,
    windowStart: "2026-09-20T00:00:00.000Z", windowEnd: "2026-10-15T00:00:00.000Z",
    baseline: [baselineRecord(0), baselineRecord(1)],
    ...coreOverrides,
  };
  const coreHash = delegationCoreHash(core);
  const authorize = (role, name) => {
    const key = roleKeys[name];
    const authorization = {
      schemaVersion: 1, type: DELEGATION_AUTHORIZATION_TYPE, role, capability: DELEGATION_CAPABILITY,
      delegationId: core.delegationId, delegationCoreHash: coreHash,
      credentialId: key.credentialId, principalId: key.principalId,
      issuedAt: "2026-09-21T00:00:00.000Z", expiresAt: "2026-10-14T00:00:00.000Z",
      nonce: role.toLowerCase() + "-nonce-000000000001", signatureAlgorithm: "Ed25519",
    };
    return { ...authorization,
      signatureBase64: crypto.sign(null, delegationSigningBytes(authorization), key.privateKey).toString("base64") };
  };
  return { ...core, reviewerAuthorization: authorize("REVIEWER", "reviewer"),
    judgeAuthorization: authorize("JUDGE", "judge"), ...overrides };
}

function keys() { return { reviewer: testRoleKey("reviewer"), judge: testRoleKey("judge") }; }

function bindingFor(index, overrides = {}, sourceOverrides = {}) {
  const pinned = baselineRecord(index);
  return {
    surfaceId: pinned.surfaceId, recordId: pinned.recordId,
    recordValueHash: pinned.recordValueHash, proofTargetHash: pinned.proofTargetHash,
    adapterId: pinned.adapterId, adapterContractHash: pinned.adapterContractHash,
    observedAt: "2026-09-22T11:00:00.000Z", expiresAt: "2026-09-23T10:00:00.000Z",
    schemaVersion: pinned.bindingSchemaVersion, sourceAuthority: pinned.sourceAuthority,
    assertions: ASSERTIONS.map((assertion) => ({ ...assertion })),
    sources: [{ sourceId: pinned.sourceId, url: pinned.sourceUrl, finalUrl: pinned.sourceUrl,
      redirectHosts: [...pinned.redirectHosts], sourceRole: pinned.sourceRole,
      registryEntryHash: pinned.registryEntryHash, captureKind: pinned.captureKind,
      captureMediaType: pinned.captureMediaType,
      extractionAlgorithm: pinned.extractionAlgorithm, extractionContractHash: pinned.extractionContractHash,
      officialHostApprovalHash: pinned.officialHostApprovalHash, ...sourceOverrides }],
    ...overrides,
  };
}

const context = { attemptId: "attempt-anchor-1", meteredAttemptId: "attempt-anchor-1",
  civilDate: "2026-09-22", stateRoot: STATE_ROOT, appSnapshotCommit: SNAPSHOT, now: NOW };

// Decisions run against a *validated* delegation, because an unvalidated one is refused outright.
const validate = (delegation, roleKeys) => validateRecordJudgeDelegation(delegation, { roleKeys, now: NOW });
const decide = (delegation, binding, overrides = {}) =>
  authorizeDelegatedRecordJudgeSigning({ delegation, binding, ...context, ...overrides });
function validated(roleKeys = keys()) { return validate(signedDelegation({ roleKeys }), roleKeys); }

describe("the delegation document itself", () => {
  it("validates only with two independent role signatures over the same core", () => {
    const roleKeys = keys();
    const delegation = signedDelegation({ roleKeys });
    const validated = validateRecordJudgeDelegation(delegation, { roleKeys, now: NOW });
    expect(validated.coreHash).toBe(delegationCoreHash(delegation));
    expect(validated.type).toBe(DELEGATION_TYPE);
  });

  it("refuses a delegation signed by one role twice", () => {
    const roleKeys = keys();
    const shared = { ...roleKeys, judge: { ...roleKeys.reviewer, principalId: "judge" } };
    const delegation = signedDelegation({ roleKeys: shared });
    expect(() => validateRecordJudgeDelegation(delegation, { roleKeys: shared, now: NOW }))
      .toThrow(/ROLE_AUTHORIZATION_INVALID|ROLE_SEPARATION_REQUIRED/);
  });

  it("refuses a tampered core, because the signatures cover it", () => {
    const roleKeys = keys();
    const delegation = { ...signedDelegation({ roleKeys }), maxAnchorsPerCivilDay: 1, ownerEpoch: 2 };
    expect(() => validateRecordJudgeDelegation(delegation, { roleKeys, now: NOW }))
      .toThrow(/ROLE_AUTHORIZATION_INVALID/);
  });

  it("refuses a window that is open-ended, inverted, longer than 31 days, or not yet current", () => {
    const roleKeys = keys();
    const long = signedDelegation({ roleKeys, coreOverrides: { windowEnd: "2026-12-01T00:00:00.000Z" } });
    expect(() => validateRecordJudgeDelegation(long, { roleKeys, now: NOW })).toThrow(/DELEGATION_WINDOW_INVALID/);
    const future = signedDelegation({ roleKeys, coreOverrides: {
      windowStart: "2026-10-01T00:00:00.000Z", windowEnd: "2026-10-20T00:00:00.000Z" } });
    expect(() => validateRecordJudgeDelegation(future, { roleKeys, now: NOW })).toThrow(/DELEGATION_WINDOW_INVALID/);
  });

  it("refuses more than one anchor a day, a foreign release class, or a bad snapshot", () => {
    const roleKeys = keys();
    for (const coreOverrides of [{ maxAnchorsPerCivilDay: 2 }, { releaseClass: "FULL" }, { appSnapshotCommit: "short" }]) {
      expect(() => validateRecordJudgeDelegation(signedDelegation({ roleKeys, coreOverrides }), { roleKeys, now: NOW }))
        .toThrow(/DELEGATION_INVALID/);
    }
  });

  it("refuses a baseline that is empty or carries a record twice", () => {
    const roleKeys = keys();
    expect(() => validateRecordJudgeDelegation(signedDelegation({ roleKeys, coreOverrides: { baseline: [] } }),
      { roleKeys, now: NOW })).toThrow(/BASELINE_REQUIRED/);
    expect(() => validateRecordJudgeDelegation(signedDelegation({ roleKeys,
      coreOverrides: { baseline: [baselineRecord(0), baselineRecord(0)] } }), { roleKeys, now: NOW }))
      .toThrow(/BASELINE_RECORD_DUPLICATED/);
  });
});

describe("an unchanged configuration is re-affirmed automatically", () => {
  it("permits a binding identical to the pinned baseline, from this day's metered attempt", () => {
    const decision = decide(validated(), bindingFor(0));
    expect(decision).toMatchObject({ permitted: true, requiresHumanJudgment: false });
    expect(decision.reasons).toEqual([]);
    expect(decision.changed).toEqual([]);
  });

  it("states every condition it checked, so the boundary is readable rather than implied", () => {
    expect(DELEGATED_APPROVAL_CONDITIONS.map((entry) => entry.id)).toEqual([
      "COHORT_MEMBERSHIP", "RECORD_IDENTITY", "ADAPTER_CONTRACT", "SOURCE_IDENTITY", "REDIRECT_HOSTS",
      "EXTRACTION_CONTRACT", "OFFICIAL_HOST_APPROVAL", "ASSERTION_SET", "EVIDENCE_LIFETIME",
      "APP_SNAPSHOT", "CAPTURE_PROVENANCE", "PROOF_RESOLUTION",
    ]);
    // Every published condition must be one the decision function can actually report. A listed
    // condition with no implementation is worse than an absent one: it reads as covered.
    const reportable = new Set();
    const probe = (binding, overrides) => {
      for (const id of decide(validated(), binding, overrides).changed) reportable.add(id);
    };
    probe(bindingFor(0, { recordId: "rewards-card:not-in-cohort" }));
    probe(bindingFor(0, { recordValueHash: sha("x") }));
    probe(bindingFor(0, { adapterId: "other" }));
    probe(bindingFor(0, {}, { sourceId: "other" }));
    probe(bindingFor(0, {}, { redirectHosts: ["elsewhere.test"] }));
    probe(bindingFor(0, {}, { extractionAlgorithm: "OTHER" }));
    probe(bindingFor(0, {}, { officialHostApprovalHash: sha("new") }));
    probe(bindingFor(0, { assertions: [] }));
    probe(bindingFor(0, {}, { finalUrl: "https://issuer-0.example/other" }));
    probe(bindingFor(0, { expiresAt: "3000-01-01T00:00:00.000Z" }));
    probe(bindingFor(0), { appSnapshotCommit: "b".repeat(40) });
    probe(bindingFor(0), { attemptId: "other" });
    probe(bindingFor(0), { resolution: { errors: ["X"], warnings: [] } });
    expect([...reportable].sort()).toEqual(DELEGATED_APPROVAL_CONDITIONS.map((entry) => entry.id).sort());
  });
});

describe("a change in what is being approved requires a person", () => {
  const delegation = () => validated();
  const refusedFor = (binding, overrides) => {
    const decision = decide(delegation(), binding, overrides);
    expect(decision.permitted).toBe(false);
    expect(decision.requiresHumanJudgment).toBe(true);
    return decision;
  };

  it("refuses a record outside the pinned cohort", () => {
    const stray = bindingFor(0, { recordId: "rewards-card:not-in-cohort" });
    expect(refusedFor(stray).changed).toEqual(["COHORT_MEMBERSHIP"]);
  });

  it("refuses a record whose identity hashes moved", () => {
    expect(refusedFor(bindingFor(0, { recordValueHash: sha("moved") })).changed).toEqual(["RECORD_IDENTITY"]);
    expect(refusedFor(bindingFor(0, { proofTargetHash: sha("moved") })).changed).toEqual(["RECORD_IDENTITY"]);
  });

  it("refuses a changed adapter or its contract — the fields would mean something else", () => {
    expect(refusedFor(bindingFor(0, { adapterId: "pilot-html-v3" })).changed).toEqual(["ADAPTER_CONTRACT"]);
    expect(refusedFor(bindingFor(0, { adapterContractHash: sha("new adapter") })).changed).toEqual(["ADAPTER_CONTRACT"]);
  });

  it("refuses a source that moved, and a redirect into an unpinned host", () => {
    expect(refusedFor(bindingFor(0, {}, { url: "https://issuer-0.example/card-v2" })).changed).toEqual(["SOURCE_IDENTITY"]);
    const decision = refusedFor(bindingFor(0, {}, { redirectHosts: ["issuer-0.example", "cdn.elsewhere.test"] }));
    expect(decision.changed).toEqual(["REDIRECT_HOSTS"]);
    expect(decision.reasons.join(" ")).toContain("cdn.elsewhere.test");
  });

  it("refuses a changed extraction contract", () => {
    expect(refusedFor(bindingFor(0, {}, { extractionContractHash: sha("new extraction") })).changed)
      .toEqual(["EXTRACTION_CONTRACT"]);
  });

  it("refuses a re-issued official-host approval — someone must confirm the host is still the issuer's", () => {
    expect(refusedFor(bindingFor(0, {}, { officialHostApprovalHash: sha("re-issued") })).changed)
      .toEqual(["OFFICIAL_HOST_APPROVAL"]);
  });

  it("refuses bytes that did not come from this day's metered anchor attempt", () => {
    expect(refusedFor(bindingFor(0), { attemptId: "attempt-from-somewhere-else" }).changed)
      .toEqual(["CAPTURE_PROVENANCE"]);
    expect(refusedFor(bindingFor(0), { attemptId: undefined }).changed).toEqual(["CAPTURE_PROVENANCE"]);
  });

  it("refuses a proof that resolved with errors or warnings", () => {
    expect(refusedFor(bindingFor(0), { resolution: { errors: ["SCOPE_UNRESOLVED"], warnings: [] } }).changed)
      .toEqual(["PROOF_RESOLUTION"]);
    expect(refusedFor(bindingFor(0), { resolution: { errors: [], warnings: ["AMBIGUOUS_ANCHOR"] } }).changed)
      .toEqual(["PROOF_RESOLUTION"]);
  });

  it("refuses an emptied, extended or re-valued assertion set", () => {
    expect(refusedFor(bindingFor(0, { assertions: [] })).changed).toEqual(["ASSERTION_SET"]);
    expect(refusedFor(bindingFor(0, { assertions: [ASSERTIONS[0]] })).changed).toEqual(["ASSERTION_SET"]);
    expect(refusedFor(bindingFor(0, { assertions: [...ASSERTIONS, { fieldPath: "/bonus", value: 1 }] })).changed)
      .toEqual(["ASSERTION_SET"]);
    // The values are the catalog's content; pinning only field paths left them free to change.
    expect(refusedFor(bindingFor(0, { assertions: [ASSERTIONS[0], { fieldPath: "/rate", value: 9.9 }] })).changed)
      .toEqual(["ASSERTION_SET"]);
    // Role, proof unit and source index are configuration too, and were free while only paths
    // and values were compared.
    expect(refusedFor(bindingFor(0, { assertions: [{ ...ASSERTIONS[0], role: "ATTACKER" }, ASSERTIONS[1]] })).changed)
      .toEqual(["ASSERTION_SET"]);
    expect(refusedFor(bindingFor(0, { assertions: [{ ...ASSERTIONS[0], proofUnit: "evil" }, ASSERTIONS[1]] })).changed)
      .toEqual(["ASSERTION_SET"]);
    expect(refusedFor(bindingFor(0, { assertions: [{ ...ASSERTIONS[0], sourceIndex: 7 }, ASSERTIONS[1]] })).changed)
      .toEqual(["ASSERTION_SET"]);
  });

  it("does not let an absent value pass as an explicit null", () => {
    expect(assertionSetHash([{ fieldPath: "/x" }])).not.toBe(assertionSetHash([{ fieldPath: "/x", value: null }]));
  });

  it("pins a field nobody enumerated, rather than leaving it free by default", () => {
    // The pin allowlists only the capture-derived keys. Enumerating what was pinned is how role,
    // proof unit and source index stayed changeable after values were covered.
    expect(assertionSetHash([{ fieldPath: "/x", value: 1, unit: "pct" }]))
      .not.toBe(assertionSetHash([{ fieldPath: "/x", value: 1, unit: "BTC" }]));
    expect(assertionSetHash([{ fieldPath: "/x", value: 1 }]))
      .not.toBe(assertionSetHash([{ fieldPath: "/x", value: 1, somethingNew: true }]));
  });

  it("still permits the derived parts of an assertion to change with each honest capture", () => {
    // `locator`, `locatorHash` and `sourceContentHash` move with every real observation; pinning
    // them would make the delegation unusable rather than safe.
    const moved = ASSERTIONS.map((assertion, index) => ({ ...assertion,
      locator: { pointer: "/derived-" + index }, locatorHash: sha("locator-" + index),
      sourceContentHash: sha("content-" + index) }));
    expect(decide(validated(), bindingFor(0, { assertions: moved })).permitted).toBe(true);
  });

  it("refuses an observation dated into the future or already past its life", () => {
    expect(refusedFor(bindingFor(0, { observedAt: "2028-01-01T00:00:00.000Z", expiresAt: "2028-01-01T12:00:00.000Z" })).changed)
      .toEqual(["EVIDENCE_LIFETIME"]);
    expect(refusedFor(bindingFor(0, { observedAt: "2026-09-19T11:00:00.000Z", expiresAt: "2026-09-20T10:00:00.000Z" })).changed)
      .toEqual(["EVIDENCE_LIFETIME"]);
  });

  it("refuses a changed source authority or binding schema", () => {
    expect(refusedFor(bindingFor(0, { sourceAuthority: "something-else" })).changed).toEqual(["RECORD_IDENTITY"]);
    expect(refusedFor(bindingFor(0, { schemaVersion: 5 })).changed).toEqual(["RECORD_IDENTITY"]);
  });

  it("refuses evidence that claims a longer life than the pinned maximum", () => {
    // `expiresAt` is the one binding field the reader tests against the clock; unpinned, a
    // delegated signature could have made one capture believable for years.
    expect(refusedFor(bindingFor(0, { expiresAt: "3000-01-01T00:00:00.000Z" })).changed).toEqual(["EVIDENCE_LIFETIME"]);
    expect(refusedFor(bindingFor(0, { expiresAt: "2026-09-22T11:00:00.000Z" })).changed).toEqual(["EVIDENCE_LIFETIME"]);
  });

  it("refuses a request that landed on another host, a changed role, registry entry or capture kind", () => {
    expect(refusedFor(bindingFor(0, {}, { finalUrl: "https://evil.test/card" })).changed).toEqual(["REDIRECT_HOSTS"]);
    // A scheme downgrade or a different path on the same host is a different page.
    expect(refusedFor(bindingFor(0, {}, { finalUrl: "http://issuer-0.example/card" })).changed).toEqual(["REDIRECT_HOSTS"]);
    expect(refusedFor(bindingFor(0, {}, { finalUrl: "https://issuer-0.example/other" })).changed).toEqual(["REDIRECT_HOSTS"]);
    expect(refusedFor(bindingFor(0, {}, { sourceRole: "SECONDARY" })).changed).toEqual(["SOURCE_IDENTITY"]);
    expect(refusedFor(bindingFor(0, {}, { registryEntryHash: sha("moved") })).changed).toEqual(["SOURCE_IDENTITY"]);
    expect(refusedFor(bindingFor(0, {}, { captureKind: "BROWSER_PAGE" })).changed).toEqual(["EXTRACTION_CONTRACT"]);
    expect(refusedFor(bindingFor(0, {}, { captureMediaType: "application/pdf" })).changed).toEqual(["EXTRACTION_CONTRACT"]);
  });

  it("refuses an anchor built for a different application snapshot", () => {
    expect(refusedFor(bindingFor(0), { appSnapshotCommit: "b".repeat(40) }).changed).toEqual(["APP_SNAPSHOT"]);
    expect(refusedFor(bindingFor(0), { appSnapshotCommit: undefined }).changed).toEqual(["APP_SNAPSHOT"]);
  });

  it("refuses a binding carrying more than one source", () => {
    const multi = bindingFor(0);
    multi.sources = [...multi.sources, { ...multi.sources[0], sourceId: "pilot-source-extra" }];
    expect(refusedFor(multi).changed).toEqual(["SOURCE_IDENTITY"]);
  });
});

describe("bounds are refusals, but not judgement calls", () => {
  const delegation = () => validated();

  it("refuses past the per-day limit without calling it a change", () => {
    const decision = decide(delegation(), bindingFor(0), { signedToday: 1 });
    expect(decision).toMatchObject({ permitted: false, requiresHumanJudgment: false });
    expect(decision.reasons.join(" ")).toContain("DAILY_LIMIT");
  });

  it("refuses when the A6 floor has revoked it", () => {
    const decision = decide(delegation(), bindingFor(0), { revoked: true });
    expect(decision.permitted).toBe(false);
    expect(decision.reasons.join(" ")).toContain("REVOKED");
  });

  it("refuses outside the civil window and outside the delegated state root", () => {
    expect(decide(delegation(), bindingFor(0), { now: new Date("2026-10-20T12:00:00.000Z") })
      .reasons.join(" ")).toContain("WINDOW");
    expect(decide(delegation(), bindingFor(0), { stateRoot: "/some/other/root" })
      .reasons.join(" ")).toContain("SCOPE");
  });
});

describe("the gate is what the signer sees", () => {
  it("cannot be satisfied by a caller-supplied context overriding the delegation or binding", async () => {
    // The context used to be spread AFTER the gate's own validated delegation and the request's
    // binding, so either could be replaced by the caller — the signer then approved a record
    // outside the cohort with a clean audit trail.
    const roleKeys = keys();
    const delegation = signedDelegation({ roleKeys });
    const signed = [];
    const forged = { ...delegation, baseline: [{ ...baselineRecord(0), recordId: "rewards-card:anything" }] };
    const gate = delegatedRecordJudgeSigner({ delegation, roleKeys, now: NOW,
      context: { ...context, delegation: forged, binding: bindingFor(0) },
      sign: async (request) => { signed.push(request.binding.recordId); return { ack: true }; } });
    await expect(gate.signRecordJudge({ binding: bindingFor(0, { recordId: "rewards-card:not-in-cohort" }) }))
      .rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
    expect(signed).toEqual([]);
  });

  it("shares no mutable state with the document it validated", async () => {
    // `Object.freeze` is shallow. The validated delegation used to hold the caller's own
    // `baseline` array, so a record pushed into it after both signatures were checked was
    // permitted and signed, and a pinned record could be loosened in place.
    const roleKeys = keys();
    const document = signedDelegation({ roleKeys });
    const validatedDelegation = validate(document, roleKeys);
    expect(validatedDelegation.baseline).not.toBe(document.baseline);
    expect(Object.isFrozen(validatedDelegation.baseline)).toBe(true);
    expect(Object.isFrozen(validatedDelegation.baseline[0])).toBe(true);

    document.baseline.push({ ...baselineRecord(0), recordId: "rewards-card:attacker" });
    expect(decide(validatedDelegation, bindingFor(0, { recordId: "rewards-card:attacker" })))
      .toMatchObject({ permitted: false, changed: ["COHORT_MEMBERSHIP"] });

    document.baseline[0].maxEvidenceLifetimeMs = 10 * 365 * 86_400_000;
    document.baseline[0].finalUrl = "http://evil.test/x";
    expect(decide(validatedDelegation,
      bindingFor(0, { expiresAt: "2030-01-01T00:00:00.000Z" }, { finalUrl: "http://evil.test/x" })).permitted)
      .toBe(false);
  });

  it("cannot be made to decide about one binding and sign another", async () => {
    // The request's binding was read twice; a getter returned a clean binding to the gate and a
    // tampered one to the signature.
    const roleKeys = keys();
    const signedWith = [];
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys, context, now: NOW,
      sign: async (request) => { signedWith.push(request.binding); return { ack: true }; } });
    const clean = bindingFor(0);
    const tampered = bindingFor(0, { recordValueHash: sha("attacker"), adapterId: "attacker-adapter" });
    let reads = 0;
    await gate.signRecordJudge({ get binding() { return (reads++ === 0) ? clean : tampered; } });
    expect(signedWith).toHaveLength(1);
    expect(signedWith[0]).toBe(clean);
    expect(signedWith[0].adapterId).not.toBe("attacker-adapter");
  });

  it("brands a validated delegation in a way a caller cannot forge", () => {
    const roleKeys = keys();
    const delegation = signedDelegation({ roleKeys });
    const validatedDelegation = validate(delegation, roleKeys);
    expect(isValidatedDelegation(validatedDelegation)).toBe(true);
    // A hand-built copy carrying the same fields, including the core hash, is not validated.
    expect(isValidatedDelegation({ ...validatedDelegation })).toBe(false);
    expect(() => authorizeDelegatedRecordJudgeSigning({ delegation: { ...validatedDelegation },
      binding: bindingFor(0), ...context })).toThrow(/DELEGATION_NOT_VALIDATED/);
  });

  it("refuses a delegation that was never validated, instead of signing under it", async () => {
    // A forged object with no window and no authorizations used to disable every bound by
    // arithmetic: Date.parse(undefined) is NaN and every NaN comparison is false.
    const roleKeys = keys();
    const forged = { type: "a6-record-judge-standing-delegation", baseline: [baselineRecord(0)] };
    expect(() => delegatedRecordJudgeSigner({ delegation: forged, roleKeys, context, now: NOW, sign: async () => ({}) }))
      .toThrow(/DELEGATION_INVALID|ROLE_/);
    expect(() => authorizeDelegatedRecordJudgeSigning({ delegation: forged, binding: bindingFor(0), ...context }))
      .toThrow(/DELEGATION_NOT_VALIDATED/);
    // And a fully-shaped forgery with generous bounds, which the previous hash check admitted.
    const generous = { type: DELEGATION_TYPE, baseline: [baselineRecord(0)], coreHash: sha("anything"),
      windowStart: "1970-01-01T00:00:00.000Z", windowEnd: "3000-01-01T00:00:00.000Z",
      maxAnchorsPerCivilDay: 999999, appSnapshotCommit: SNAPSHOT, stateRoot: STATE_ROOT };
    expect(() => authorizeDelegatedRecordJudgeSigning({ delegation: generous, binding: bindingFor(0),
      ...context, signedToday: 500000 })).toThrow(/DELEGATION_NOT_VALIDATED/);
  });

  it("signs a permitted binding and never calls the signer for a refused one", async () => {
    const roleKeys = keys();
    const delegation = signedDelegation({ roleKeys });
    const signed = [];
    const gate = delegatedRecordJudgeSigner({ delegation, roleKeys, context, now: NOW,
      sign: async (request) => { signed.push(request.binding.recordId); return { ack: request.binding.recordId }; } });
    await expect(gate.signRecordJudge({ binding: bindingFor(0) })).resolves.toEqual({ ack: "rewards-card:pilot-0" });
    await expect(gate.signRecordJudge({ binding: bindingFor(0, { adapterId: "changed" }) }))
      .rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
    expect(signed).toEqual(["rewards-card:pilot-0"]);
    expect(gate.decisions.map((decision) => decision.permitted)).toEqual([true, false]);
    expect(gate.decisions[1].changed).toEqual(["ADAPTER_CONTRACT"]);
  });

  it("carries the decision on the refusal, so the reason survives to the operator", async () => {
    const roleKeys = keys();
    const delegation = signedDelegation({ roleKeys });
    const gate = delegatedRecordJudgeSigner({ delegation, roleKeys, context, now: NOW, sign: async () => ({}) });
    await gate.signRecordJudge({ binding: bindingFor(0, {}, { officialHostApprovalHash: sha("new") }) })
      .then(() => expect.unreachable("a re-issued approval must not be signed"))
      .catch((error) => {
        expect(error.code).toBe("DELEGATED_APPROVAL_REFUSED");
        expect(error.decision.requiresHumanJudgment).toBe(true);
        expect(error.decision.changed).toEqual(["OFFICIAL_HOST_APPROVAL"]);
      });
  });
});
