// Bounded record-judge delegation (packet row K-2).
//
// The capture standing policy already removes per-day *capture* signing. What it does not cover
// is the record-judge acknowledgement: a per-binding approval of evidence, with a 30-minute
// lifetime, that says "this is what the catalog should believe". Delegating that is a real
// expansion of authority, so the line it draws has to be stated rather than implied:
//
//   **A delegation re-affirms an unchanged configuration. It never approves a change.**
//
// Everything a delegated signature covers must already have been approved by a person in a
// pinned baseline — the same cohort, the same record identities, the same sources and hosts, the
// same adapter and extraction contracts, the same official-host approvals, the same snapshot.
// The only thing that is allowed to differ between one day and the next is the *observation*:
// fresh bytes from a pinned source, captured by a metered attempt. That is a judgement a machine
// can make, because it is a comparison, not an opinion.
//
// Anything that differs in kind — a source that moved, a host that appeared in a redirect chain,
// an adapter whose contract hash changed, an official-host approval that was re-issued, a record
// whose identity hash moved, a different snapshot, or a proof that resolved with warnings — is
// exactly where a person's judgement was doing work, and it is refused with a reason naming what
// changed. `requiresHumanJudgment` is not a warning; the signature does not happen.
//
// This module decides. It does not sign, install, activate or issue anything, and the delegation
// documents it validates are inert until someone installs one.
import crypto from "node:crypto";

export const DELEGATION_TYPE = "a6-record-judge-standing-delegation";
export const DELEGATION_DOMAIN = "CATALYST_A6_RECORD_JUDGE_DELEGATION_V1";
export const DELEGATION_AUTHORIZATION_TYPE = "a6-record-judge-delegation-role-authorization";
export const DELEGATION_CAPABILITY = "APPROVE_UNCHANGED_PILOT_RECORD_EVIDENCE";
const MAX_WINDOW_MS = 31 * 86_400_000;
const HASH = /^[a-f0-9]{64}$/u;
const COMMIT = /^[a-f0-9]{40}$/u;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u;
const CIVIL = /^\d{4}-\d\d-\d\d$/u;

/**
 * Publish a caller-supplied identity on a decision row, or nothing.
 *
 * Round 10 found `safeRecordIdentity` applying `ID` to the path evidence cannot reach while the
 * path every ordinary refusal takes published `binding.recordId` raw — so a fully adoptable
 * binding, no Proxy and no getter, put newline-and-ANSI text straight onto the row and into the
 * gate's audit trail, and a non-string object onto `surfaceId`. The bound belongs where the value
 * is published, not only where it was easiest to add.
 */
const identityOrNull = (value) => (typeof value === "string" && ID.test(value) ? value : null);

/**
 * Render a caller-supplied value into an operator-facing reason fragment.
 *
 * These rows ARE the audit for this component, so a submitter must not be able to forge structure
 * in one: newlines that fake a second reason, ANSI escapes that erase the screen, and unbounded
 * length are the payload, not the identifier. A well-formed identifier is published as it is;
 * anything else is rendered with every control and format character escaped as `\uXXXX` — so it
 * shows, visibly and inertly, rather than acting — and truncated. `JSON.stringify` is guarded
 * because the same callers hand it a throwing getter and a circular object, and `String(value)` is
 * never used on caller data because `Symbol.toPrimitive` is theirs to define.
 *
 * `JSON.stringify` alone escapes only C0. Round 11 (F-11) found DEL, the C1 block — which holds a
 * single-byte CSI — and U+2028/U+2029 surviving it raw; bidirectional overrides and zero-width
 * characters (Unicode `Cf`) can reorder or hide text the same way. They are all escaped now, on
 * the fallback branch as well, and *before* truncation so an escape is never cut in half.
 */
const UNSAFE_IN_REASON = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const inert = (text) => text.replace(UNSAFE_IN_REASON,
  (character) => "\\u" + character.codePointAt(0).toString(16).padStart(4, "0"));
function printable(value) {
  if (typeof value === "string" && ID.test(value)) return value;
  let rendered = null;
  try { rendered = JSON.stringify(value); } catch { rendered = null; }
  if (typeof rendered !== "string") rendered = Object.prototype.toString.call(value);
  rendered = inert(rendered);
  if (rendered.length <= 200) return rendered;
  // Cut at 197 without splitting an escape or a surrogate pair.
  let cut = 197;
  const escape = rendered.lastIndexOf("\\u", cut);
  if (escape >= 0 && escape + 6 > cut) cut = escape;
  if (cut > 0 && /[\uD800-\uDBFF]/u.test(rendered[cut - 1])) cut -= 1;
  return rendered.slice(0, cut) + "...";
}

// Only `validateRecordJudgeDelegation` puts a document in here, and nothing can forge membership.
// An earlier version branded validated delegations with a plain SHA-256 of their own fields,
// which a forger recomputes trivially — a shape check wearing a validation name.
const validatedDelegations = new WeakSet();
export const isValidatedDelegation = (value) => validatedDelegations.has(value);

/**
 * Take ownership of untrusted input, once, at the boundary.
 *
 * Three rounds of review found the same defect in three places, so the rule is now structural
 * rather than per-call: **every value that crosses into this module is read exactly once, copied
 * into plain data this module owns, and deeply frozen — before any guard looks at it.** Each
 * guard then reads the copy, so no two guards can see different values.
 *
 * The earlier `deepFreezeClone` did the copying but ran *last*, after validation and after the
 * role signatures had been checked. That made the final read authoritative: a getter or Proxy on
 * the caller's `baseline` could return the approved cohort to the shape checks and the signature
 * hash, and a longer one to the read that became the trusted, branded document. Copying first is
 * what closes that, and it closes the binding's fields and `sign()`'s argument at the same time.
 *
 * Anything that is not plain data is refused rather than passed through by reference. A class
 * instance, a `Date`, a `Map` or any object carrying `toJSON` used to survive untouched, which
 * both kept a mutable handle inside a "frozen" document and let `toJSON` canonicalise as one
 * value while the object carried another.
 */
function adoptUntrusted(value, depth = 0) {
  if (depth > 32) fail("UNTRUSTED_INPUT_SHAPE");
  if (value === null) return null;
  const type = typeof value;
  if (type === "string" || type === "number" || type === "boolean" || type === "undefined") return value;
  // Reading `.length` and each index once; a Proxy may answer however it likes, but only once.
  if (Array.isArray(value)) return own(Object.freeze(Array.from(value, (entry) => adoptUntrusted(entry, depth + 1))));
  if (!plain(value)) fail("UNTRUSTED_INPUT_SHAPE");
  const adopted = {};
  // `Object.entries` performs one `get` per own enumerable string key. Symbol keys are dropped,
  // which is intended: nothing in this contract is keyed by a symbol, and canonicalisation
  // ignores them, so carrying them would be carrying something no guard can see.
  for (const [key, entry] of Object.entries(value)) {
    // An own `__proto__` key would have been assigned through the setter rather than stored,
    // which either mutated the copy's prototype — making an "adopted plain object" non-plain and
    // inheriting fields — or silently vanished, letting a document with one extra key still pass
    // an exact key-set check. Nothing in this contract is named `__proto__`.
    if (key === "__proto__") fail("UNTRUSTED_INPUT_SHAPE");
    adopted[key] = adoptUntrusted(entry, depth + 1);
  }
  return own(Object.freeze(adopted));
}

