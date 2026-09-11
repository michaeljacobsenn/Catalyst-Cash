import crypto from "node:crypto";
import { classifyHttpStatus, groupCancellationLinks, validateObservationArtifact } from "./catalog-cancellation-link-audit.mjs";
import { extractVisibleEvidenceText } from "./catalog-rewards-evidence-audit.mjs";
import { decodeEvidenceBody } from "./catalog-rewards-evidence-security.mjs";

const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

// This is an offline content check, not DNS validation or authenticated flow proof.
export function retainedResponseBytes(capture) {
  if (!capture || capture.complete !== true || typeof capture.bodyBase64 !== "string") throw new Error("incomplete retained response");
  const bytes = Buffer.from(capture.bodyBase64, "base64");
  if (bytes.toString("base64") !== capture.bodyBase64 || bytes.length !== capture.retainedBytes || bytes.length !== capture.receivedBytes || hash(bytes) !== capture.sha256) throw new Error("retained response integrity mismatch");
  return bytes;
}

function inspectRetainedCancellation({ http, destination, group }) {
  if (http?.url !== group.url || http?.result?.url !== group.url || destination?.sourceUrl !== group.url) throw new Error("retained URL binding mismatch");
  const observation = http.result;
  if (!Number.isFinite(Date.parse(observation.observedAt)) || observation.cancellationFlowProof !== "NOT_REVIEWED") throw new Error("invalid retained observation");
  if (JSON.stringify(observation.aliases) !== JSON.stringify(group.aliases)) throw new Error("retained alias mismatch");
  const terminal = http.captures?.at(-1);
  if (!terminal || terminal.sourceUrl !== observation.finalUrl || terminal.status !== observation.httpStatus || terminal.method !== observation.method) throw new Error("HTTP terminal binding mismatch");
  retainedResponseBytes(terminal);
  if (classifyHttpStatus(terminal.status) !== observation.reachability) throw new Error("HTTP classification mismatch");
  const body = destination.captures?.at(-1);
  const rawBytes = retainedResponseBytes(body);
  const bytes = decodeEvidenceBody(rawBytes, body.headers?.["content-encoding"], 8 * 1024 * 1024);
  const extracted = extractVisibleEvidenceText(bytes, body.headers?.["content-type"] || "text/html");
  const text = extracted.text || "";
  return { observation, body, rawBytes, extracted, text };
}

export function classifyRetainedCancellation({ http, destination, group, brandPhrase, actionPhrase }) {
  const { observation, body, rawBytes, extracted, text } = inspectRetainedCancellation({ http, destination, group });
  const hasBrand = typeof brandPhrase === "string" && brandPhrase.length > 2 && text.includes(brandPhrase);
  const hasAction = typeof actionPhrase === "string" && actionPhrase.length > 15 && text.includes(actionPhrase);
  const sameDestination = body.sourceUrl === observation.finalUrl;
  const supported = body.status === 200 && extracted.status === "OK" && sameDestination && hasBrand && hasAction;
  return {
    url: group.url, aliases: group.aliases, observedAt: observation.observedAt,
    supported, reason: supported ? "PUBLIC_BRAND_AND_CANCELLATION_INSTRUCTIONS" : !sameDestination ? "DESTINATION_DIFFERS_FROM_HTTP_OBSERVATION" : body.status !== 200 ? "DESTINATION_ACCESS_OR_REDIRECT_DEBT" : extracted.status !== "OK" ? extracted.status : !hasBrand ? "BRAND_NOT_ESTABLISHED_IN_VISIBLE_CONTENT" : "CANCELLATION_ACTION_NOT_ESTABLISHED_IN_VISIBLE_CONTENT",
    destinationObservedAt: body.observedAt, rawBodyHash: hash(rawBytes),
    brandExcerpt: hasBrand ? brandPhrase : null, actionExcerpt: hasAction ? actionPhrase : null,
    cancellationFlowProof: "NOT_REVIEWED",
  };
}

