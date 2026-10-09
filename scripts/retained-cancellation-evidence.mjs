import crypto from "node:crypto";
import { cancellationLinksHash, classifyHttpStatus, groupCancellationLinks, validateObservationArtifact } from "./catalog-cancellation-link-audit.mjs";
import { extractVisibleEvidenceText, normalizeEvidenceText } from "./catalog-rewards-evidence-audit.mjs";
import { decodeEvidenceBody } from "./catalog-rewards-evidence-security.mjs";

const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

// This is an offline content check, not DNS validation or authenticated flow proof.
export function retainedResponseBytes(capture) {
  if (!capture || capture.complete !== true || typeof capture.bodyBase64 !== "string") throw new Error("incomplete retained response");
  const bytes = Buffer.from(capture.bodyBase64, "base64");
  if (bytes.toString("base64") !== capture.bodyBase64 || bytes.length !== capture.retainedBytes || bytes.length !== capture.receivedBytes || hash(bytes) !== capture.sha256) throw new Error("retained response integrity mismatch");
  return bytes;
}

function retainedResponsePrefix(capture) {
  if (!capture || capture.complete !== false || typeof capture.bodyBase64 !== "string" || !Number.isInteger(capture.receivedBytes) || !Number.isInteger(capture.retainedBytes) || capture.receivedBytes < capture.retainedBytes) throw new Error("incomplete retained response");
  const bytes = Buffer.from(capture.bodyBase64, "base64");
  if (bytes.toString("base64") !== capture.bodyBase64 || bytes.length !== capture.retainedBytes || hash(bytes) !== capture.sha256) throw new Error("retained response integrity mismatch");
  return bytes;
}