// The brand. `plain(x) && Object.isFrozen(x)` is NOT proof of ownership: `Object.freeze` keeps
// accessor properties, so a frozen plain object with a getter on `recordId` satisfied both tests
// and still answered differently on a later read. Only objects this module built are in here.
const adoptedObjects = new WeakSet();
const own = (value) => { adoptedObjects.add(value); return value; };

const fail = (code) => { throw Object.assign(new TypeError("record judge delegation: " + code), { code }); };

/**
 * The civil day of `when` in `timeZone`, as YYYY-MM-DD.
 *
 * Derived rather than accepted: the daily limit counts civil days, and a caller-supplied string
 * lets one real day be spent under several different names.
 */
function civilDateIn(timeZone, when) {
  if (!(when instanceof Date) || !Number.isFinite(when.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(when);
    const get = (type) => parts.find((part) => part.type === type)?.value;
    const [year, month, day] = [get("year"), get("month"), get("day")];
    return year && month && day ? `${year}-${month}-${day}` : null;
  } catch { return null; }
}
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : plain(value) ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
    : JSON.stringify(value);
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const iso = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value ? parsed : null;
};

const DELEGATION_KEYS = [
  "appSnapshotCommit", "baseline", "delegationId", "judgeAuthorization", "maxAnchorsPerCivilDay",
  "ownerEpoch", "ownerPrincipalId", "releaseClass", "reviewerAuthorization", "schemaVersion",
  "stateRoot", "timezone", "type", "windowEnd", "windowStart",
];
const AUTHORIZATION_KEYS = [
  "capability", "credentialId", "delegationCoreHash", "delegationId", "expiresAt", "issuedAt",
  "nonce", "principalId", "role", "schemaVersion", "signatureAlgorithm", "signatureBase64", "type",
];
// Everything here is configuration a person approved once. What is deliberately absent is the
// observation itself — `captureHash`, `contentHash`, `provenanceReceiptHash` and `observedAt`
// are what a fresh capture is *for*, and pinning them would make the delegation unusable rather
// than safe. Everything else about a binding is pinned, because a binding carries more than its
// bytes: an assertion set that could be emptied, an expiry that could be pushed years out, a
// final URL that could land somewhere else, a capture kind that could become a browser page.
const BASELINE_RECORD_KEYS = [
  "adapterContractHash", "adapterId", "assertionSetHash", "bindingSchemaVersion", "captureKind",
  "captureMediaType", "extractionAlgorithm", "extractionContractHash", "finalUrl",
  "maxEvidenceLifetimeMs", "officialHostApprovalHash", "proofTargetHash", "recordId",
  "recordValueHash", "redirectHosts", "registryEntryHash", "sourceAuthority", "sourceId",
  "sourceRole", "sourceUrl", "surfaceId",
];

/**
 * The pinned identity of a binding's assertions.
 *
 * Field paths alone left every value free; paths and values left the role, the proof unit and the
 * source index free. What is deliberately excluded is `locator`, `locatorHash` and
 * `sourceContentHash`: those are derived from the capture and change with every honest
 * observation, which is the one thing a delegation is for. Presence is encoded so that an absent
 * value and an explicit `null` do not collide.
 */
export const CAPTURE_DERIVED_ASSERTION_KEYS = Object.freeze(["locator", "locatorHash", "sourceContentHash"]);

export function assertionSetHash(assertions) {
  const rows = (Array.isArray(assertions) ? assertions : []).map((assertion) => {
    // Everything except the three capture-derived keys, so a field nobody thought to enumerate
    // is pinned by default rather than free by default. Enumerating what was pinned is how
    // `role`, `proofUnit` and `sourceIndex` stayed changeable after values were covered.
    // The excluded keys are observations, so they float — but they float as *strings*. Left
    // untyped they accepted an object or an array, which is an arbitrary payload riding through
    // the one part of the hash that is deliberately not pinned.
    if (plain(assertion)) {
      for (const key of CAPTURE_DERIVED_ASSERTION_KEYS) {
        const value = assertion[key];
        if (value !== undefined && value !== null && typeof value !== "string") fail("ASSERTION_OBSERVATION_SHAPE");
      }
    }
    const pinned = plain(assertion)
      ? Object.fromEntries(Object.entries(assertion).filter(([key]) => !CAPTURE_DERIVED_ASSERTION_KEYS.includes(key)))
      : assertion ?? null;
    // Presence is encoded so an absent value and an explicit `null` cannot collide.
    return [plain(assertion) ? Object.keys(pinned).sort() : null, pinned];
  });
  return sha256(canonical(rows));
}

/**
 * The exact top-level key set of a record-judge binding, as `buildPilotAnchorReceiptBindings`
 * produces it (`freshness-pilot-anchor-build.mjs:211-216`).
 *
 * Every *meaningful* field was already pinned, but a key nobody enumerated still rode through the
 * decision untouched and into the bytes the signer signs. Pinned here so the delegation approves
 * a shape it recognises rather than a superset of one.
 */
const BINDING_KEYS = [
  "adapterContractHash", "adapterId", "assertions", "expiresAt", "observedAt", "proofTargetHash",
  "recordId", "recordValueHash", "schemaVersion", "sourceAuthority", "sources", "surfaceId",
];

/**
 * Keys a binding's single source may carry. An allowlist rather than an exact set: the production
 * source carries capture-derived fields (`contentHash`, `captureHash`, `provenanceReceiptHash`,
 * `observedAt`) that a re-affirmation does not require to be present, so requiring all fifteen
 * would refuse honest shapes. Anything *outside* the list is smuggling.
 */
/**
 * The source's capture-derived fields: present on a real capture, absent on a re-affirmation that
 * does not carry one, and never pinned to a baseline value.
 *
 * They are the source-side counterpart of `CAPTURE_DERIVED_ASSERTION_KEYS`, but they are NOT typed
 * the same way, and an earlier comment here claiming they were was false. The assertion side
 * tolerates an explicit `null`; this side does not, and refuses it. The stricter reading is the
 * right one — a hash that floats is still a hash — so the comment is corrected rather than the
 * behaviour, because a reader reconciling the two would otherwise loosen this side to match.
 *
 * Typed AND formatted. Type alone let `""` through, which erases the pointer to the accounted
 * fetch receipt just as completely as the `null` that is refused, and let arbitrary structure ride
 * through as a JSON string. Each field states the shape a real capture produces.
 */
