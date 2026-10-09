// The production source a pilot record registers under, derived — never hand-authored.
//
// The reviewed schema-2 registration route accepts exactly one source shape per record: the fact
// is the pinned policy's `sourceFact` (deep-equal), the one URL is the policy's `sourceUrl` with
// its host, and the recipe carries no selectors or drop patterns (`pilot-real-page-registration.mjs`
// `assertReviewedRawCaptureRequest` / `verifyReviewedRealPageFinding`). So the source is derived from
// the pinned policy and the cohort manifest, and only the constants below are chosen here.
//
// The official-host attestation intent is part of the source (the runtime turns it into the
// OFFICIAL_HOST_ATTESTATION event on apply). Its `evidenceHash` is left null in the template the
// capture takes; the capture completes it with the bytes it actually captured (G1-R R0), and the
// completed source is the one registered.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PILOT_REGISTRATION_POLICY_FILE = path.join(ROOT, "catalog/pilot-real-page-registration.json");
export const PILOT_REGISTRATION_POLICY_SHA256 = "6b3d95ce0986bf74ccaf742a8d2518de43ecfa0342b77faabd40d2ce02c22ebf";
/** The configured official-host roles (the runtime's `roles.mjs`), never the proposal's actor. */
export const OFFICIAL_HOST_REVIEWER = "catalog-independent-safety-net";
export const OFFICIAL_HOST_APPROVER = "catalog-maintenance-judge";
export const PILOT_REGISTRATION_RECIPE = Object.freeze({ version: "pilot-real-page-registration-v1", minChars: 1,
  selectors: [], dropPatterns: [], attributeAllowlist: [], expectedContentType: "HTML" });
/** How long a host attestation stays current; the runtime caps it at 366 days. */
export const PILOT_ATTESTATION_LIFETIME_DAYS = 180;
const SOURCE_ID_PREFIX = "pilot-registration:";
const HASH = /^[a-f0-9]{64}$/u;

const fail = (code, detail) => {
  throw Object.assign(new TypeError("pilot registration source: " + code + (detail ? ": " + detail : "")), { code });
};
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = (value) => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value && typeof value === "object"
    ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}"
    : JSON.stringify(value);

/** The pinned policy, read once and held to its hash. */
export function readPilotRegistrationPolicy(file = PILOT_REGISTRATION_POLICY_FILE) {
  const bytes = fs.readFileSync(file);
  if (sha256(bytes) !== PILOT_REGISTRATION_POLICY_SHA256) fail("REGISTRATION_POLICY_PIN_MISMATCH", file);
  return JSON.parse(bytes.toString("utf8"));
}

/** A deterministic id: the P3b journal key includes it, so a rerun reaches the same attempt. */
export function pilotRegistrationSourceId({ recordId, sourceUrl }) {
  // The record and URL only, matching the runtime's reviewed-page module (the policy version is
  // bound separately by the packet's registrationPolicyHash).
  return SOURCE_ID_PREFIX + sha256(canonical({ recordId, sourceUrl })).slice(0, 48);
}

/**
 * The capture template for one cohort record. `cohortRecord` is the stage manifest's selected
 * record; it must name exactly the policy's record and URL. `verifiedAt` fixes the attestation
 * window before the capture, because it is part of the source the capture binds.
 */
export function derivePilotRegistrationTemplate({ policy, cohortRecord, verifiedAt }) {
  if (!policy || !Array.isArray(policy.records)) fail("REGISTRATION_POLICY_INVALID");
  const matches = policy.records.filter((record) => record.recordId === cohortRecord?.recordId);
  if (matches.length !== 1) fail("REGISTRATION_RECORD_OUTSIDE_POLICY", String(cohortRecord?.recordId));
  const [reviewed] = matches;
  if (cohortRecord.surfaceId !== reviewed.surfaceId || cohortRecord.sourceUrl !== reviewed.sourceUrl) {
    fail("REGISTRATION_URL_OUTSIDE_POLICY", `${cohortRecord.recordId} names ${cohortRecord.sourceUrl}`);
  }
  const verifiedAtMs = Date.parse(verifiedAt);
  if (!Number.isFinite(verifiedAtMs) || new Date(verifiedAtMs).toISOString() !== verifiedAt) fail("REGISTRATION_TIME_INVALID");
  const url = new URL(reviewed.sourceUrl);
  const transportHost = url.hostname;
  const authorityHost = transportHost.replace(/^www\./u, "");
  if (JSON.stringify([authorityHost]) !== JSON.stringify(reviewed.allowedHosts)) fail("REGISTRATION_URL_OUTSIDE_POLICY", "host");
  return {
    sourceId: pilotRegistrationSourceId({ recordId: reviewed.recordId, sourceUrl: reviewed.sourceUrl }),
    fetchMode: "HTTP",
    recipe: { ...PILOT_REGISTRATION_RECIPE },
    urls: [{ url: reviewed.sourceUrl, role: "PRIMARY", allowedHosts: [transportHost], selector: null, contentType: "HTML" }],
    facts: [structuredClone(reviewed.sourceFact)],
    probation: { requiredSuccesses: 1, successfulNights: 0 },
    singleSourceException: null,
    metadata: { officialHostAttestations: [{ hostname: authorityHost, reviewedBy: OFFICIAL_HOST_REVIEWER,
      approvedBy: OFFICIAL_HOST_APPROVER, verifiedAt,
      expiresAt: new Date(verifiedAtMs + PILOT_ATTESTATION_LIFETIME_DAYS * 86_400_000).toISOString(), evidenceHash: null }] },
    active: true,
  };
}

/** The source the capture bound its receipt to: the template completed with the captured bytes' hash. */
export function completePilotRegistrationSource(template, objectHash) {
  if (!HASH.test(objectHash || "")) fail("REGISTRATION_EVIDENCE_HASH_INVALID");
  const intents = template?.metadata?.officialHostAttestations;
  if (!Array.isArray(intents) || intents.length < 1 || intents.some((intent) => intent?.evidenceHash !== null)) {
    fail("REGISTRATION_TEMPLATE_INVALID", "the template's attestation intent must leave evidenceHash null");
  }
  return { ...template, metadata: { ...template.metadata,
    officialHostAttestations: intents.map((intent) => ({ ...intent, evidenceHash: objectHash })) } };
}