function inspectRetainedCancellation({ http, destination, group }) {
  if (http?.url !== group.url || http?.result?.url !== group.url || destination?.sourceUrl !== group.url) throw new Error("retained URL binding mismatch");
  const observation = http.result;
  if (!Number.isFinite(Date.parse(observation.observedAt)) || observation.cancellationFlowProof !== "NOT_REVIEWED") throw new Error("invalid retained observation");
  if (JSON.stringify(observation.aliases) !== JSON.stringify(group.aliases)) throw new Error("retained alias mismatch");
  const terminal = http.captures?.at(-1);
  if (!terminal || terminal.sourceUrl !== observation.finalUrl || terminal.status !== observation.httpStatus || terminal.method !== observation.method) throw new Error("HTTP terminal binding mismatch");
  // The HTTP observation is a reachability record: its GET fallback cancels the
  // body after the status arrives, so that capture is a partial prefix by design.
  // Evidence bytes only ever come from the complete destination capture below.
  if (terminal.complete === true) retainedResponseBytes(terminal);
  else if (observation.method !== "GET") throw new Error("incomplete HTTP terminal capture");
  else retainedResponsePrefix(terminal);
  if (classifyHttpStatus(terminal.status) !== observation.reachability) throw new Error("HTTP classification mismatch");
  const body = destination.captures?.at(-1);
  const rawBytes = retainedResponseBytes(body);
  const bytes = decodeEvidenceBody(rawBytes, body.headers?.["content-encoding"], 8 * 1024 * 1024);
  const extracted = extractVisibleEvidenceText(bytes, body.headers?.["content-type"] || "text/html");
  const text = extracted.text || "";
  return { observation, body, rawBytes, bytes, extracted, text };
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

// Some official pages ship their FAQ accordion collapsed: the question sits in the
// DOM (often aria-hidden) and the answer exists only in the server-delivered page
// data (`<script id="__NEXT_DATA__">`) or a JSON-LD FAQPage. Those bytes are part
// of the same retained response, so they are read as data here; nothing executes.
const STRUCTURED_FAQ_MAX_SCRIPT_BYTES = 4 * 1024 * 1024;
const STRUCTURED_FAQ_MAX_PAIRS = 200;
const STRUCTURED_FAQ_MAX_DEPTH = 64;
const STRUCTURED_FAQ_CONTRADICTION = /\b(?:cannot|can not|can t|unable to|not able to|no longer|not possible|is not possible|isn t possible)\b/;

// Overflowing the pair or depth cap marks the container truncated: a partial
// list could hide a second matching question, so the caller treats it as
// ambiguous rather than unique.
function collectFaqPairs(node, depth, state) {
  if (!node || typeof node !== "object") return;
  if (depth > STRUCTURED_FAQ_MAX_DEPTH || state.pairs.length >= STRUCTURED_FAQ_MAX_PAIRS) {
    state.truncated = true;
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectFaqPairs(item, depth + 1, state);
    return;
  }
  const tempoQuestion = node.question?.text;
  const tempoAnswer = node.answer?.text;
  if (typeof tempoQuestion === "string" && typeof tempoAnswer === "string") {
    state.pairs.push({ question: tempoQuestion, answer: tempoAnswer });
    return;
  }
  const ldAnswer = node.acceptedAnswer?.text;
  if (node["@type"] === "Question" && typeof node.name === "string" && typeof ldAnswer === "string") {
    state.pairs.push({ question: node.name, answer: ldAnswer });
    return;
  }
  for (const value of Object.values(node)) collectFaqPairs(value, depth + 1, state);
}

export function extractStructuredFaqPairs(html) {
  const source = String(html || "");
  const containers = [
    { container: "__NEXT_DATA__", pattern: /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/gi },
    { container: "ld+json", pattern: /<script\b[^>]*\btype="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi },
  ];
  const results = [];
  for (const { container, pattern } of containers) {
    for (const match of source.matchAll(pattern)) {
      const raw = match[1].trim();
      if (!raw || raw.length > STRUCTURED_FAQ_MAX_SCRIPT_BYTES) continue;
      let parsed;
      try { parsed = JSON.parse(raw); } catch { continue; }
      const state = { pairs: [], truncated: false };
      collectFaqPairs(parsed, 0, state);
      if (state.pairs.length > 0 || state.truncated) results.push({ container, pairs: state.pairs, truncated: state.truncated });
    }
  }
  return results;
}

export function classifyRetainedCancellationStructuredFaq({
  http,
  destination,
  group,
  brandPhrase,
  questionPhrase,
  actionPhrase,
  forbiddenPhrases = [],
}) {
  if (typeof brandPhrase !== "string" || brandPhrase.length <= 2 || typeof questionPhrase !== "string" || questionPhrase.length <= 8 || typeof actionPhrase !== "string" || actionPhrase.length <= 15) throw new Error("invalid structured FAQ profile");
  const { observation, body, rawBytes, bytes, extracted, text } = inspectRetainedCancellation({ http, destination, group });
  const normalizedForbidden = forbiddenPhrases.map((phrase) => String(phrase).toLowerCase());
  if (normalizedForbidden.some((phrase) => phrase.length < 3)) throw new Error("invalid structured FAQ profile");
  const sameDestination = body.sourceUrl === observation.finalUrl;
  const hasBrand = text.includes(brandPhrase);
  const containers = body.status === 200 && extracted.status === "OK" && sameDestination && hasBrand
    ? extractStructuredFaqPairs(bytes.toString("utf8"))
    : [];
  const truncated = containers.some((entry) => entry.truncated === true);
  const candidates = containers.flatMap(({ container, pairs }) => pairs.map((pair, pairIndex) => ({
    container,
    pairIndex,
    pairCount: pairs.length,
    question: normalizeEvidenceText(pair.question),
    answer: normalizeEvidenceText(pair.answer),
  }))).filter((pair) => pair.question.includes(questionPhrase));
  const pair = candidates.length === 1 && !truncated ? candidates[0] : null;
  const pairText = pair ? `${pair.question} | ${pair.answer}` : "";
  const hasAction = Boolean(pair) && pair.answer.includes(actionPhrase);
  const answerNamesBrand = Boolean(pair) && pair.answer.includes(brandPhrase);
  const contradicted = Boolean(pair) && STRUCTURED_FAQ_CONTRADICTION.test(pair.answer);
  const siblingNamed = Boolean(pair) && normalizedForbidden.some((phrase) => pairText.includes(phrase));
  const supported = Boolean(pair) && hasAction && answerNamesBrand && !contradicted && !siblingNamed;
  const reason = supported
    ? "PUBLIC_BRAND_AND_STRUCTURED_FAQ_CANCELLATION_INSTRUCTIONS"
    : !sameDestination
      ? "DESTINATION_DIFFERS_FROM_HTTP_OBSERVATION"
      : body.status !== 200
        ? "DESTINATION_ACCESS_OR_REDIRECT_DEBT"
        : extracted.status !== "OK"
          ? extracted.status
          : !hasBrand
            ? "BRAND_NOT_ESTABLISHED_IN_VISIBLE_CONTENT"
            : truncated
              ? "STRUCTURED_FAQ_TOO_LARGE_TO_PROVE_UNIQUE_PAIR"
              : candidates.length === 0
                ? "STRUCTURED_FAQ_PAIR_NOT_FOUND"
                : candidates.length > 1
                  ? "AMBIGUOUS_STRUCTURED_FAQ_PAIR"
                : siblingNamed
                  ? "SIBLING_PRODUCT_IN_STRUCTURED_FAQ_PAIR"
                  : contradicted
                    ? "CONTRADICTORY_STRUCTURED_FAQ_ANSWER"
                    : !answerNamesBrand
                      ? "BRAND_NOT_BOUND_TO_STRUCTURED_FAQ_ANSWER"
                      : "CANCELLATION_ACTION_NOT_ESTABLISHED_IN_STRUCTURED_FAQ";
  return {
    url: group.url, aliases: group.aliases, observedAt: observation.observedAt,
    supported, reason,
    destinationObservedAt: body.observedAt, rawBodyHash: hash(rawBytes),
    brandExcerpt: hasBrand ? brandPhrase : null, actionExcerpt: hasAction ? actionPhrase : null,
    structuredFaq: pair
      ? { container: pair.container, pairCount: pair.pairCount, pairIndex: pair.pairIndex, question: pair.question, answer: pair.answer, questionHash: hash(pair.question), answerHash: hash(pair.answer) }
      : null,
    cancellationFlowProof: "NOT_REVIEWED",
  };
}

// Kustomer-hosted help centers render the article client-side; the article body
// arrives as HTML-escaped JSON in `<script id="initial-data" data-json="...">`.
// The body is ordinary article markup, so the same visible-text extractor runs
// over it once decoded. Nothing executes; the attribute is read as data.
const EMBEDDED_ARTICLE_MAX_ATTRIBUTE_BYTES = 4 * 1024 * 1024;

function decodeHtmlAttribute(value) {
  return String(value)
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function extractEmbeddedArticle(html) {
  const match = String(html || "").match(/<script\b[^>]*\bid="initial-data"[^>]*\bdata-json="([^"]*)"/i);
  if (!match || match[1].length > EMBEDDED_ARTICLE_MAX_ATTRIBUTE_BYTES) return null;
  let parsed;
  try { parsed = JSON.parse(decodeHtmlAttribute(match[1])); } catch { return null; }
  const article = parsed?.data?.article;
  if (parsed?.template !== "article" || typeof article?.title !== "string" || typeof article?.body !== "string") return null;
  return { container: "kustomer-initial-data", title: article.title, bodyHtml: article.body };
}

const EMBEDDED_ARTICLE_ACTION_WINDOW_CHARS = 160;

function windowAround(text, phrase) {
  const index = text.indexOf(phrase);
  if (index < 0) return "";
  return text.slice(
    Math.max(0, index - EMBEDDED_ARTICLE_ACTION_WINDOW_CHARS),
    Math.min(text.length, index + phrase.length + EMBEDDED_ARTICLE_ACTION_WINDOW_CHARS),
  ).trim();
}

export function classifyRetainedCancellationEmbeddedArticle({
  http,
  destination,
  group,
  brandPhrase,
  titlePhrase,
  actionPhrase,
  forbiddenPhrases = [],
}) {
  if (typeof brandPhrase !== "string" || brandPhrase.length <= 2 || typeof titlePhrase !== "string" || titlePhrase.length <= 5 || typeof actionPhrase !== "string" || actionPhrase.length <= 15) throw new Error("invalid embedded article profile");
  const { observation, body, rawBytes, bytes, extracted } = inspectRetainedCancellation({ http, destination, group });
  const normalizedForbidden = forbiddenPhrases.map((phrase) => String(phrase).toLowerCase());
  if (normalizedForbidden.some((phrase) => phrase.length < 3)) throw new Error("invalid embedded article profile");
  const sameDestination = body.sourceUrl === observation.finalUrl;
  const article = body.status === 200 && sameDestination && !["ACCESS_BLOCKED", "UNSUPPORTED_DOCUMENT"].includes(extracted.status)
    ? extractEmbeddedArticle(bytes.toString("utf8"))
    : null;
  const title = article ? normalizeEvidenceText(article.title) : "";
  const titleMatches = Boolean(article) && title.includes(titlePhrase);
  const articleText = titleMatches ? extractVisibleEvidenceText(Buffer.from(article.bodyHtml, "utf8"), "text/html") : null;
  const text = articleText?.status === "OK" ? articleText.text : "";
  const hasBrand = text.includes(brandPhrase);
  const hasAction = text.includes(actionPhrase);
  const actionWindow = hasAction ? windowAround(text, actionPhrase) : "";
  const contradicted = hasAction && STRUCTURED_FAQ_CONTRADICTION.test(actionWindow);
  const siblingNamed = Boolean(text) && normalizedForbidden.some((phrase) => text.includes(phrase));
  const supported = titleMatches && Boolean(text) && hasBrand && hasAction && !contradicted && !siblingNamed;
  const reason = supported
    ? "PUBLIC_BRAND_AND_EMBEDDED_ARTICLE_CANCELLATION_INSTRUCTIONS"
    : !sameDestination
      ? "DESTINATION_DIFFERS_FROM_HTTP_OBSERVATION"
      : body.status !== 200
        ? "DESTINATION_ACCESS_OR_REDIRECT_DEBT"
        : !article
          ? "EMBEDDED_ARTICLE_NOT_FOUND"
          : !titleMatches
            ? "EMBEDDED_ARTICLE_TITLE_DOES_NOT_NAME_PRODUCT"
            : !text
              ? articleText?.status || "EMBEDDED_ARTICLE_EXTRACTION_FAILED"
              : siblingNamed
                ? "SIBLING_PRODUCT_IN_EMBEDDED_ARTICLE"
                : !hasBrand
                  ? "BRAND_NOT_ESTABLISHED_IN_EMBEDDED_ARTICLE"
                  : !hasAction
                    ? "CANCELLATION_ACTION_NOT_ESTABLISHED_IN_EMBEDDED_ARTICLE"
                    : "CONTRADICTORY_EMBEDDED_ARTICLE_INSTRUCTION";
  return {
    url: group.url, aliases: group.aliases, observedAt: observation.observedAt,
    supported, reason,
    destinationObservedAt: body.observedAt, rawBodyHash: hash(rawBytes),
    brandExcerpt: hasBrand ? brandPhrase : null, actionExcerpt: hasAction ? actionPhrase : null,
    embeddedArticle: article
      ? { container: article.container, title, titleHash: hash(title), bodyHash: hash(article.bodyHtml), textHash: text ? hash(text) : null, actionWindow: actionWindow || null }
      : null,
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

// `catalogVersion` names the catalog whose links the artifact is rebuilt against;
// a link replaced through the governed sync drops its orphaned observation here
// (it is no longer in `groups`) and the replacement URL needs its own retained
// support before it is written. Observation times are never restamped.
export function buildRetainedCancellationArtifact({ artifact, links, entries, now, catalogVersion = artifact.catalogVersion }) {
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
      : entry.structuredFaqProfile
        ? classifyRetainedCancellationStructuredFaq({ http: entry.http, destination: entry.destination, group, ...entry.structuredFaqProfile })
        : entry.embeddedArticleProfile
          ? classifyRetainedCancellationEmbeddedArticle({ http: entry.http, destination: entry.destination, group, ...entry.embeddedArticleProfile })
          : classifyRetainedCancellation({ ...entry, group });
    reports.push(report);
    if (!report.supported) continue;
    const prior = byUrl.get(group.url);
    if (prior && Date.parse(prior.observedAt) > Date.parse(entry.http.result.observedAt)) throw new Error("retained result would replace newer observation");
    byUrl.set(group.url, structuredClone(entry.http.result));
  }
  const observations = groups.map(group => byUrl.get(group.url)).filter(Boolean);
  const output = { ...artifact, catalogVersion, cancellationLinksHash: cancellationLinksHash(links), generatedAt: now.toISOString(), observations,
    summary: { reachability: Object.fromEntries([...new Set(observations.map(row => row.reachability))].sort().map(status => [status, observations.filter(row => row.reachability === status).length])), cancellationFlowProof: { NOT_REVIEWED: observations.length } } };
  const validation = validateObservationArtifact(output, links, groups, { requireComplete: true });
  if (validation.errors.length) throw new Error(validation.errors.join("; "));
  return { artifact: output, reports };
}