const SOURCE_OBSERVATION_FORMATS = Object.freeze({
  captureHash: HASH, contentHash: HASH, provenanceReceiptHash: HASH, observedAt: null,
});
const SOURCE_OBSERVATION_KEYS = Object.keys(SOURCE_OBSERVATION_FORMATS);

const SOURCE_KEYS = new Set([
  "captureHash", "captureKind", "captureMediaType", "contentHash", "extractionAlgorithm",
  "extractionContractHash", "finalUrl", "observedAt", "officialHostApprovalHash",
  "provenanceReceiptHash", "redirectHosts", "registryEntryHash", "sourceId", "sourceRole", "url",
]);

// Compared as structure, not as a joined string: a key containing the separator could otherwise
// spell two keys and pass. Latent today, because every pinned key is independently consumed.
const exactKeys = (value, keys) => plain(value)
  && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort());

/**
 * The bytes a role signs. The core excludes both authorizations, so each role signs the same
 * thing — and excludes `coreHash`, which the validator adds to its own return value: leaving it
 * in made a validated delegation fail to re-verify against itself.
 */
export function delegationCore(delegation) {
  const { reviewerAuthorization: _reviewer, judgeAuthorization: _judge, coreHash: _hash, ...core } = delegation || {};
  return core;
}
export function delegationCoreHash(delegation) { return sha256(canonical(delegationCore(delegation))); }
export function delegationSigningBytes(authorization) {
  const { signatureBase64: _signature, ...core } = authorization || {};
  return Buffer.from(DELEGATION_DOMAIN + "\n" + canonical(core));
}

function validateBaseline(baseline) {
  if (!Array.isArray(baseline) || baseline.length === 0) fail("BASELINE_REQUIRED");
  const keys = new Set();
  for (const record of baseline) {
    if (!exactKeys(record, BASELINE_RECORD_KEYS)
      || !ID.test(record.surfaceId || "") || !ID.test(record.recordId || "") || !ID.test(record.sourceId || "")
      || !HASH.test(record.recordValueHash || "") || !HASH.test(record.proofTargetHash || "")
      || !HASH.test(record.adapterContractHash || "") || !HASH.test(record.extractionContractHash || "")
      || !HASH.test(record.officialHostApprovalHash || "")
      || typeof record.adapterId !== "string" || !record.adapterId
      || typeof record.extractionAlgorithm !== "string" || !record.extractionAlgorithm
      || typeof record.sourceUrl !== "string" || !record.sourceUrl
      || !Array.isArray(record.redirectHosts) || record.redirectHosts.length === 0
      || record.redirectHosts.some((host) => typeof host !== "string" || !host)
      || !HASH.test(record.registryEntryHash || "") || !HASH.test(record.assertionSetHash || "")
      || typeof record.sourceRole !== "string" || !record.sourceRole
      || typeof record.captureKind !== "string" || !record.captureKind
      || typeof record.captureMediaType !== "string" || !record.captureMediaType
      || typeof record.finalUrl !== "string" || !record.finalUrl
      || typeof record.sourceAuthority !== "string" || !record.sourceAuthority
      || !Number.isSafeInteger(record.bindingSchemaVersion) || record.bindingSchemaVersion < 1
      || !Number.isSafeInteger(record.maxEvidenceLifetimeMs) || record.maxEvidenceLifetimeMs < 1) {
      fail("BASELINE_RECORD_INVALID");
    }
    const key = record.surfaceId + "\u0000" + record.recordId;
    if (keys.has(key)) fail("BASELINE_RECORD_DUPLICATED");
    keys.add(key);
  }
  return keys;
}

/**
 * Validate a delegation document and its two role authorizations.
 *
 * Both roles sign the same core hash with their own credential, nonce and validity, exactly as
 * the capture standing policy requires — a delegation signed by one role is not a delegation.
 */
export function validateRecordJudgeDelegation(untrusted, { roleKeys, now = new Date() } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : NaN;
  // Adopted before the first guard reads it, so the shape checks, the core hash the two role
  // signatures cover, and the document the gate ends up trusting are all the same bytes.
  const delegation = adoptUntrusted(untrusted);
  if (!Number.isFinite(nowMs) || !exactKeys(delegation, DELEGATION_KEYS)
    || delegation.schemaVersion !== 1 || delegation.type !== DELEGATION_TYPE
    || !ID.test(delegation.delegationId || "") || !ID.test(delegation.ownerPrincipalId || "")
    || !Number.isSafeInteger(delegation.ownerEpoch) || delegation.ownerEpoch < 1
    || delegation.timezone !== "America/New_York"
    || delegation.maxAnchorsPerCivilDay !== 1
    || !COMMIT.test(delegation.appSnapshotCommit || "")
    || delegation.releaseClass !== "SCOPED_PILOT"
    || typeof delegation.stateRoot !== "string" || !delegation.stateRoot) {
    fail("DELEGATION_INVALID");
  }
  validateBaseline(delegation.baseline);
  const start = iso(delegation.windowStart);
  const end = iso(delegation.windowEnd);
  // A delegation without an end is not a bounded grant. Thirty-one days is the same bound the
  // standing config carries, so the two expire on comparable horizons.
  if (start === null || end === null || end <= start || end - start > MAX_WINDOW_MS
    || nowMs < start || nowMs >= end) fail("DELEGATION_WINDOW_INVALID");
  if (!plain(roleKeys)) fail("ROLE_KEYS_INVALID");
  // The trust anchor is adopted too, and this is the input the first pass at "adopt everything"
  // missed. Each role key was read three times and its `credentialId` twice; a two-answer
  // accessor on `credentialId` showed one value to the signature check and another to the
  // separation-of-duties check, so a single credential could sign both role authorizations and
  // still pass `ROLE_SEPARATION_REQUIRED`. Only the five fields this module reads are copied,
  // because a caller may legitimately carry a live private-key handle alongside them and that is
  // not plain data.
  const roles = adoptUntrusted(Object.fromEntries(["reviewer", "judge"].map((name) => {
    // Read once, then guarded — guarding `roleKeys[name]` and reading it again validated an
    // object that was subsequently discarded.
    const key = roleKeys[name];
    if (!plain(key)) fail("ROLE_KEYS_INVALID");
    return [name, { credentialId: key.credentialId, principalId: key.principalId,
      publicKeyPem: key.publicKeyPem, validFrom: key.validFrom, validUntil: key.validUntil }];
  })));
  const coreHash = delegationCoreHash(delegation);
  for (const [name, role] of [["reviewer", "REVIEWER"], ["judge", "JUDGE"]]) {
    const authorization = delegation[name + "Authorization"];
    const key = roles[name];
    const issued = iso(authorization?.issuedAt);
    const expires = iso(authorization?.expiresAt);
    const keyFrom = iso(key?.validFrom);
    const keyUntil = iso(key?.validUntil);
    if (!exactKeys(authorization, AUTHORIZATION_KEYS) || authorization.schemaVersion !== 1
      || authorization.type !== DELEGATION_AUTHORIZATION_TYPE || authorization.role !== role
      || authorization.capability !== DELEGATION_CAPABILITY
      || authorization.delegationId !== delegation.delegationId
      || authorization.delegationCoreHash !== coreHash
      || authorization.credentialId !== key.credentialId || authorization.principalId !== key.principalId
      || authorization.signatureAlgorithm !== "Ed25519"
      || !/^[A-Za-z0-9_-]{16,128}$/u.test(authorization.nonce || "")
      || issued === null || expires === null || keyFrom === null || keyUntil === null
      || issued < keyFrom || expires > keyUntil || expires <= issued
      || issued < start || expires > end || nowMs >= expires) {
      fail("ROLE_AUTHORIZATION_INVALID");
    }
    let verified = false;
    try {
      verified = crypto.verify(null, delegationSigningBytes(authorization),
        crypto.createPublicKey(key.publicKeyPem), Buffer.from(authorization.signatureBase64, "base64"));
    } catch { verified = false; }
    if (!verified) fail("ROLE_SIGNATURE_INVALID");
  }
  // Two credentials held by one principal is one person signing both halves, which is what the
  // rule exists to prevent; comparing only the credential let that through.
  //
  // Labels are not the control, though: two role keys carrying the IDENTICAL `publicKeyPem` under
  // two credentialIds and two principalIds is definitionally one key wearing two names, and it
  // validated while only the names were compared. The key material is compared too. Both
  // principals must also be well-formed identifiers, so a non-string principal cannot rely on
  // strict equality alone to tell two people apart.
  // `typeof` first: `ID.test(1)` coerces to "1" and passes, so the regex alone let a non-string
  // principal through to be separated by strict equality only.
  for (const role of [roles.reviewer, roles.judge]) {
    if (typeof role.principalId !== "string" || !ID.test(role.principalId)) fail("ROLE_KEYS_INVALID");
  }
  // Compared as KEY MATERIAL, not as PEM bytes. One Ed25519 public key re-encoded — a trailing
  // newline added or stripped, CRLF endings, different line wrapping — is four different strings
  // and one key, and each variant validated as a second, independent principal. Canonical SPKI DER
  // is the same bytes for all of them.
  if (roles.reviewer.credentialId === roles.judge.credentialId
    || roles.reviewer.principalId === roles.judge.principalId
    || sameKeyMaterial(roles.reviewer.publicKeyPem, roles.judge.publicKeyPem)) fail("ROLE_SEPARATION_REQUIRED");
  // `delegation` is already an owned, deeply frozen copy; only the new outer object needs it.
  const validated = Object.freeze({ ...delegation, coreHash });
  validatedDelegations.add(validated);
  return validated;
}

