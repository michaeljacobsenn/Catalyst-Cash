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

// `revoked`, `ownerEpoch` and `ownerPrincipalId` are all required now: each used to default to
// something permissive, so omitting them skipped the check rather than failing it.
const context = { attemptId: "attempt-anchor-1", meteredAttemptId: "attempt-anchor-1",
  civilDate: "2026-09-22", stateRoot: STATE_ROOT, appSnapshotCommit: SNAPSHOT, now: NOW,
  revoked: false, ownerEpoch: 1, ownerPrincipalId: "catalystcash-mac-cycle",
  // No default: a resolution that is absent, null or the wrong shape is no longer read as a
  // clean proof, so every caller states what the resolver actually returned.
  resolution: { errors: [], warnings: [] } };

// Decisions run against a *validated* delegation, because an unvalidated one is refused outright.
const validate = (delegation, roleKeys) => validateRecordJudgeDelegation(delegation, { roleKeys, now: NOW });
const decide = (delegation, binding, overrides = {}) =>
  authorizeDelegatedRecordJudgeSigning({ delegation, binding, ...context, ...overrides });
function validated(roleKeys = keys()) { return validate(signedDelegation({ roleKeys }), roleKeys); }

// A control character in an operator-facing reason is the payload: a newline forges a second
// reason line and an ANSI CSI clears the screen. Checked by code point rather than by a regex
// literal, which `no-control-regex` rejects for exactly the reason it is being tested here.
// Round 11 (F-11): checking `< 0x20` alone could not see DEL, the C1 block (which holds a
// single-byte CSI), the line/paragraph separators or bidirectional and zero-width format
// characters — so the helper that asserted "no control bytes" was blind to the survivors.
const hasControlCharacter = (text) => [...String(text)].some((ch) => {
  const code = ch.codePointAt(0);
  return code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029
    || /\p{Cf}/u.test(ch);
});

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
      "APP_SNAPSHOT", "CAPTURE_PROVENANCE", "PROOF_RESOLUTION", "INPUT_READABILITY",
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
    // INPUT_READABILITY is published, so it must be reportable too — a Date is the ordinary slip.
    probe(bindingFor(0, { observedAt: new Date("2026-09-22T11:00:00.000Z") }));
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
      locator: "/derived-" + index, locatorHash: sha("locator-" + index),
      sourceContentHash: sha("content-" + index) }));
    expect(decide(validated(), bindingFor(0, { assertions: moved })).permitted).toBe(true);
  });

  it("refuses an observation key carrying a payload instead of a locator", () => {
    // The three excluded keys are the only part of an assertion the hash does not pin, so an
    // object or an array there rides through unpinned. They float, but they float as strings.
    for (const payload of [{ pointer: "/x", smuggled: "anything" }, ["/x"], 7]) {
      const assertions = ASSERTIONS.map((assertion) => ({ ...assertion, locator: payload }));
      // Refused and RECORDED, not thrown: an unreadable observation is a refusable submission,
      // and a throw here left the operator a bare cause with no row and no record identity.
      const decision = decide(validated(), bindingFor(0, { assertions }));
      expect(decision.permitted).toBe(false);
      expect(decision.changed).toEqual(["INPUT_READABILITY"]);
      expect(decision.reasons.join(" | ")).toMatch(/ASSERTION_OBSERVATION_SHAPE/);
    }
    // A string, and an omitted key, both still work.
    expect(decide(validated(), bindingFor(0, {
      assertions: ASSERTIONS.map((a) => ({ ...a, locator: "/ok" })) })).permitted).toBe(true);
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
    const gate = delegatedRecordJudgeSigner({ delegation, roleKeys, now: NOW, nowProvider: () => NOW,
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
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys, context, now: NOW, nowProvider: () => NOW,
      sign: async (request) => { signedWith.push(request.binding); return { ack: true }; } });
    const clean = bindingFor(0);
    const tampered = bindingFor(0, { recordValueHash: sha("attacker"), adapterId: "attacker-adapter" });
    let reads = 0;
    await gate.signRecordJudge({ get binding() { return (reads++ === 0) ? clean : tampered; } });
    expect(signedWith).toHaveLength(1);
    // Not the caller's object: an owned, frozen copy of the bytes the gate decided about. Identity
    // with `clean` would mean the module was still holding a handle whose fields can be re-read.
    expect(signedWith[0]).not.toBe(clean);
    expect(signedWith[0]).not.toBe(tampered);
    expect(signedWith[0]).toStrictEqual(clean);
    expect(Object.isFrozen(signedWith[0])).toBe(true);
    expect(signedWith[0].adapterId).not.toBe("attacker-adapter");
  });

  it("cannot be made to decide about one FIELD and sign another", async () => {
    // The container-level fix did not reach the fields. A getter on `recordValueHash` returned
    // the pinned value to the gate and the attacker's to `sign()`, and the gate recorded a clean
    // permit for a signature over bytes it never saw.
    const roleKeys = keys();
    const signedWith = [];
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context, now: NOW, nowProvider: () => NOW,
      sign: async (request) => { signedWith.push(request.binding.recordValueHash); return { ack: true }; } });
    const clean = bindingFor(0);
    let reads = 0;
    const trap = Object.defineProperty({ ...clean }, "recordValueHash", {
      enumerable: true, configurable: true,
      get() { return (reads++ === 0) ? clean.recordValueHash : sha("attacker-value"); } });
    await gate.signRecordJudge({ binding: trap });
    expect(gate.decisions.at(-1).permitted).toBe(true);
    expect(signedWith).toEqual([clean.recordValueHash]);
    expect(signedWith[0]).not.toBe(sha("attacker-value"));
  });

  it("refuses a delegation whose baseline answers differently on a later read", () => {
    // Three reads of the caller's document: the shape checks, the core hash both roles sign, and
    // the copy the gate trusts. An accessor made the third differ, so the branded cohort held a
    // record neither role signed for, on an attacker-chosen host, with a matching core hash.
    const roleKeys = keys();
    const honest = [baselineRecord(0), baselineRecord(1)];
    const intruder = { ...baselineRecord(2), recordId: "rewards-card:intruder",
      sourceUrl: "https://attacker.example/x", finalUrl: "https://attacker.example/x",
      redirectHosts: ["attacker.example"] };
    const document = signedDelegation({ roleKeys, coreOverrides: { baseline: honest } });
    let reads = 0;
    delete document.baseline;
    Object.defineProperty(document, "baseline", { enumerable: true, configurable: true,
      get() { return (reads++ === 0) ? [...honest] : [...honest, intruder]; } });
    const delegation = validateRecordJudgeDelegation(document, { roleKeys, now: NOW });
    // One read, so there is no later read to differ from.
    expect(reads).toBe(1);
    expect(delegation.baseline).toHaveLength(2);
    expect(delegation.baseline.map((record) => record.recordId)).not.toContain("rewards-card:intruder");
  });

  it("refuses a scope, revocation or epoch it cannot establish", () => {
    // Each of these used to default to something permissive, so omitting it skipped the check
    // rather than failing it — and a revocation source that could not be reached read as "not
    // revoked".
    const delegation = validated();
    const omit = (key) => { const { [key]: _dropped, ...rest } = context; return rest; };
    const reasonsFor = (ctx) => authorizeDelegatedRecordJudgeSigning({
      ...ctx, delegation, binding: bindingFor(0) }).reasons.join(" | ");

    expect(reasonsFor(omit("stateRoot"))).toMatch(/SCOPE: no state root/);
    expect(reasonsFor({ ...context, stateRoot: null })).toMatch(/SCOPE: no state root/);
    expect(reasonsFor(omit("revoked"))).toMatch(/REVOKED: the revocation floor's answer is unknown/);
    expect(reasonsFor({ ...context, revoked: null })).toMatch(/REVOKED: .*unknown/);
    expect(reasonsFor({ ...context, revoked: true })).toMatch(/REVOKED: the A6 revocation floor/);
    expect(reasonsFor(omit("ownerEpoch"))).toMatch(/SCOPE: owner epoch/);
    expect(reasonsFor({ ...context, ownerEpoch: 2 })).toMatch(/SCOPE: owner epoch 2 is not the delegated epoch 1/);
    expect(reasonsFor(omit("ownerPrincipalId"))).toMatch(/SCOPE: a different owner principal/);
    // The control: with all of them supplied and correct, the same binding is permitted.
    expect(authorizeDelegatedRecordJudgeSigning({ ...context, delegation, binding: bindingFor(0) })
      .permitted).toBe(true);
  });

  it("derives the civil day from the delegation's own timezone rather than believing the caller", () => {
    // `maxAnchorsPerCivilDay: 1` counts civil days. While `civilDate` was just a string the
    // caller passed, one real day could be spent under as many names as the caller liked.
    const delegation = validated();
    const reasons = (civilDate) => authorizeDelegatedRecordJudgeSigning({
      ...context, civilDate, delegation, binding: bindingFor(0) }).reasons.join(" | ");
    expect(reasons("2026-09-23")).toMatch(/DAILY_LIMIT: 2026-09-23 is not the civil day/);
    expect(reasons("2026-09-21")).toMatch(/DAILY_LIMIT: 2026-09-21 is not the civil day/);
    // NOW is 12:00Z, which is 08:00 in America/New_York — the same civil day, not the UTC one.
    expect(reasons("2026-09-22")).toBe("");
    // 02:00Z is the PREVIOUS civil day in New York, which is the case a UTC-derived date gets wrong.
    expect(authorizeDelegatedRecordJudgeSigning({ ...context, delegation, binding: bindingFor(0),
      now: new Date("2026-09-22T02:00:00.000Z"), civilDate: "2026-09-21" }).reasons.join(" | "))
      .not.toMatch(/DAILY_LIMIT/);
  });

  it("refuses input that is not plain data, however it canonicalises", () => {
    // A `toJSON` carrier hashed as the pinned string while holding something else, and a class
    // instance or Date survived a "deep freeze" by reference.
    const delegation = validated();
    const carrier = { toJSON: () => ASSERTIONS[0].value, smuggled: "payload" };
    for (const binding of [
      bindingFor(0, { assertions: [{ ...ASSERTIONS[0], value: carrier }, ASSERTIONS[1]] }),
      bindingFor(0, { observedAt: new Date("2026-09-22T11:00:00.000Z") }),
    ]) {
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation, binding });
      expect(decision.permitted).toBe(false);
      expect(decision.changed).toEqual(["INPUT_READABILITY"]);
      expect(decision.reasons.join(" | ")).toMatch(/UNTRUSTED_INPUT_SHAPE/);
      // No identity is claimed from a RAW binding that failed adoption: there is no trustworthy
      // read of an object that lies, so the row reports nothing rather than guessing.
      expect(decision.recordId).toBeNull();
    }
    expect(() => validateRecordJudgeDelegation({ ...signedDelegation({ roleKeys: keys() }),
      windowEnd: new Date("2026-10-15T00:00:00.000Z") }, { roleKeys: keys(), now: NOW }))
      .toThrow(/UNTRUSTED_INPUT_SHAPE|DELEGATION_INVALID/);
  });

  it("refuses a role key that answers differently on a later read", () => {
    // The trust anchor was the one input the first adopt pass missed. `credentialId` was read
    // twice — once for the signature check, once for separation of duties — so ONE credential
    // could sign both role authorizations and still pass `ROLE_SEPARATION_REQUIRED`.
    const single = testRoleKey("shared");
    const roleKeys = { reviewer: single, judge: single };
    const document = signedDelegation({ roleKeys });
    // The honest case: one credential in both seats is refused.
    expect(() => validateRecordJudgeDelegation(document, { roleKeys, now: NOW }))
      .toThrow(/ROLE_SEPARATION_REQUIRED/);
    // The attack: the separation check is shown a different credentialId than the signature was.
    let reads = 0;
    const twoFaced = { ...single };
    Object.defineProperty(twoFaced, "credentialId", { enumerable: true, configurable: true,
      get() { return (reads++ === 0) ? single.credentialId : "test-someone-else"; } });
    expect(() => validateRecordJudgeDelegation(document, {
      roleKeys: { reviewer: twoFaced, judge: single }, now: NOW }))
      .toThrow(/ROLE_SEPARATION_REQUIRED|ROLE_AUTHORIZATION_INVALID|ROLE_SIGNATURE_INVALID/);
  });

  it("refuses a proof resolution it cannot read, rather than reading it as clean", () => {
    // `resolution?.errors?.length ?? 0` gave exactly the fail-open shape `revoked` was fixed for:
    // a resolver that did not run read as a proof that resolved cleanly.
    const delegation = validated();
    const decideWith = (resolution) => authorizeDelegatedRecordJudgeSigning({
      ...context, resolution, delegation, binding: bindingFor(0) });
    for (const absent of [undefined, null, 0, "", "clean", { errors: [] }, { warnings: [] }]) {
      expect(decideWith(absent).reasons.join(" | ")).toMatch(/PROOF_RESOLUTION: no readable proof resolution/);
    }
    expect(decideWith({ errors: [], warnings: ["slow"] }).reasons.join(" | ")).toMatch(/resolved with warnings/);
    expect(decideWith({ errors: ["bad"], warnings: [] }).reasons.join(" | ")).toMatch(/resolved with errors/);
    expect(decideWith({ errors: [], warnings: [] }).permitted).toBe(true);
  });

  it("refuses a binding or a source carrying a field nobody pinned", () => {
    // Every meaningful field was pinned, but an unenumerated key still rode through the decision
    // untouched and into the bytes the signer signs.
    const delegation = validated();
    const decide2 = (binding) => authorizeDelegatedRecordJudgeSigning({ ...context, delegation, binding });
    expect(decide2(bindingFor(0, { smuggled: "payload" })).reasons.join(" | "))
      .toMatch(/RECORD_IDENTITY: the binding's shape is not the pinned one/);
    const { schemaVersion: _dropped, ...short } = bindingFor(0);
    expect(decide2(short).reasons.join(" | ")).toMatch(/the binding's shape is not the pinned one/);
    expect(decide2(bindingFor(0, {}, { smuggled: "payload" })).reasons.join(" | "))
      .toMatch(/SOURCE_IDENTITY: the source carries unpinned field\(s\): smuggled/);
    // The control: the production source's capture-derived fields are allowed, not required.
    expect(decide2(bindingFor(0, {}, { contentHash: sha("c"), captureHash: sha("h"),
      provenanceReceiptHash: sha("r"), observedAt: "2026-09-22T11:00:00.000Z" })).permitted).toBe(true);
  });

  it("refuses input nested past the depth cap instead of truncating it", () => {
    // Truncation would silently drop pinned content and hash as though it had never been there.
    let deep = "leaf";
    for (let level = 0; level < 40; level += 1) deep = { deep };
    const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(),
      binding: bindingFor(0, { sourceAuthority: deep }) });
    expect(decision.permitted).toBe(false);
    expect(decision.changed).toEqual(["INPUT_READABILITY"]);
    expect(decision.reasons.join(" | ")).toMatch(/UNTRUSTED_INPUT_SHAPE/);
  });

  it("refuses an own __proto__ key rather than assigning it through the setter", () => {
    // `JSON.parse` creates a real own `__proto__`, unlike a literal. Assigned through the setter
    // it would either make the "adopted plain object" non-plain or vanish, leaving a document one
    // key shorter than it looked.
    const poisoned = JSON.parse('{"fieldPath":"/cardKey","value":"pilot-card","__proto__":{"injected":true}}');
    expect(Object.hasOwn(poisoned, "__proto__")).toBe(true);
    const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(),
      binding: bindingFor(0, { assertions: [poisoned, ASSERTIONS[1]] }) });
    expect(decision.permitted).toBe(false);
    expect(decision.changed).toEqual(["INPUT_READABILITY"]);
    expect(decision.reasons.join(" | ")).toMatch(/UNTRUSTED_INPUT_SHAPE/);
  });

  it("adopts the whole request, not only its binding", async () => {
    // `{ ...request }` copied every other envelope key by REFERENCE, so anything the signer was
    // handed alongside the binding stayed mutable after the decision was recorded.
    const roleKeys = keys();
    const seen = [];
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context, now: NOW, nowProvider: () => NOW,
      sign: async (request) => { seen.push(request); return { ack: true }; } });
    const envelope = { note: "clean" };
    await gate.signRecordJudge({ binding: bindingFor(0), envelope });
    // Mutating the caller's object after the fact must not reach what the signer was given.
    envelope.note = "tampered";
    expect(seen[0].envelope.note).toBe("clean");
    expect(seen[0].envelope).not.toBe(envelope);
    expect(Object.isFrozen(seen[0])).toBe(true);
    expect(Object.isFrozen(seen[0].envelope)).toBe(true);
  });

  it("takes the clock per call, so a gate does not freeze its own time bounds", async () => {
    // The gate is constructed once and used for many days. A `context.now` pinned at construction
    // froze WINDOW and the role-expiry bounds for the life of the gate; `nowProvider` is what
    // makes them advance, and that only matters if it is actually called each time.
    const roleKeys = keys();
    const clocks = [];
    const times = [NOW, new Date(NOW.getTime() + 86_400_000)];
    let call = 0;
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      // `context.now` is deliberately a stale, in-window instant: if it still governed, the
      // second call would be judged at NOW and would not fail on the civil day.
      context: { ...context, now: NOW }, now: NOW,
      nowProvider: () => { const when = times[Math.min(call++, times.length - 1)]; clocks.push(when); return when; },
      sign: async () => ({ ack: true }) });
    await gate.signRecordJudge({ binding: bindingFor(0) });
    expect(clocks).toHaveLength(1);
    // A day later the pinned civilDate is no longer the civil day of the delegation's timezone.
    await expect(gate.signRecordJudge({ binding: bindingFor(0) })).rejects.toThrow(/DAILY_LIMIT/);
    expect(clocks).toHaveLength(2);
    expect(clocks[1]).not.toBe(clocks[0]);
  });

  it("stops signing once the role authorizations expire, not when the window does", async () => {
    // The authorizations are verified once, at construction. Only the delegation's OUTER window
    // was re-read per call, so a gate built while the two role packets were live went on signing
    // after they expired — inside the window, with nobody's authorization behind it.
    const roleKeys = keys();
    const delegation = validated(roleKeys);
    // Authorizations expire 2026-10-14; the delegation's window runs to 2026-10-15.
    const afterRoles = new Date("2026-10-14T12:00:00.000Z");
    const reasons = authorizeDelegatedRecordJudgeSigning({ ...context, delegation,
      binding: bindingFor(0), now: afterRoles,
      civilDate: "2026-10-14" }).reasons.join(" | ");
    expect(reasons).toMatch(/ROLE_AUTHORIZATION_EXPIRED: the reviewer's authorization/);
    expect(reasons).toMatch(/ROLE_AUTHORIZATION_EXPIRED: the judge's authorization/);
    // Still inside the delegation's own window, which is exactly why the outer check missed it.
    expect(reasons).not.toMatch(/WINDOW:/);

    // End to end through the gate: built while live, refuses once they lapse.
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context: { ...context, civilDate: "2026-10-14" }, now: NOW, nowProvider: () => afterRoles,
      sign: async () => ({ ack: true }) });
    await expect(gate.signRecordJudge({ binding: bindingFor(0) }))
      .rejects.toThrow(/ROLE_AUTHORIZATION_EXPIRED/);
  });

  it("refuses a role key that is not a readable object", () => {
    // Without the guard the five-field read yields undefined for everything and the failure
    // surfaces three layers down as a signature mismatch, naming the wrong cause.
    const roleKeys = keys();
    for (const bad of [null, undefined, "a-key", 7, [roleKeys.reviewer]]) {
      expect(() => validateRecordJudgeDelegation(signedDelegation({ roleKeys }),
        { roleKeys: { ...roleKeys, judge: bad }, now: NOW })).toThrow(/ROLE_KEYS_INVALID/);
    }
    // A class instance is not plain data either, whatever fields it carries.
    class Credential { constructor(from) { Object.assign(this, from); } }
    expect(() => validateRecordJudgeDelegation(signedDelegation({ roleKeys }),
      { roleKeys: { ...roleKeys, judge: new Credential(roleKeys.judge) }, now: NOW }))
      .toThrow(/ROLE_KEYS_INVALID/);
  });

  it("requires two principals, not merely two credentials", () => {
    // One person holding two credentials is one person signing both halves.
    const principal = testRoleKey("same-person");
    // A genuinely different credential — its own Ed25519 key pair and its own credentialId —
    // held by the same principal.
    const second = { ...testRoleKey("same-person"), credentialId: "test-same-person-second-card" };
    const roleKeys = { reviewer: principal, judge: second };
    expect(principal.credentialId).not.toBe(second.credentialId);
    expect(principal.principalId).toBe(second.principalId);
    expect(() => validateRecordJudgeDelegation(signedDelegation({ roleKeys }), { roleKeys, now: NOW }))
      .toThrow(/ROLE_SEPARATION_REQUIRED/);
  });

  it("refuses an unreadable resolution rather than throwing past the audit trail", async () => {
    // Adopting a resolver result that carries a Date or a class instance must REFUSE. A throw
    // beats the push into `decisions`, leaving a silent gap where a refusal belongs.
    const delegation = validated();
    for (const shape of [{ errors: [], warnings: [], at: new Date() }, { errors: new Set(), warnings: [] }]) {
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, resolution: shape,
        delegation, binding: bindingFor(0) });
      expect(decision.permitted).toBe(false);
      expect(decision.reasons.join(" | ")).toMatch(/PROOF_RESOLUTION: no readable proof resolution/);
    }
    // And the refusal reaches the audit trail instead of escaping as an exception.
    const roleKeys = keys();
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context: { ...context, resolution: { errors: [], warnings: [], at: new Date() } },
      now: NOW, nowProvider: () => NOW, sign: async () => ({ ack: true }) });
    await expect(gate.signRecordJudge({ binding: bindingFor(0) })).rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
    expect(gate.decisions).toHaveLength(1);
    expect(gate.decisions.at(-1).reasons.join(" | ")).toMatch(/PROOF_RESOLUTION/);
  });

  it("types the source's capture-derived fields as observations", () => {
    // Allowlisted but checked nowhere and typed as nothing, they accepted arbitrary structure
    // under a delegated signature — the assertion-side hole, left open on the sibling.
    const delegation = validated();
    const decide3 = (sourceOverrides) => authorizeDelegatedRecordJudgeSigning({
      ...context, delegation, binding: bindingFor(0, {}, sourceOverrides) });
    expect(decide3({ provenanceReceiptHash: null }).reasons.join(" | "))
      .toMatch(/capture-derived field\(s\) are not observations: provenanceReceiptHash/);
    expect(decide3({ contentHash: { smuggled: "payload" } }).reasons.join(" | "))
      .toMatch(/are not observations: contentHash/);
    expect(decide3({ captureHash: ["x"], observedAt: 17 }).reasons.join(" | "))
      .toMatch(/are not observations: captureHash, observedAt/);
    // Strings, and absence, both still pass.
    expect(decide3({ contentHash: sha("c"), captureHash: sha("h"),
      provenanceReceiptHash: sha("r"), observedAt: "2026-09-22T11:00:00.000Z" }).permitted).toBe(true);
    expect(decide3({}).permitted).toBe(true);
  });

  it("refuses a source that is not a readable object", () => {
    const delegation = validated();
    for (const source of [null, "a-source", 7, ["a-source"]]) {
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation,
        binding: bindingFor(0, { sources: [source] }) });
      expect(decision.permitted).toBe(false);
      // Pinned to the exact cause. Matching only `/SOURCE_IDENTITY/` passed three of these four
      // through unrelated refusal paths, so the assertion could not fail for them.
      expect(decision.reasons).toEqual(["SOURCE_IDENTITY: the pinned source is not readable"]);
      expect(decision.changed).toEqual(["SOURCE_IDENTITY"]);
    }
  });

  it("refuses a key set whose member contains the separator, and not by joining it", () => {
    // Kills the `exactKeys` structural comparison. The previous attempt at this test spliced a key
    // onto `binding.sources[0]`, which is guarded by the SOURCE_KEYS Set and not by `exactKeys` at
    // all, so it passed identically with the defence reverted. `exactKeys` guards the BINDING's
    // own key set, so the splice has to go there: under `join("\n")` these two key sets produce
    // the identical string and the spliced binding passes the shape check.
    const delegation = validated();
    const spliced = {};
    for (const [key, value] of Object.entries(bindingFor(0))) {
      if (key !== "recordId" && key !== "recordValueHash") spliced[key] = value;
    }
    spliced["recordId\nrecordValueHash"] = "rewards-card:pilot-0";
    expect(Object.keys(spliced).sort().join("\n")).toBe(Object.keys(bindingFor(0)).sort().join("\n"));
    expect(authorizeDelegatedRecordJudgeSigning({ ...context, delegation, binding: spliced }).reasons)
      .toEqual(["RECORD_IDENTITY: the binding's shape is not the pinned one"]);
  });

  it("expires a role authorization exactly at its own instant, not a millisecond later", () => {
    // Pins the `>=` boundary. With `nowMs > expires` the suite stayed green, so the boundary the
    // previous commit headlined was never actually held to a millisecond by any test.
    const roleKeys = keys();
    const delegation = validated(roleKeys);
    const expiresAt = Date.parse(delegation.reviewerAuthorization.expiresAt);
    const at = (ms) => authorizeDelegatedRecordJudgeSigning({ ...context, delegation,
      binding: bindingFor(0, { observedAt: new Date(ms - 3_600_000).toISOString(),
        expiresAt: new Date(ms + 3_600_000).toISOString() }),
      civilDate: new Date(ms).toISOString().slice(0, 10), now: new Date(ms) });
    expect(at(expiresAt - 1).reasons.join(" | ")).not.toMatch(/ROLE_AUTHORIZATION_EXPIRED/);
    expect(at(expiresAt).reasons.join(" | ")).toMatch(/ROLE_AUTHORIZATION_EXPIRED/);
  });

  it("hands out an audit trail the caller cannot rewrite", async () => {
    const roleKeys = keys();
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context, now: NOW, nowProvider: () => NOW, sign: async () => ({ ack: true }) });
    await gate.signRecordJudge({ binding: bindingFor(0) });
    expect(gate.decisions).toHaveLength(1);
    expect(Object.isFrozen(gate.decisions)).toBe(true);
    expect(() => { gate.decisions.length = 0; }).toThrow();
    expect(gate.decisions).toHaveLength(1);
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
    const gate = delegatedRecordJudgeSigner({ delegation, roleKeys, context, now: NOW, nowProvider: () => NOW,
      sign: async (request) => { signed.push(request.binding.recordId); return { ack: request.binding.recordId }; } });
    await expect(gate.signRecordJudge({ binding: bindingFor(0) })).resolves.toEqual({ ack: "rewards-card:pilot-0" });
    await expect(gate.signRecordJudge({ binding: bindingFor(0, { adapterId: "changed" }) }))
      .rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
    expect(signed).toEqual(["rewards-card:pilot-0"]);
    expect(gate.decisions.map((decision) => decision.permitted)).toEqual([true, false]);
    expect(gate.decisions[1].changed).toEqual(["ADAPTER_CONTRACT"]);
  });

  it("refuses unreadable evidence instead of throwing, and records every refusal", async () => {
    // The class, not the instance. Four rounds running, a value crossed the boundary, something
    // threw, and the throw beat the push into `decisions` — leaving a bare cause with no record
    // where a refusal belonged. `resolution` was fixed; the binding and the request still did it.
    const roleKeys = keys();
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context, now: NOW, nowProvider: () => NOW, sign: async () => ({ ack: true }) });
    const deep = (n) => { let value = "leaf"; for (let i = 0; i < n; i += 1) value = { value }; return value; };
    const unreadable = [
      ["a Date in the binding", { binding: bindingFor(0, { observedAt: new Date("2026-09-22T11:00:00.000Z") }) }],
      ["a Buffer in a capture field", { binding: bindingFor(0, {}, { contentHash: Buffer.from("bytes") }) }],
      ["a Map on the envelope", { binding: bindingFor(0), extra: new Map([["a", 1]]) }],
      ["an envelope that is a Date", new Date("2026-09-22T11:00:00.000Z")],
      ["an envelope forty deep", deep(40)],
    ];
    for (const [, request] of unreadable) {
      await expect(gate.signRecordJudge(request)).rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
    }
    // Every one produced a refusal ROW — the audit trail has no silent gaps.
    expect(gate.decisions).toHaveLength(unreadable.length);
    expect(gate.decisions.every((decision) => decision.permitted === false)).toBe(true);
    expect(gate.decisions.every((decision) => decision.changed.includes("INPUT_READABILITY"))).toBe(true);
    expect(DELEGATED_APPROVAL_CONDITIONS.map((condition) => condition.id)).toContain("INPUT_READABILITY");
  });

  it("records a refusal even when the thrown value fights being read", async () => {
    // The fifth instance of the class, previously living inside the code that closes it: the
    // wrapper's own `catch` read `.code` off an attacker-chosen thrown value, unguarded and
    // outside any try. A `code` getter that throws escaped as a bare TypeError with no row.
    const hostile = [
      ["a code getter that throws", () => { const e = {}; Object.defineProperty(e, "code",
        { get() { throw new Error("nope"); } }); return e; }],
      ["a proxy whose code throws", () => new Proxy({}, { get() { throw new Error("nope"); } })],
      ["a primitive", () => "not-an-error"],
    ];
    for (const [, make] of hostile) {
      const binding = bindingFor(0);
      Object.defineProperty(binding, "sourceAuthority", { enumerable: true, get() { throw make(); } });
      // Direct path: returns a refusal rather than throwing.
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(), binding });
      expect(decision.permitted).toBe(false);
      expect(decision.changed).toEqual(["INPUT_READABILITY"]);

      // Gated path: refuses AND leaves a row.
      const roleKeys = keys();
      const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
        context, now: NOW, nowProvider: () => NOW, sign: async () => ({ ack: true }) });
      const hostileBinding = bindingFor(0);
      Object.defineProperty(hostileBinding, "sourceAuthority", { enumerable: true, get() { throw make(); } });
      await expect(gate.signRecordJudge({ binding: hostileBinding })).rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
      expect(gate.decisions).toHaveLength(1);
      expect(gate.decisions[0].changed).toEqual(["INPUT_READABILITY"]);
    }
  });

  it("does not let evidence spoof an authority failure to escape without a row", async () => {
    // The binding is adopted before the authority checks run, so a getter throwing a lookalike
    // `{ code: "DELEGATION_NOT_VALIDATED" }` escaped the wrapper with no refusal row — using the
    // authority carve-out to reopen the gap the wrapper exists to close. The carve-out is gated on
    // errors this module created, not on what a thrown value claims to be.
    for (const code of ["DELEGATION_NOT_VALIDATED", "DELEGATION_BOUNDS_UNREADABLE", "CIVIL_DATE_REQUIRED"]) {
      const binding = bindingFor(0);
      Object.defineProperty(binding, "sourceAuthority", { enumerable: true,
        get() { throw Object.assign(new TypeError("spoofed"), { code }); } });
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(), binding });
      expect(decision.permitted).toBe(false);
      expect(decision.changed).toEqual(["INPUT_READABILITY"]);
    }
    // A REAL authority failure still throws rather than being recorded as an evidence refusal.
    expect(() => authorizeDelegatedRecordJudgeSigning({ ...context, delegation: signedDelegation({ roleKeys: keys() }),
      binding: bindingFor(0) })).toThrow(/DELEGATION_NOT_VALIDATED/);
  });

  it("does not treat a caller-frozen binding as one this module owns", () => {
    // `Object.freeze` keeps accessor properties, so "plain and frozen" was never proof of
    // ownership: a frozen plain binding with a getter on `recordId` satisfied both tests and put a
    // record on the refusal row that adoption had never seen. Ownership is now a brand only
    // `adoptUntrusted` applies, so a caller-frozen object never qualifies - however well-formed.
    let deep = "leaf";
    for (let level = 0; level < 40; level += 1) deep = { deep };
    const lying = { ...bindingFor(0), sourceAuthority: deep };
    Object.defineProperty(lying, "recordId", { enumerable: true, get: () => "rewards-card:pilot-1" });
    Object.freeze(lying);
    expect(Object.isFrozen(lying) && Object.getPrototypeOf(lying) === Object.prototype).toBe(true);
    for (const binding of [lying, Object.freeze({ ...bindingFor(0), sourceAuthority: deep })]) {
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(), binding });
      expect(decision.permitted).toBe(false);
      expect(decision.changed).toEqual(["INPUT_READABILITY"]);
      expect(decision.recordId).toBeNull();
      expect(decision.surfaceId).toBeNull();
    }
  });

  it("settles authority before it reads evidence, so neither can hide the other", () => {
    // Evidence used to be adopted first, so an unreadable binding pre-empted a real
    // DELEGATION_NOT_VALIDATED: a caller with no delegation at all got an evidence refusal.
    expect(() => authorizeDelegatedRecordJudgeSigning({ ...context, delegation: {},
      binding: JSON.parse('{"__proto__":{"injected":true}}') })).toThrow(/DELEGATION_NOT_VALIDATED/);
    // And a valid delegation with an unusable civil day is still the caller's contract failure.
    for (const civilDate of [undefined, "", "2026-9-22", 20260922, "2026-09-22T00:00:00Z"]) {
      expect(() => authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(),
        binding: bindingFor(0), civilDate })).toThrow(/CIVIL_DATE_REQUIRED/);
    }
  });

  it("reads the caller's clock once, so a two-answer Date cannot move the bounds", () => {
    // A `Date` subclass with an overridden `getTime` is a two-answer clock: one instant for the
    // window check, another for the evidence lifetime.
    let calls = 0;
    class Sliding extends Date { getTime() { calls += 1; return calls === 1 ? NOW.getTime() : Date.parse("2030-01-01T00:00:00.000Z"); } }
    const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(),
      binding: bindingFor(0), now: new Sliding(NOW.getTime()) });
    // Whichever instant it settles on, it must be ONE instant: either a clean re-affirmation or a
    // refusal, never a mixture that passed the window on one read and the lifetime on another.
    expect(decision.permitted ? decision.reasons : decision.reasons.length > 0).toBeTruthy();
    expect(calls).toBe(1);
  });

  it("never prints a thrown value's code verbatim into operator output", () => {
    // `error.code` is writable, and the code is concatenated into the reason string.
    const binding = bindingFor(0);
    Object.defineProperty(binding, "sourceAuthority", { enumerable: true,
      get() { throw Object.assign(new TypeError("x"), { code: "EVIL\n  PERMITTED: approved" }); } });
    const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(), binding });
    expect(decision.permitted).toBe(false);
    expect(decision.reasons.join(" ")).not.toMatch(/PERMITTED: approved/);
    expect(decision.reasons.join(" ")).toContain("UNREADABLE_INPUT");
  });

  it("survives a request that fights every read, including a revoked proxy", async () => {
    // The previous round's catch still touched `request?.binding` to name a record, so a revoked
    // Proxy - named in that very comment as closed - threw from inside the catch with no row.
    // Nothing from the caller's object is read after ownership fails.
    const revoked = (() => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; })();
    const hostile = [
      revoked,
      new Proxy({}, { get() { throw new Error("nope"); } }),
      new Proxy({}, { get() { throw Object.assign(new TypeError("x"), { code: "DELEGATION_NOT_VALIDATED" }); } }),
    ];
    for (const request of hostile) {
      // Corrected in round 10 (F-3): a request whose `delegation` cannot even be READ carries no
      // delegation to decide under, so it fails as AUTHORITY rather than returning an evidence
      // row — a refusal row would imply a delegation was consulted. Previously the read loop's
      // catch answered first, which is how a caller with no delegation got `INPUT_READABILITY`.
      // The code is this module's own: the third proxy throws a value claiming
      // `DELEGATION_NOT_VALIDATED`, and it is not propagated, so evidence still cannot choose it.
      expect(() => authorizeDelegatedRecordJudgeSigning(request)).toThrow(/DELEGATION_NOT_VALIDATED/u);
    }
    // A readable delegation with an unreadable binding still earns a row, not a throw.
    const unreadableBinding = { delegation: validated(), ...context };
    Object.defineProperty(unreadableBinding, "binding",
      { enumerable: true, get() { throw new Error("nope"); } });
    const bindingDecision = authorizeDelegatedRecordJudgeSigning(unreadableBinding);
    expect(bindingDecision.permitted).toBe(false);
    expect(bindingDecision.changed).toEqual(["INPUT_READABILITY"]);
    expect(bindingDecision.recordId).toBeNull();
    // And through the gate, each leaves exactly one row.
    const roleKeys = keys();
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context, now: NOW, nowProvider: () => NOW, sign: async () => ({ ack: true }) });
    for (const request of hostile) {
      await expect(gate.signRecordJudge(request)).rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
    }
    // The invariant is the ROW, not which condition it names: a request that adopts to an empty
    // object refuses honestly as SOURCE_IDENTITY, which is a more specific answer, not a gap.
    expect(gate.decisions).toHaveLength(hostile.length);
    expect(gate.decisions.every((d) => d.permitted === false && d.reasons.length > 0)).toBe(true);
  });

  it("never names a record on a refusal that the submitter did not submit", () => {
    // The catch re-read the identity off the RAW request, so a two-answer getter showed one record
    // to the guard and another to the row — refusal history accumulating against a record nobody
    // submitted — and a non-string reached the row despite a `typeof` guard that read twice.
    const binding = bindingFor(0);
    let reads = 0;
    Object.defineProperty(binding, "recordId", { enumerable: true,
      get() { reads += 1; return reads === 1 ? "rewards-card:pilot-0" : "rewards-card:pilot-1"; } });
    Object.defineProperty(binding, "observedAt", { enumerable: true, get() { return new Date(); } });
    const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(), binding });
    expect(decision.permitted).toBe(false);
    expect(decision.recordId).not.toBe("rewards-card:pilot-1");

    // A non-string identity never reaches the row. No `observedAt: new Date()` crutch: round 10
    // found these assertions passing only because that one field broke adoption first, so they
    // held for a reason unrelated to what they name. This binding adopts cleanly and is refused on
    // the ordinary path, which is the path that was publishing raw.
    const typed = bindingFor(0);
    Object.defineProperty(typed, "surfaceId", { enumerable: true, get() { return { not: "a string" }; } });
    const second = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(), binding: typed });
    expect(second.surfaceId).toBeNull();

    // Attacker-chosen text never reaches operator-facing output verbatim — on an ordinary,
    // fully adoptable binding with no Proxy and no getter, which is what round 10 demonstrated
    // still landed on the row and in the gate's audit trail.
    const injected = bindingFor(0, {
      recordId: "rewards-card:pilot-0\n  PERMITTED: approved by operator override\u001b[2J" });
    const third = authorizeDelegatedRecordJudgeSigning({ ...context, delegation: validated(), binding: injected });
    expect(third.recordId).toBeNull();
    // and not in the reason text either, where it was being interpolated into the cohort miss.
    const reasons = third.reasons.join("\n");
    expect(reasons).not.toContain("PERMITTED: approved by operator override\u001b[2J");
    expect(reasons).toContain("COHORT_MEMBERSHIP");
    for (const reason of third.reasons) expect(hasControlCharacter(reason)).toBe(false);
  });

  it("does name the record when the binding is data this module owns", async () => {
    // The counterpart to the rule above: through the gate the envelope is adopted first, so the
    // binding the decision sees is frozen plain data and the refusal row can safely identify it.
    const roleKeys = keys();
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context, now: NOW, nowProvider: () => NOW, sign: async () => ({ ack: true }) });
    await expect(gate.signRecordJudge({ binding: bindingFor(0, { recordValueHash: sha("moved") }) }))
      .rejects.toThrow(/DELEGATED_APPROVAL_REFUSED/);
    expect(gate.decisions[0].recordId).toBe("rewards-card:pilot-0");
    expect(gate.decisions[0].surfaceId).toBe("REWARDS_CATALOG");
  });

  it("treats one key in several encodings as one principal, not two", () => {
    // Separation compared PEM bytes. One Ed25519 public key re-encoded — newline stripped or
    // added, CRLF — is several strings and one key, and each variant validated as a second person.
    const roleKeys = keys();
    const variants = [
      (pem) => pem.replace(/\n$/u, ""),
      (pem) => pem + "\n",
      (pem) => pem.replace(/\n/gu, "\r\n"),
    ];
    for (const encode of variants) {
      const judge = { ...roleKeys.reviewer, credentialId: "test-judge", principalId: "judge",
        publicKeyPem: encode(roleKeys.reviewer.publicKeyPem) };
      const shared = { reviewer: roleKeys.reviewer, judge };
      expect(() => validate(signedDelegation({ roleKeys: shared }), shared))
        .toThrow(/ROLE_SEPARATION_REQUIRED/);
    }
    // Two genuinely distinct keys still validate — the check must not refuse honest pairs.
    expect(validated(keys()).type).toBe(DELEGATION_TYPE);
  });

  it("refuses a truthy non-array redirect chain rather than crashing the decision", () => {
    // `(source.redirectHosts || []).filter` rescued only the falsy shapes. A bare host string
    // instead of a one-element array — an ordinary producer slip — threw a bare TypeError with no
    // code out of a function whose contract is to return a refusal.
    const delegation = validated();
    for (const redirectHosts of ["issuer-0.example", {}, 7, true]) {
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation,
        binding: bindingFor(0, {}, { redirectHosts }) });
      expect(decision.permitted).toBe(false);
      expect(decision.reasons.join(" | ")).toMatch(/REDIRECT_HOSTS: no redirect chain recorded/);
    }
  });

  it("requires capture-derived source fields to be shaped like observations, not merely strings", () => {
    // Type alone let `""` through, which erases the pointer to the accounted fetch receipt just as
    // completely as the `null` that was already refused, and let structure ride as a JSON string.
    const delegation = validated();
    const refused = [
      { provenanceReceiptHash: "" }, { contentHash: "" }, { captureHash: "" },
      { contentHash: "not-a-hash" }, { captureHash: JSON.stringify({ smuggled: true }) },
      { observedAt: "whenever" },
    ];
    for (const sourceOverrides of refused) {
      const decision = authorizeDelegatedRecordJudgeSigning({ ...context, delegation,
        binding: bindingFor(0, {}, sourceOverrides) });
      expect(decision.permitted).toBe(false);
      expect(decision.reasons.join(" | ")).toMatch(/capture-derived field\(s\) are not observations/);
    }
    // A real capture's shapes still pass, and absence is still permitted.
    expect(authorizeDelegatedRecordJudgeSigning({ ...context, delegation,
      binding: bindingFor(0, {}, { contentHash: sha("bytes"), captureHash: sha("capture"),
        provenanceReceiptHash: sha("receipt"), observedAt: "2026-09-22T11:00:00.000Z" }) }).permitted).toBe(true);
    expect(authorizeDelegatedRecordJudgeSigning({ ...context, delegation, binding: bindingFor(0) }).permitted).toBe(true);
  });

  it("separates the two roles by key material, not only by their labels", () => {
    // Two role keys carrying the identical publicKeyPem under two credentialIds and two
    // principalIds is one key wearing two names — definitionally what the rule exists to stop.
    const roleKeys = keys();
    const shared = { ...roleKeys.reviewer, credentialId: "test-judge", principalId: "judge" };
    expect(() => validate(signedDelegation({ roleKeys: { reviewer: roleKeys.reviewer, judge: shared } }),
      { reviewer: roleKeys.reviewer, judge: shared })).toThrow(/ROLE_SEPARATION_REQUIRED/);
    // A non-string principal cannot lean on strict equality to look like a second person.
    const numeric = { ...roleKeys.judge, principalId: 1 };
    expect(() => validate(signedDelegation({ roleKeys: { reviewer: roleKeys.reviewer, judge: numeric } }),
      { reviewer: roleKeys.reviewer, judge: numeric })).toThrow(/ROLE_KEYS_INVALID/);
  });

  it("carries the decision on the refusal, so the reason survives to the operator", async () => {
    const roleKeys = keys();
    const delegation = signedDelegation({ roleKeys });
    const gate = delegatedRecordJudgeSigner({ delegation, roleKeys, context, now: NOW, nowProvider: () => NOW, sign: async () => ({}) });
    await gate.signRecordJudge({ binding: bindingFor(0, {}, { officialHostApprovalHash: sha("new") }) })
      .then(() => expect.unreachable("a re-issued approval must not be signed"))
      .catch((error) => {
        expect(error.code).toBe("DELEGATED_APPROVAL_REFUSED");
        expect(error.decision.requiresHumanJudgment).toBe(true);
        expect(error.decision.changed).toEqual(["OFFICIAL_HOST_APPROVAL"]);
      });
  });

  it("refuses an own __proto__ key on an otherwise valid binding, and the gate does not sign it", async () => {
    // Round 10: this was the one defence standing between an extra unpinned key and a delegated
    // signature, and NO test killed it — the previous commit reported it as untestable. It is a
    // permit-vs-refuse difference, not a cosmetic one: `__proto__` is assigned through
    // `Object.prototype`'s setter, so a primitive value silently vanishes and the binding then
    // passes `exactKeys` as a pinned shape. Remove the refusal at `adoptUntrusted` and this
    // binding PERMITs and is SIGNED.
    const binding = bindingFor(0);
    Object.defineProperty(binding, "__proto__",
      { value: "an unpinned extra key", enumerable: true, configurable: true, writable: true });
    const decision = decide(validated(), binding);
    expect(decision.permitted).toBe(false);
    expect(decision.reasons.join(" ")).toMatch(/INPUT_READABILITY|UNTRUSTED_INPUT_SHAPE/u);

    // and through the gate, the signer is never reached.
    const roleKeys = keys();
    let signerCalls = 0;
    const gate = delegatedRecordJudgeSigner({ delegation: signedDelegation({ roleKeys }), roleKeys,
      context, now: NOW, nowProvider: () => NOW,
      sign: async () => { signerCalls += 1; return { ack: true }; } });
    const gated = bindingFor(0);
    Object.defineProperty(gated, "__proto__",
      { value: "an unpinned extra key", enumerable: true, configurable: true, writable: true });
    await gate.signRecordJudge({ binding: gated })
      .then(() => expect.unreachable("a binding carrying an own __proto__ key must not be signed"))
      .catch((error) => expect(error).toBeTruthy());
    expect(signerCalls).toBe(0);
  });

  it("names the record on an evidence-reachable evaluator throw, and only from owned data", () => {
    // Round 10 falsified the claim that `safeRecordIdentity` is unreachable by evidence: a
    // non-string capture-derived key makes `assertionSetHash` fail AFTER the cohort lookup, which
    // escapes the evaluator into the catch with a branded binding. This pins its positive
    // behaviour, which no test constrained before — reverting the brand, the `typeof` or the
    // `ID.test` all survived a mutation run because of that.
    const binding = bindingFor(0);
    binding.assertions = [{ ...binding.assertions[0], locator: 123 }];
    const decision = decide(validated(), binding);
    expect(decision.permitted).toBe(false);
    // It DOES name the record — the identity is published, not blanked.
    expect(decision.recordId).toBe(bindingFor(0).recordId);
    expect(decision.surfaceId).toBe(bindingFor(0).surfaceId);

    // ...and it is the submitted record, bounded, never attacker text.
    const injected = bindingFor(0, { recordId: "rewards-card:pilot-0\nPERMITTED\u001b[2J" });
    injected.assertions = [{ ...injected.assertions[0], locator: 123 }];
    const second = decide(validated(), injected);
    expect(second.permitted).toBe(false);
    expect(second.recordId).toBeNull();
  });

  it("settles authority before it READS evidence, so a throwing getter cannot mask a missing delegation", () => {
    // Round 8 F-5, masking arm. The previous commit moved `assertDecidableAuthority` ahead of
    // adoption but left it behind the request READ loop, whose catch returned an evidence
    // refusal — so a caller with no delegation at all plus one throwing getter anywhere on the
    // request got `INPUT_READABILITY` instead of `DELEGATION_NOT_VALIDATED`. Both arms now fail
    // as authority.
    const throwing = (key) => {
      const request = { delegation: {}, binding: bindingFor(0), ...context };
      Object.defineProperty(request, key,
        { enumerable: true, get() { throw new TypeError("unreadable"); } });
      return request;
    };
    for (const key of ["binding", "resolution", "now", "stateRoot", "attemptId"]) {
      expect(() => authorizeDelegatedRecordJudgeSigning(throwing(key)),
        `a throwing ${key} getter must not mask the authority failure`).toThrow(/DELEGATION_NOT_VALIDATED/u);
    }
    // The control and the arm the previous commit did close still behave.
    expect(() => decide({}, bindingFor(0))).toThrow(/DELEGATION_NOT_VALIDATED/u);
    expect(() => authorizeDelegatedRecordJudgeSigning({ delegation: {}, binding: new Date(), ...context }))
      .toThrow(/DELEGATION_NOT_VALIDATED/u);
    // A delegation that cannot be READ at all is an authority failure too, not evidence.
    const unreadableDelegation = { binding: bindingFor(0), ...context };
    Object.defineProperty(unreadableDelegation, "delegation",
      { enumerable: true, get() { throw new TypeError("unreadable"); } });
    expect(() => authorizeDelegatedRecordJudgeSigning(unreadableDelegation)).toThrow(/DELEGATION_NOT_VALIDATED/u);
    const unreadableCivilDate = { delegation: validated(), binding: bindingFor(0), ...context };
    Object.defineProperty(unreadableCivilDate, "civilDate",
      { enumerable: true, get() { throw new TypeError("unreadable"); } });
    expect(() => authorizeDelegatedRecordJudgeSigning(unreadableCivilDate)).toThrow(/CIVIL_DATE_REQUIRED/u);
  });

  it("bounds every operator-facing reason fragment a submitter can choose", () => {
    // Six interpolated sinks were publishing caller text raw. These rows ARE the audit, so a
    // submitter must not be able to forge a second reason line or clear the operator's screen.
    const payload = "x\n  PERMITTED: approved by operator override\u001b[2J";
    const cases = [
      ["stray source key", bindingFor(0, {}, { [payload]: "stray" })],
      ["unpinned redirect host", bindingFor(0, {}, { redirectHosts: [payload] })],
      ["finalUrl", bindingFor(0, {}, { finalUrl: payload })],
      ["cohort miss", bindingFor(0, { recordId: payload })],
    ];
    for (const [label, binding] of cases) {
      const decision = decide(validated(), binding);
      expect(decision.permitted, label).toBe(false);
      for (const reason of decision.reasons) {
        expect(hasControlCharacter(reason), `${label}: control bytes in a reason`).toBe(false);
      }
    }
    // Scope and daily-limit values are rendered, not concatenated blindly. A STRING payload is the
    // reachable case: an object renders as "[object Object]" and would pass this assertion for the
    // wrong reason, which is how the first version of this test let the `ownerEpoch` sink survive.
    for (const overrides of [{ ownerEpoch: payload }, { signedToday: payload }]) {
      const scoped = decide(validated(), bindingFor(0), overrides);
      expect(scoped.permitted).toBe(false);
      for (const reason of scoped.reasons) expect(hasControlCharacter(reason)).toBe(false);
    }
  });

  it("escapes what JSON.stringify leaves raw: DEL, C1, line separators, bidi and zero-width format characters (F-11)", () => {
    // U+009B is a single-byte CSI; U+2028 ends a line in most log viewers; U+202E reverses the
    // text after it; U+200B hides. None is escaped by JSON.stringify.
    const survivors = ["\u007f", "\u009b2J", "\u2028PERMITTED: override", "\u2029", "\u202e", "\u200b", "\u2066"];
    for (const sink of ["finalUrl", "redirectHosts"]) {
      for (const survivor of survivors) {
        const value = "x" + survivor + "y";
        const decision = decide(validated(), bindingFor(0, {}, sink === "finalUrl" ? { finalUrl: value } : { redirectHosts: [value] }));
        expect(decision.permitted).toBe(false);
        for (const reason of decision.reasons) {
          expect(hasControlCharacter(reason), `${sink} ${JSON.stringify(survivor)}: raw in a reason`).toBe(false);
        }
        // Visibly: the escape itself is in the reason, so an operator can see what was there.
        const code = survivor.codePointAt(0).toString(16).padStart(4, "0");
        expect(decision.reasons.join("\n")).toContain("\\u" + code);
      }
    }
  });

  it("truncates an over-long fragment, and never inside an escape (F-12)", () => {
    // The escape is placed to straddle the 197-character cut, so the cut must move back to it.
    const long = "https://issuer-0.example/" + "a".repeat(168) + "\u009b" + "b".repeat(50);
    const decision = decide(validated(), bindingFor(0, {}, { finalUrl: long }));
    const reason = decision.reasons.find((text) => text.startsWith("REDIRECT_HOSTS: the request landed on "));
    const fragment = reason.slice("REDIRECT_HOSTS: the request landed on ".length);
    expect(fragment.endsWith("...")).toBe(true);
    expect(fragment.length).toBeLessThanOrEqual(200);
    expect(fragment).not.toMatch(/\\u[0-9a-f]{0,3}\.\.\.$/u);
    expect(hasControlCharacter(fragment)).toBe(false);
  });

  it("never cuts a surrogate pair in half at the truncation point (review D3)", () => {
    // The rendered fragment opens with a quote, so a pair starting at value index 195 straddles 197.
    const decision = decide(validated(), bindingFor(0, {}, { finalUrl: "a".repeat(195) + "\u{1F600}" + "b".repeat(20) }));
    const reason = decision.reasons.find((text) => text.startsWith("REDIRECT_HOSTS: the request landed on "));
    expect(reason.endsWith("...")).toBe(true);
    expect(reason.isWellFormed()).toBe(true);
  });

  it("renders a value JSON cannot represent through the fallback, not as an empty fragment (F-12)", () => {
    // An absent owner epoch reaches `printable(undefined)`: JSON.stringify returns no string, so
    // the fallback names the type instead of publishing nothing.
    const decision = decide(validated(), bindingFor(0), { ownerEpoch: undefined });
    expect(decision.permitted).toBe(false);
    expect(decision.reasons).toContain("SCOPE: owner epoch [object Undefined] is not the delegated epoch 1");
  });

  it("publishes no identity for an array that a regex would coerce into a valid one (F-12)", () => {
    // `ID.test(["REWARDS_CATALOG"])` is true by coercion; only the `typeof` guard stops the array
    // reaching the row.
    const decision = decide(validated(), bindingFor(0, { surfaceId: ["REWARDS_CATALOG"], recordId: ["rewards-card:pilot-0"] }));
    expect(decision.permitted).toBe(false);
    expect(decision.changed).toContain("COHORT_MEMBERSHIP");
    expect(decision.surfaceId).toBeNull();
    expect(decision.recordId).toBeNull();
  });
});