export function classifyRetainedCancellationDebt({
  http,
  destination,
  group,
  reason,
  expectedStatus,
  expectedExtractStatus,
  destinationBinding,
  expectedHttpReachability,
  expectedHttpFinalUrl,
  requiredPhrases = [],
  forbiddenPhrases = [],
}) {
  if (typeof reason !== "string" || !reason || !Number.isInteger(expectedStatus) || typeof expectedExtractStatus !== "string" || !["GROUP_URL", "HTTP_FINAL"].includes(destinationBinding) || typeof expectedHttpReachability !== "string" || typeof expectedHttpFinalUrl !== "string") throw new Error("invalid cancellation debt profile");
  const { observation, body, rawBytes, extracted, text } = inspectRetainedCancellation({ http, destination, group });
  const normalizedRequired = requiredPhrases.map((phrase) => String(phrase).toLowerCase());
  const normalizedForbidden = forbiddenPhrases.map((phrase) => String(phrase).toLowerCase());
  const expectedBodySource = destinationBinding === "GROUP_URL" ? group.url : observation.finalUrl;
  if (observation.reachability !== expectedHttpReachability || observation.finalUrl !== expectedHttpFinalUrl) throw new Error(`retained cancellation HTTP debt binding changed for ${group.url}`);
  if (body.sourceUrl !== expectedBodySource) throw new Error(`retained cancellation destination debt binding changed for ${group.url}`);
  if (body.status !== expectedStatus || extracted.status !== expectedExtractStatus) throw new Error(`retained cancellation debt condition changed for ${group.url}`);
  if (normalizedRequired.some((phrase) => phrase.length < 3 || !text.includes(phrase))) throw new Error(`retained cancellation debt marker missing for ${group.url}`);
  if (normalizedForbidden.some((phrase) => phrase.length < 3 || text.includes(phrase))) throw new Error(`retained cancellation debt refusal contradicted for ${group.url}`);
  return {
    url: group.url,
    aliases: group.aliases,
    observedAt: observation.observedAt,
    supported: false,
    reason,
    destinationObservedAt: body.observedAt,
    rawBodyHash: hash(rawBytes),
    extractedTextHash: hash(text),
    decisiveEvidence: {
      status: body.status,
      extractStatus: extracted.status,
      destinationBinding,
      bodySourceUrl: body.sourceUrl,
      httpReachability: observation.reachability,
      httpFinalUrl: observation.finalUrl,
      requiredPhrases: normalizedRequired,
      forbiddenPhrases: normalizedForbidden,
    },
    cancellationFlowProof: "NOT_REVIEWED",
  };
}

export function buildRetainedCancellationArtifact({ artifact, links, entries, now }) {
  const groups = groupCancellationLinks(links);
  const byUrl = new Map(artifact.observations.map(row => [row.url, row]));
  const reports = [];
  const seen = new Set();
  for (const entry of entries) {
    const group = groups.find(row => row.url === entry.http?.url);
    if (!group || seen.has(group.url)) throw new Error("unknown or duplicate retained URL");
    seen.add(group.url);
    const report = entry.debtProfile
      ? classifyRetainedCancellationDebt({ http: entry.http, destination: entry.destination, group, ...entry.debtProfile })
      : classifyRetainedCancellation({ ...entry, group });
    reports.push(report);
    if (!report.supported) continue;
    const prior = byUrl.get(group.url);
    if (!prior || Date.parse(prior.observedAt) > Date.parse(entry.http.result.observedAt)) throw new Error("retained result would replace newer observation");
    byUrl.set(group.url, structuredClone(entry.http.result));
  }
  const observations = groups.map(group => byUrl.get(group.url)).filter(Boolean);
  const output = { ...artifact, generatedAt: now.toISOString(), observations,
    summary: { reachability: Object.fromEntries([...new Set(observations.map(row => row.reachability))].sort().map(status => [status, observations.filter(row => row.reachability === status).length])), cancellationFlowProof: { NOT_REVIEWED: observations.length } } };
  const validation = validateObservationArtifact(output, links, groups, { requireComplete: true });
  if (validation.errors.length) throw new Error(validation.errors.join("; "));
  return { artifact: output, reports };
}