/**
 * The conditions under which a delegated signature is permitted, evaluated one binding at a time.
 *
 * Each entry names what a person originally decided and what would have to be re-decided if it
 * changed. The list is the contract; `requiresHumanJudgment` is what it produces.
 */
export const DELEGATED_APPROVAL_CONDITIONS = Object.freeze([
  Object.freeze({ id: "COHORT_MEMBERSHIP", human: "which records the pilot approves at all",
    automatic: "the record is one of the pinned cohort" }),
  Object.freeze({ id: "RECORD_IDENTITY", human: "what this record is",
    automatic: "recordValueHash and proofTargetHash equal the pinned baseline" }),
  Object.freeze({ id: "ADAPTER_CONTRACT", human: "how this record's fields are interpreted",
    automatic: "adapterId and adapterContractHash equal the pinned baseline" }),
  Object.freeze({ id: "SOURCE_IDENTITY", human: "which page is authoritative for this record",
    automatic: "sourceId and the requested URL equal the pinned baseline" }),
  Object.freeze({ id: "REDIRECT_HOSTS", human: "which hosts may answer for that page",
    automatic: "every host in the chain is already pinned" }),
  Object.freeze({ id: "EXTRACTION_CONTRACT", human: "how the proof is read out of the bytes",
    automatic: "extractionAlgorithm and extractionContractHash equal the pinned baseline" }),
  Object.freeze({ id: "OFFICIAL_HOST_APPROVAL", human: "that the host is officially the issuer's",
    automatic: "the approval hash is the one already pinned; a re-issued approval is not" }),
  Object.freeze({ id: "ASSERTION_SET", human: "which fields of this record are being asserted at all",
    automatic: "the binding asserts exactly the pinned field paths, no more and no fewer" }),
  Object.freeze({ id: "EVIDENCE_LIFETIME", human: "how long this observation may be believed",
    automatic: "expiresAt is after observedAt and no further out than the pinned maximum" }),
  Object.freeze({ id: "APP_SNAPSHOT", human: "which application snapshot the catalog serves",
    automatic: "the anchor's appSnapshotCommit equals the delegation's" }),
  Object.freeze({ id: "CAPTURE_PROVENANCE", human: "that the bytes came from a real, accounted fetch",
    automatic: "the binding's attempt is the metered anchor attempt for this civil day" }),
  Object.freeze({ id: "PROOF_RESOLUTION", human: "a proof that did not resolve cleanly",
    automatic: "the resolver returned no errors and no warnings" }),
  Object.freeze({ id: "INPUT_READABILITY", human: "evidence this module can read at all",
    automatic: "the request, its binding and the resolver's answer are plain, bounded data" }),
]);

/**
 * Decide whether one binding may be signed under the delegation.
 *
 * `signedToday` is how many anchors this delegation has already signed for `civilDate`;
 * `revoked` is the A6 floor's answer. Both are supplied by the caller because both are state
 * this module must not be the owner of.
 */
/**
 * Whether two PEMs carry the same public key, compared as canonical SPKI DER rather than as text.
 *
 * String equality is checked first, so two byte-identical PEMs match even if neither parses. Past
 * that, an unparseable key answers `false`: the signature check refuses it anyway, and claiming two
 * keys are "the same" on the strength of a failed parse would be the wrong direction to guess in.
 */
function sameKeyMaterial(left, right) {
  if (left === right) return true;
  try {
    const der = (pem) => crypto.createPublicKey(pem).export({ type: "spki", format: "der" });
    return der(left).equals(der(right));
  } catch { return false; }
}

/**
 * The boundary, not another instance of it.
 *
 * Four review rounds in a row found the same defect one input over: a value crossed in, something
 * threw, and the throw beat the push into `decisions` — so the operator got a bare cause with no
 * `surfaceId`, no `recordId`, no named condition and no audit row, exactly where a refusal
 * belonged. Fixing `resolution` alone left `binding` and the request doing it, and a truthy
 * non-array `redirectHosts` crashed a function whose whole contract is to RETURN a refusal.
 *
 * So the contract is enforced structurally here rather than restated at each input: this function
 * evaluates inside a `try`, and ANY throw becomes an `INPUT_READABILITY` refusal. A shape nobody
 * anticipated is refused and recorded rather than thrown, which is what the next input over would
 * otherwise have cost. The inner guards remain — catching a crash is not a licence to cause one.
 */
