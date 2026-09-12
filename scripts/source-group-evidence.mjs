// Source-group acquisition composes the existing admitted transport and semantic
// validator. A response tap observes exact bytes; it never dispatches a request.
import crypto from "node:crypto";
import https from "node:https";
import { fetchRewardsEvidenceObservation, evaluateNormalizedRewardsCapture, redactRewardsObservationUrl } from "./catalog-rewards-evidence-audit.mjs";
import { decodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";

let active = false;
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const CONTENT_HEADERS = new Set(["content-type", "content-encoding", "content-length", "etag", "last-modified"]);

export async function captureExistingHttpsOperation(operation, { maximumRequests = Number.POSITIVE_INFINITY } = {}) {
  if (!(maximumRequests === Number.POSITIVE_INFINITY
    || Number.isSafeInteger(maximumRequests) && maximumRequests > 0)) {
    throw new Error("capture maximumRequests must be a positive integer");
  }
  if (active) throw new Error("source capture already active; operations must be serial");
  active = true;
  const previous = https.request;
  const captures = [];
  https.request = function tappedRequest(input, options, callback) {
    if (captures.length >= maximumRequests) {
      throw new Error("source capture local request allowance exhausted");
    }
    const sourceUrl = redactRewardsObservationUrl(String(input));
    const observedAt = new Date().toISOString();
    return previous.call(https, input, options, (response) => {
      const chunks = [];
      let length = 0;
      let complete = false;
      const capture = { sourceUrl, observedAt, method: options?.method || "GET", status: response.statusCode, headers: Object.fromEntries(Object.entries(response.headers).filter(([key]) => CONTENT_HEADERS.has(key.toLowerCase()))), metadataRedaction: "URL query/fragment and non-content headers omitted; body bytes unchanged" };
      captures.push(capture);
      response.on("data", (chunk) => {
        length += chunk.length;
        if (length <= 8 * 1024 * 1024) chunks.push(Buffer.from(chunk));
      });
      const finish = () => {
        if (capture.bodyBase64 !== undefined) return;
        const bytes = Buffer.concat(chunks);
        Object.assign(capture, { complete: complete && length <= 8 * 1024 * 1024, receivedBytes: length, retainedBytes: bytes.length, sha256: sha256(bytes), bodyBase64: bytes.toString("base64") });
      };
      response.once("end", () => { complete = true; finish(); });
      response.once("close", finish);
      response.once("error", finish);
      callback(response);
    });
  };
  try {
    const result = await operation();
    // Response destruction can finish on the next turn (HEAD cancellation audit).
    await new Promise((resolve) => setImmediate(resolve));
    return { result, captures };
  } finally {
    https.request = previous;
    active = false;
  }
}

export async function acquireRewardsSourceGroup(targets, {
  accounting, timeoutMs = 8000, maximumStarts = 5,
} = {}) {
  if (!Array.isArray(targets) || targets.length === 0) throw new Error("source group requires targets");
  const first = targets[0];
  const hosts = JSON.stringify([...first.allowedHosts].sort());
  if (targets.some((t) => t.sourceUrl !== first.sourceUrl || JSON.stringify([...t.allowedHosts].sort()) !== hosts || t.urlPolicyStatus !== "ALLOWED")) {
    throw new Error("source group must share exact source URL and reviewed host policy");
  }
  if (new Set(targets.map((t) => t.cardName)).size !== targets.length) throw new Error("duplicate source-group target");
  if (!accounting?.planLocalAllowance) throw new Error("admitted cumulative accounting required");
  if (!Number.isSafeInteger(maximumStarts) || maximumStarts < 1 || maximumStarts > 5) {
    throw new Error("source group maximumStarts must be an integer from 1 through 5");
  }
  const plan = accounting.planLocalAllowance(maximumStarts, first.sourceUrl);
  try {
    const { result: observation, captures } = await captureExistingHttpsOperation(
      () => fetchRewardsEvidenceObservation(first, timeoutMs),
      { maximumRequests: maximumStarts },
    );
    const final = captures.at(-1);
    if (observation.fetchStatus === "OK" && (!final?.complete || redactRewardsObservationUrl(final.sourceUrl) !== observation.finalUrl || final.status !== observation.httpStatus)) {
      return { sourceUrl: first.sourceUrl, captures, observations: [], bindingFailure: "successful observation lacks complete bound response bytes" };
    }
    const capture = observation.evidenceCapture ? decodeNormalizedEvidenceCapture(observation.evidenceCapture) : null;
    const observations = targets.map((target) => {
      if (target === first) return observation;
      const base = { ...observation, cardName: target.cardName, cohort: target.cohort, sourceOrigin: target.sourceOrigin, claimSetHash: target.claimSetHash, rowFactHash: target.rowFactHash, sourcePolicyHash: target.sourcePolicyHash };
      if (capture) return { ...base, ...evaluateNormalizedRewardsCapture(target.cardName, target.claims, capture) };
      return { ...base, semanticStatus: "EVIDENCE_DEBT", identityProof: { status: "MISSING" }, claimResults: target.claims.map((claim) => ({ claimId: claim.id, status: "MISSING", reason: observation.semanticReason || observation.fetchStatus })) };
    });
    return { sourceUrl: first.sourceUrl, captures, observations };
  } finally {
    plan.release();
  }
}