export function authorizeDelegatedRecordJudgeSigning(request) {
  // Own the whole request FIRST, before anything else reads it.
  //
  // Six rounds of review produced six escapes from this function, and five of the six were on this
  // direct export; the gated path has never lost an audit row. That is not a coincidence and it is
  // the actual boundary: `delegatedRecordJudgeSigner` adopts the envelope before it decides, so by
  // the time anything is inspected it is module-owned plain data with no getters left to lie. This
  // export took the caller's object raw and then tried to be careful about it — in the guards, then
  // in the catch, then in the catch's identity read — and each round found the next place that
  // still touched caller data. Patching the seventh such place would find an eighth.
  //
  // So this export now does what the gated path does. After the reads below there is no caller object
  // left to re-read: not in the authority checks, not in the evaluator, not in the catch.
  // Read each key once. These gets are the only contact with the caller's object.
  //
  // The two authority-relevant keys are read FIRST and on their own. Round 10 found that the
  // previous single read loop closed only one arm of round-8 F-5: a read failure on ANY request
  // key returned an evidence refusal from the loop's catch, which still ran BEFORE
  // `assertDecidableAuthority`. So a caller with no delegation at all, plus one throwing getter
  // anywhere on the request, got `INPUT_READABILITY` instead of `DELEGATION_NOT_VALIDATED` — the
  // masking the last commit asserted in two places was gone. A failure to read these two is not
  // an evidence problem: it means authority cannot be decided, so it fails as authority. Each key
  // is still read exactly once, and the values read here are the ones the loop below reuses.
  let delegation = null;
  let civilDate = null;
  try { delegation = request?.delegation; } catch { fail("DELEGATION_NOT_VALIDATED"); }
  try { civilDate = request?.civilDate; } catch { fail("CIVIL_DATE_REQUIRED"); }
  assertDecidableAuthority({ delegation, civilDate });
  let raw = null;
  try {
    raw = { delegation, civilDate };
    for (const key of REQUEST_KEYS) {
      if (key === "delegation" || key === "civilDate") continue;
      raw[key] = request?.[key];
    }
  } catch (error) {
    // Nothing from `request` is touched here — not even to name a record. A revoked Proxy throws
    // on the property access itself, which is how the previous version's `safeRecordIdentity(
    // request?.binding)` still escaped from inside the catch that was supposed to end this.
    return unreadableRefusal("the request", thrownCode(error), {});
  }
  // Authority was settled above, before any evidence was read or adopted. Two things follow.
  // Evidence cannot reach those checks, so it cannot spoof one — which is what the `moduleErrors`
  // tagging was standing in for, and provenance was never the right test: a genuine module error
  // obtained from an exported entry point and re-thrown by evidence carried the right provenance
  // and the wrong meaning. And evidence cannot MASK one either, on either arm now: neither an
  // unreadable binding nor a throwing getter on any other request key can pre-empt a real
  // `DELEGATION_NOT_VALIDATED`.
  let owned = null;
  try {
    owned = ownEvidence(raw);
  } catch (error) {
    return unreadableRefusal("the request", thrownCode(error), {});
  }
  try {
    return evaluateDelegatedRecordJudgeSigning(owned);
  } catch (error) {
    // Everything that throws from here is an evidence problem, because authority was settled above
    // and there is no caller object left in play. Nothing is re-thrown; the identity comes from the
    // owned binding, never from `request`.
    return unreadableRefusal("the evidence", thrownCode(error), safeRecordIdentity(owned.binding));
  }
}

/**
 * Take ownership of the whole request: one read per key, evidence adopted, nothing left by
 * reference that a getter could answer differently for on a later read.
 *
 * `delegation` is passed through rather than copied — it is the module's own frozen, WeakSet-branded
 * validated document, and copying it would strip the brand that is the only proof both role
 * signatures were checked. `resolution` is passed through deliberately: the evaluator has its own
 * refusal path for an unreadable one (`PROOF_RESOLUTION`), which is a more specific and more useful
 * answer than `INPUT_READABILITY`.
 */
const REQUEST_KEYS = ["delegation", "binding", "attemptId", "meteredAttemptId", "civilDate",
  "appSnapshotCommit", "resolution", "signedToday", "revoked", "stateRoot", "ownerEpoch",
  "ownerPrincipalId", "now"];
function ownEvidence(raw) {
  // A `Date` subclass with an overridden `getTime` is a two-answer clock. Read the instant once
  // and rebuild a plain Date from it, so every later read is of a number this module owns.
  const nowMs = raw.now === undefined ? Date.now() : (raw.now instanceof Date ? raw.now.getTime() : NaN);
  return Object.freeze({
    delegation: raw.delegation,
    resolution: raw.resolution,
    now: new Date(nowMs),
    binding: adoptUntrusted(raw.binding),
    attemptId: adoptUntrusted(raw.attemptId),
    meteredAttemptId: adoptUntrusted(raw.meteredAttemptId),
    civilDate: adoptUntrusted(raw.civilDate),
    appSnapshotCommit: adoptUntrusted(raw.appSnapshotCommit),
    signedToday: adoptUntrusted(raw.signedToday),
    revoked: adoptUntrusted(raw.revoked),
    stateRoot: adoptUntrusted(raw.stateRoot),
    ownerEpoch: adoptUntrusted(raw.ownerEpoch),
    ownerPrincipalId: adoptUntrusted(raw.ownerPrincipalId),
  });
}

/**
 * The three failures that say there is nothing to decide under. Run on owned data, so they cannot
 * be spoofed by evidence and cannot be pre-empted by it either.
 */
function assertDecidableAuthority({ delegation, civilDate }) {
  // A delegation that was never validated is not a delegation. Without this, a forged object with
  // no window and no authorizations disabled every bound by arithmetic alone: `Date.parse` of
  // `undefined` is NaN, and every NaN comparison is false, so "outside the window" was never true.
  // Membership of the module-private set is the only accepted evidence that both role signatures
  // were verified; a hash the caller could compute proves nothing about who authorised it.
  if (!isValidatedDelegation(delegation) || !Array.isArray(delegation.baseline)) {
    fail("DELEGATION_NOT_VALIDATED");
  }
  if (iso(delegation.windowStart) === null || iso(delegation.windowEnd) === null
    || !Number.isSafeInteger(delegation.maxAnchorsPerCivilDay) || delegation.maxAnchorsPerCivilDay < 1) {
    fail("DELEGATION_BOUNDS_UNREADABLE");
  }
  if (typeof civilDate !== "string" || !CIVIL.test(civilDate)) fail("CIVIL_DATE_REQUIRED");
}

/** Read a thrown value's `code` exactly once, tolerating a value that fights being read. */
function thrownCode(error) {
  try {
    const code = error?.code;
    // This string is concatenated into operator-facing output, and `error.code` is writable even
    // on an error this module created, so it is published only in the shape a code actually has.
    return typeof code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/u.test(code) ? code : null;
  } catch { return null; }
}

/**
 * The identity to print on a refusal row, read defensively and published only if it is a
 * well-formed identifier.
 *
 * Each property is read ONCE into a local and the local is type-checked — reading it twice let a
 * two-answer getter show one record to the guard and another to the row, so a refusal could name a
 * record that was never submitted, and a non-string could reach the row despite the guard. `ID` is
 * applied because this string reaches operator-facing output, and newline-bearing attacker text
 * was landing in it verbatim.
 */
/*
 * REACHABLE BY ORDINARY EVIDENCE — corrected. The previous revision of this comment claimed this
 * function "is not reachable by evidence today" and that the mutants covering it were therefore
 * untestable rather than untested. Round 10 falsified that: a binding whose assertions carry a
 * non-string capture-derived key makes `assertionSetHash` fail AFTER the cohort lookup, which
 * escapes the evaluator into the catch and arrives here with a branded binding and a real record
 * to name. Three of the six survivors the last commit called unreachable were reachable that way,
 * and they now have tests that fail when the defence is reverted.
 *
 * What is genuinely unreachable is narrower, and it is exactly two guards — stated with the reason
 * rather than asserted, because the last three commits each claimed a mutation-tested set that did
 * not survive a mutation run:
 *
 *   - the `adoptedObjects` brand, because only an adopted binding reaches the evaluator at all;
 *   - the `ID.test` bound inside `read`, because the only throw that reaches this catch is
 *     `assertionSetHash` at the assertion comparison, which runs AFTER the cohort lookup. A
 *     binding that got past that lookup matched a pinned baseline record by `surfaceId` and
 *     `recordId`, so both are pinned values and already well formed. A binding whose identity is
 *     attacker-chosen never matches, and returns through `refusal()` instead — which is where the
 *     bound that actually fires now lives (`identityOrNull`), and that one IS tested.
 *
 * Both are kept as the catch-all on a trust boundary; the cost of being wrong about "unreachable"
 * is the whole class this module has spent seven review rounds on. They are NOT counted as tested.
 * Everything else here now is: reverting the brand-only-null behaviour, the `__proto__` refusal,
 * the authority ordering and all six operator-output bounds are each killed by a test.
 */
function safeRecordIdentity(binding) {
  // The row names a record ONLY from data this module already owns.
  //
  // There is no trustworthy read of an object that lies. Adoption has already consumed at least
  // one read before throwing, so reading again returns whatever answer the getter has reached —
  // and a getter that flips once and then holds still defeats a stability check too. That is how
  // a refusal came to name a record that was never submitted.
  //
  // So the identity is published only for an object carrying this module's own adoption brand.
  // A caller-supplied frozen plain object does NOT carry it — `Object.freeze` keeps getters, and a
  // frozen plain binding put a different surface and record on the row than adoption had seen.
  if (!adoptedObjects.has(binding)) return { surfaceId: null, recordId: null };
  const read = (key) => {
    try {
      const value = binding[key];
      // Even then, published only if it is a well-formed identifier: this string reaches
      // operator-facing output and newline-bearing text was landing in it verbatim.
      return typeof value === "string" && ID.test(value) ? value : null;
    } catch { return null; }
  };
  return { surfaceId: read("surfaceId"), recordId: read("recordId") };
}

function unreadableRefusal(what, code, { surfaceId = null, recordId = null } = {}) {
  return Object.freeze({
    permitted: false, requiresHumanJudgment: true,
    changed: Object.freeze(["INPUT_READABILITY"]),
    reasons: Object.freeze(["INPUT_READABILITY: " + what + " could not be read as plain data ("
      + (code ?? "UNREADABLE_INPUT") + ")"]),
    surfaceId, recordId, binding: null,
  });
}

function evaluateDelegatedRecordJudgeSigning({
  delegation, binding: untrustedBinding, attemptId, meteredAttemptId, civilDate, appSnapshotCommit,
  resolution,
  signedToday = 0, revoked, stateRoot, ownerEpoch, ownerPrincipalId, now = new Date(),
}) {
  // Adopted once, here. Every comparison below, and the copy the signer is handed, read this one
  // object: a getter on a binding *field* previously returned the pinned value to the gate and
  // the attacker's to `sign()`, which the container-level fix did not reach.
  const binding = adoptUntrusted(untrustedBinding);
  const reasons = [];
  const changed = [];
  const note = (id, detail) => { changed.push(id); reasons.push(id + ": " + detail); };

  // Authority is already settled by `assertDecidableAuthority`, on owned data, before this
  // function is entered. These two are re-derived rather than re-checked.
  const windowStart = iso(delegation.windowStart);
  const windowEnd = iso(delegation.windowEnd);
  if (!plain(binding) || !Array.isArray(binding.sources) || binding.sources.length !== 1) {
    // A delegated approval covers one pinned source per record. More than one is a shape a
    // person approved differently, if at all.
    return refusal(["SOURCE_IDENTITY: the binding does not carry exactly one pinned source"], ["SOURCE_IDENTITY"]);
  }
  if (!exactKeys(binding, BINDING_KEYS)) {
    return refusal(["RECORD_IDENTITY: the binding's shape is not the pinned one"], ["RECORD_IDENTITY"]);
  }
  if (!plain(binding.sources[0])) {
    return refusal(["SOURCE_IDENTITY: the pinned source is not readable"], ["SOURCE_IDENTITY"]);
  }
  const strayKeys = Object.keys(binding.sources[0]).filter((key) => !SOURCE_KEYS.has(key));
  if (strayKeys.length > 0) {
    return refusal(["SOURCE_IDENTITY: the source carries unpinned field(s): " + strayKeys.sort().map(printable).join(", ")],
      ["SOURCE_IDENTITY"]);
  }
  // The source's four capture-derived fields float for the same reason the assertions' three do,
  // and were typed for neither. Allowlisted but unchecked, they accepted arbitrary structure
  // under a delegated signature. They float as strings, exactly as the assertion keys do.
  const untypedFloats = SOURCE_OBSERVATION_KEYS.filter((key) => {
    const value = binding.sources[0][key];
    if (value === undefined) return false;
    if (typeof value !== "string") return true;
    // `""` is a string, and it erases the receipt pointer exactly as `null` does. A hash must
    // look like one; `observedAt` must be an instant this module can actually place in time.
    const format = SOURCE_OBSERVATION_FORMATS[key];
    return format === null ? iso(value) === null : !format.test(value);
  });
  if (untypedFloats.length > 0) {
    return refusal(["SOURCE_IDENTITY: capture-derived field(s) are not observations: " + untypedFloats.join(", ")],
      ["SOURCE_IDENTITY"]);
  }

  // Bounds that are not about the evidence at all, checked before it.
  // `revoked` must be an explicit `false`. Read as a plain truthiness test, an absent or
  // undefined answer — which is what an unreachable revocation source produces — counted as
  // "not revoked", so the floor failed open exactly when it could not be consulted.
  if (revoked !== false) {
    reasons.push(revoked === true
      ? "REVOKED: the A6 revocation floor has closed this delegation"
      : "REVOKED: the revocation floor's answer is unknown, which is not permission");
  }
  const nowMs = now instanceof Date ? now.getTime() : NaN;
  if (!Number.isFinite(nowMs) || nowMs < windowStart || nowMs >= windowEnd) {
    reasons.push("WINDOW: outside the delegation's civil window");
  }
  // The two role authorizations expire on their OWN clocks, inside the delegation's window and
  // usually well before it. `validateRecordJudgeDelegation` checked them once; a gate built while
  // they were live then went on signing indefinitely, because only the outer window was re-read
  // per call. Checked here so it holds for the gated path and the direct one alike, and read off
  // the validated, frozen document rather than anything a caller supplies.
  //
  // `expires === null` is kept deliberately and is NOT dead weight of the kind this module removed
  // from `releaseClass`/`timezone`: those were unreachable checks on values the caller supplies,
  // whereas this one reads the validated document and is the fail-closed arm if a future change
  // ever lets an unparseable `expiresAt` reach here. Today `validateRecordJudgeDelegation` has
  // already rejected that, so no test can distinguish it — which is why it is named here rather
  // than presented as a condition that can fire.
  for (const [name, label] of [["reviewerAuthorization", "reviewer"], ["judgeAuthorization", "judge"]]) {
    const expires = iso(delegation[name]?.expiresAt);
    if (expires === null || nowMs >= expires) {
      reasons.push(`ROLE_AUTHORIZATION_EXPIRED: the ${label}'s authorization is no longer in force`);
    }
  }
  if (!Number.isSafeInteger(signedToday) || signedToday >= delegation.maxAnchorsPerCivilDay) {
    reasons.push(`DAILY_LIMIT: ${printable(signedToday)} anchor(s) already signed for ${printable(civilDate)}`);
  }
  // Required, not optional. Guarded on `typeof stateRoot === "string"`, omitting it — or a
  // lookup that failed and returned null — skipped the only check that keeps a delegation inside
  // the root it was scoped to.
  if (typeof stateRoot !== "string" || !stateRoot) {
    reasons.push("SCOPE: no state root was supplied, so scope could not be established");
  } else if (stateRoot !== delegation.stateRoot) {
    reasons.push("SCOPE: a state root outside the delegation");
  }
  // Pinned in the document and signed by both roles, but never consulted at decision time, so an
  // owner-epoch rotation did not invalidate a delegation already validated in this process and
  // the civil day the daily limit counts was whatever string the caller passed.
  // `releaseClass` and `timezone` are NOT re-checked here. Both are enforced in
  // `validateRecordJudgeDelegation` against a document that is deeply frozen before it is
  // branded, so a re-check on this path can never fail — and a check that cannot fail, published
  // as though it could, is the same defect as a condition with no implementation.
  if (ownerEpoch !== delegation.ownerEpoch) {
    reasons.push(`SCOPE: owner epoch ${printable(ownerEpoch)} is not the delegated epoch ${delegation.ownerEpoch}`);
  }
  if (ownerPrincipalId !== delegation.ownerPrincipalId) {
    reasons.push("SCOPE: a different owner principal than the delegated one");
  }
  if (civilDate !== civilDateIn(delegation.timezone, now)) {
    // The civil day is derived from the delegation's own pinned zone rather than believed, so
    // `maxAnchorsPerCivilDay: 1` counts real days instead of distinct caller-chosen strings.
    reasons.push(`DAILY_LIMIT: ${civilDate} is not the civil day of ${delegation.timezone}`);
  }

  const pinned = delegation.baseline.find((record) =>
    record.surfaceId === binding.surfaceId && record.recordId === binding.recordId);
  if (!pinned) {
    note("COHORT_MEMBERSHIP", `${printable(binding.surfaceId)}/${printable(binding.recordId)} is not in the pinned cohort`);
    return refusal(reasons, changed);
  }
  const source = binding.sources[0];
  if (binding.recordValueHash !== pinned.recordValueHash) note("RECORD_IDENTITY", "recordValueHash moved");
  if (binding.proofTargetHash !== pinned.proofTargetHash) note("RECORD_IDENTITY", "proofTargetHash moved");
  if (binding.adapterId !== pinned.adapterId) note("ADAPTER_CONTRACT", "adapterId changed");
  if (binding.adapterContractHash !== pinned.adapterContractHash) note("ADAPTER_CONTRACT", "adapterContractHash changed");
  if (source.sourceId !== pinned.sourceId) note("SOURCE_IDENTITY", "sourceId changed");
  if (source.url !== pinned.sourceUrl) note("SOURCE_IDENTITY", "the requested URL changed");
  // Guarded BEFORE it is used. `|| []` rescues only the falsy shapes; a truthy non-array — a bare
  // host string instead of a one-element array is the ordinary producer slip — reached `.filter`
  // and threw a bare `TypeError` with no code out of a function that is supposed to return a
  // refusal. `redirectHosts` was the one allowlisted source key neither typed nor safely compared.
  const redirectHosts = Array.isArray(source.redirectHosts) ? source.redirectHosts : [];
  const unpinnedHosts = redirectHosts.filter((host) => !pinned.redirectHosts.includes(host));
  if (redirectHosts.length === 0) {
    note("REDIRECT_HOSTS", "no redirect chain recorded");
  } else if (unpinnedHosts.length > 0) {
    note("REDIRECT_HOSTS", "unpinned host(s): " + unpinnedHosts.map(printable).join(", "));
  }
  if (source.sourceRole !== pinned.sourceRole) note("SOURCE_IDENTITY", "sourceRole changed");
  if (source.registryEntryHash !== pinned.registryEntryHash) note("SOURCE_IDENTITY", "the registry entry changed");
  // The whole final URL, not just its host: a scheme downgrade or a different path on the same
  // host is a different page, and was permitted while only the hostname was compared.
  if (source.finalUrl !== pinned.finalUrl) note("REDIRECT_HOSTS", "the request landed on " + printable(source.finalUrl));
  if (binding.sourceAuthority !== pinned.sourceAuthority) note("RECORD_IDENTITY", "the source authority changed");
  if (binding.schemaVersion !== pinned.bindingSchemaVersion) note("RECORD_IDENTITY", "the binding schema changed");
  if (source.captureKind !== pinned.captureKind) note("EXTRACTION_CONTRACT", "the capture kind changed");
  if (source.captureMediaType !== pinned.captureMediaType) note("EXTRACTION_CONTRACT", "the capture media type changed");
  if (source.extractionAlgorithm !== pinned.extractionAlgorithm) note("EXTRACTION_CONTRACT", "extraction algorithm changed");
  if (source.extractionContractHash !== pinned.extractionContractHash) note("EXTRACTION_CONTRACT", "extraction contract changed");
  if (source.officialHostApprovalHash !== pinned.officialHostApprovalHash) {
    note("OFFICIAL_HOST_APPROVAL", "the official-host approval is new or re-issued");
  }
  if (typeof appSnapshotCommit !== "string" || appSnapshotCommit !== delegation.appSnapshotCommit) {
    note("APP_SNAPSHOT", "the anchor's snapshot is not the one this delegation covers");
  }
  if (typeof attemptId !== "string" || !attemptId || attemptId !== meteredAttemptId) {
    note("CAPTURE_PROVENANCE", "the binding's attempt is not this day's metered anchor attempt");
  }
  if (!Array.isArray(binding.assertions) || assertionSetHash(binding.assertions) !== pinned.assertionSetHash) {
    // Values, not just field paths. Comparing paths alone left every asserted *value* free to
    // change under a delegated signature, which is the catalog's whole content.
    note("ASSERTION_SET", "the asserted fields or their values are not the pinned ones");
  }
  const observedAt = iso(binding.observedAt);
  const expiresAt = iso(binding.expiresAt);
  if (observedAt === null || expiresAt === null || expiresAt <= observedAt) {
    note("EVIDENCE_LIFETIME", "the evidence window is missing or inverted");
  } else if (expiresAt - observedAt > pinned.maxEvidenceLifetimeMs) {
    note("EVIDENCE_LIFETIME", "the evidence claims a longer life than the pinned maximum");
  } else if (!Number.isFinite(nowMs) || observedAt > nowMs
    || nowMs - observedAt > pinned.maxEvidenceLifetimeMs) {
    // An unanchored `observedAt` slides the whole lifetime bound: dated in the future, evidence
    // could be believed for as long as its author liked.
    note("EVIDENCE_LIFETIME", "the observation instant is in the future or already beyond its life");
  }
  // `resolution` had exactly the shape `revoked` was just fixed for: `?.length ?? 0` read an
  // absent, null, numeric or string resolution as a clean proof. A resolver that did not run, or
  // whose result never arrived, is not evidence that the proof resolved cleanly.
  // Adopting it must not THROW: a resolver result carrying a Date or a class instance is a
  // refusable observation, not a programming error, and a throw here would beat the push into
  // `decisions` and leave the audit trail with a silent gap where a refusal belongs.
  let resolved = null;
  try { resolved = adoptUntrusted(resolution); } catch { resolved = null; }
  if (!plain(resolved) || !Array.isArray(resolved.errors) || !Array.isArray(resolved.warnings)) {
    note("PROOF_RESOLUTION", "no readable proof resolution was supplied");
  } else {
    if (resolved.errors.length > 0) note("PROOF_RESOLUTION", "the proof resolved with errors");
    if (resolved.warnings.length > 0) note("PROOF_RESOLUTION", "the proof resolved with warnings");
  }

  return reasons.length === 0
    ? Object.freeze({ permitted: true, requiresHumanJudgment: false, changed: Object.freeze([]),
      reasons: Object.freeze([]), surfaceId: binding.surfaceId, recordId: binding.recordId,
      // The exact bytes this decision is about. The signer signs these, never the caller's object.
      binding })
    : refusal(reasons, changed);

  function refusal(why, what) {
    return Object.freeze({
      permitted: false,
      // A configuration change is a decision someone made once and must make again; a bound
      // breach is not a judgement call at all.
      requiresHumanJudgment: what.length > 0,
      changed: Object.freeze([...new Set(what)].sort()),
      reasons: Object.freeze([...why]),
      // Bounded here, on the path every ordinary refusal takes — not only in `safeRecordIdentity`,
      // which only the evaluator-threw path reaches.
      surfaceId: identityOrNull(binding?.surfaceId), recordId: identityOrNull(binding?.recordId),
      binding: binding ?? null,
    });
  }
}

/**
 * Gate a real signer with the delegation. The signer is never called for a binding the
 * delegation does not permit, so an unpermitted approval cannot exist as a signature.
 */
export function delegatedRecordJudgeSigner({ delegation, roleKeys, sign, context, now = new Date(),
  nowProvider = () => new Date() }) {
  if (typeof sign !== "function") fail("SIGNER_REQUIRED");
  if (typeof nowProvider !== "function") fail("SIGNER_CLOCK_REQUIRED");
  // The gate validates once, here, rather than trusting whatever object it was handed. Verifying
  // both role signatures per binding would be wasteful; verifying them never was the defect.
  const validated = validateRecordJudgeDelegation(delegation, { roleKeys, now });
  const decisions = [];
  // `context.now`, if a caller supplies one, is overridden per call below. It is still honoured
  // by `authorizeDelegatedRecordJudgeSigning` when that is called directly, which is the path the
  // tests use to pin a clock deliberately.
  return {
    // A frozen snapshot per read. Handing out the live array let a caller rewrite the audit
    // trail of what this gate decided.
    get decisions() { return Object.freeze([...decisions]); },
    async signRecordJudge(request) {
      // The context is spread FIRST. Spread last, a caller-supplied `context.delegation` or
      // `context.binding` replaced the ones the gate had validated — the signer then approved a
      // record outside the cohort with a clean audit trail.
      //
      // `now` is set after the spread as well. A `context.now` pinned once — which both of this
      // module's own tests did, and a production caller copying their shape would inherit —
      // froze the window and expiry bounds at that instant for the life of the gate.
      // The WHOLE request is adopted, not just its binding. `{ ...request }` passed every other
      // key of the envelope through by reference, unadopted and still mutable after the decision.
      // Adopting the ENVELOPE must not throw past the push either — the same audit gap the
      // decision function now closes structurally. A request that is a Date, a class instance,
      // forty levels deep or carrying a Map is an unreadable submission, not a programming
      // error, and it earns a recorded refusal like every other one.
      let adoptedRequest = null, adopted = false;
      let adoptionCode = null;
      // `thrownCode` rather than `error?.code`: the thrown value is attacker-chosen here too, and
      // a `code` getter that throws escaped this catch with no row at all.
      try { adoptedRequest = adoptUntrusted(request); adopted = true; }
      catch (error) { adoptionCode = thrownCode(error); }
      const decision = adopted
        ? authorizeDelegatedRecordJudgeSigning({
          ...context, delegation: validated, binding: adoptedRequest?.binding, now: nowProvider(),
        })
        // The envelope never became readable, so there is no adopted binding to name a record
        // from, and the raw one must not be re-read to invent one.
        : unreadableRefusal("the request", adoptionCode, {});
      decisions.push(decision);
      if (!decision.permitted) {
        throw Object.assign(new TypeError("record judge delegation: DELEGATED_APPROVAL_REFUSED: "
          + decision.reasons.join("; ")), { code: "DELEGATED_APPROVAL_REFUSED", decision });
      }
      // The signer receives the adopted copy the decision was made about — not the request's
      // object, whose fields can answer differently on a second read.
      return sign(Object.freeze({ ...adoptedRequest, binding: decision.binding }));
    },
  };
}
