// Pure retained-source preparation using the exact accepted sealed parser.
// Returned bytes/hashes are unsigned preparation, never watcher provenance.
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeEvidenceBody, encodeNormalizedEvidenceCapture,
} from "./catalog-rewards-evidence-security.mjs";
import {
  buildRewardsEvidenceTargets, evaluateRewardsSemanticEvidence,
} from "./catalog-rewards-evidence-audit.mjs";
import { sha256Bytes, sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARCHIVE_HASH = "760ec279a8f5ced002c702966ac9a220cdaef84d2705a11942d8bc0c799f8988";

export async function loadAcceptedNativeRewardsExtractor({
  archiveBytes = fs.readFileSync(path.join(ROOT, "scripts/runtime-patches/base-runtime.json.gz")),
} = {}) {
  if (sha256Bytes(archiveBytes) !== ARCHIVE_HASH) throw new TypeError("accepted parser archive drift");
  const entries = new Map(JSON.parse(zlib.gunzipSync(archiveBytes)));
  const source = (name) => Buffer.from(entries.get(name), "base64").toString("utf8");
  const strict = source("lib/strict-json.mjs");
  const html = source("lib/catalog-record-html-proof.mjs");
  const asModuleUrl = (text) => "data:text/javascript;base64," + Buffer.from(text).toString("base64");
  const before = '"./strict-json.mjs"';
  if (html.split(before).length !== 2) throw new TypeError("accepted parser dependency drift");
  const module = await import(asModuleUrl(html.replace(before, JSON.stringify(asModuleUrl(strict)))));
  return {
    derive: module.deriveCatalogRecordHtmlProofExtract,
    parserArchiveHash: ARCHIVE_HASH,
    parserBytesHash: sha256Bytes(html),
    dependencyBytesHash: sha256Bytes(strict),
    recipe: module.CATALOG_RECORD_HTML_PROOF_DERIVED_RECIPE,
  };
}

export function prepareNativeRewardsSourceAssociation({
  capturePackage, target, observation, extractor,
  ledgerBytes = fs.readFileSync(APPROVED_ACQUISITION_LEDGER),
}) {
  if (!capturePackage.captures?.length) throw new TypeError("retained capture missing");
  const lines = ledgerBytes.toString("utf8").split("\n");
  if (lines.pop() !== "") throw new TypeError("retained ledger incomplete");
  const ledger = lines.map((line) => JSON.parse(line));
  const first = capturePackage.before?.starts, last = capturePackage.after?.starts;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0
    || last < first || last > ledger.length || last - first !== capturePackage.captures.length) {
    throw new TypeError("retained capture ledger range invalid");
  }
  const times = [observation.observedAt, ...capturePackage.captures.map((capture) => capture.observedAt)];
  if (times.some((value) => !Number.isFinite(Date.parse(value)))
    || Date.parse(times[1]) - Date.parse(times[0]) < 0
    || Date.parse(times[1]) - Date.parse(times[0]) > 1000) {
    throw new TypeError("retained observation timestamp association invalid");
  }
  for (const [index, capture] of capturePackage.captures.entries()) {
    const start = ledger[first + index];
    if (start.type !== "START" || start.transport !== "https.request"
      || start.host !== new URL(capture.sourceUrl).hostname
      || !Number.isFinite(Date.parse(start.at))
      || Math.abs(Date.parse(start.at) - Date.parse(capture.observedAt)) > 1000) {
      throw new TypeError("retained capture ledger source association invalid");
    }
    const raw = Buffer.from(capture.bodyBase64, "base64");
    if (!capture.complete || raw.length !== capture.retainedBytes
      || raw.length !== capture.receivedBytes || sha256Bytes(raw) !== capture.sha256) {
      throw new TypeError("retained response bytes drift");
    }
  }
  const capture = capturePackage.captures.at(-1);
  const bytes = decodeEvidenceBody(Buffer.from(capture.bodyBase64, "base64"),
    String(capture.headers["content-encoding"] || "identity").toLowerCase(), 8 * 1024 * 1024);
  const { normalizedCapture, ...semantic } = evaluateRewardsSemanticEvidence(
    target.cardName, target.claims, bytes, observation.contentType, { includeNormalizedCapture: true });
  if (["claimSetHash", "rowFactHash", "sourcePolicyHash"].some((key) => target[key] !== observation[key])
    || capture.sourceUrl !== observation.finalUrl || capture.status !== observation.httpStatus
    || capture.headers["content-type"] !== observation.contentType
    || target.sourceUrl !== observation.sourceUrl
    || semantic.semanticStatus !== "VERIFIED"
    || semantic.contentHash !== observation.contentHash
    || sha256Canonical(encodeNormalizedEvidenceCapture(normalizedCapture))
      !== sha256Canonical(observation.evidenceCapture)) {
    throw new TypeError("native-to-v5 source replay association invalid");
  }
  if (!String(observation.contentType).toLowerCase().includes("html")) {
    return { cardName: target.cardName, prepared: false, reason: "ACCEPTED_NATIVE_PARSER_REQUIRES_HTML" };
  }
  const extract = extractor.derive({ captureBytes: bytes, recipe: extractor.recipe });
  return {
    cardName: target.cardName, prepared: true, operationalAuthorization: false,
    sourceUrl: observation.sourceUrl, finalUrl: observation.finalUrl, observedAt: observation.observedAt,
    wireResponseHash: capture.sha256, decodedHtmlCaptureHash: sha256Bytes(bytes),
    v5NormalizedCaptureHash: observation.evidenceCapture.captureHash,
    v5NormalizedTextHash: observation.contentHash,
    nativeExtractHash: sha256Bytes(extract),
    parserArchiveHash: extractor.parserArchiveHash, parserBytesHash: extractor.parserBytesHash,
    dependencyBytesHash: extractor.dependencyBytesHash, recipe: extractor.recipe,
    nativeExtractBytes: extract.length,
    nativeExtractBase64: extract.toString("base64"),
    bindingAssociation: "same exact retained response replayed by both fixed parsers",
    missingAuthority: [
      "original authenticated watcher transport receipt for decoded HTML bytes",
      "registered exact source/record recipe",
      "real reviewer host approval and distinct judge proof assignment",
    ],
  };
}

export async function prepareRetainedNativeRewardsAssociations({ receipt, root = ROOT } = {}) {
  const read = (relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
  const catalog = read("public/data/catalog.json");
  const observations = read("catalog/evidence/rewards-evidence-observations.json").observations;
  const targets = new Map(buildRewardsEvidenceTargets(catalog).map((target) => [target.cardName, target]));
  const directory = path.join(path.dirname(APPROVED_ACQUISITION_LEDGER), "release-evidence-package");
  const historicalDirectory = path.join(path.dirname(APPROVED_ACQUISITION_LEDGER), "captures");
  const historicalPackages = fs.readdirSync(historicalDirectory)
    .filter((name) => /^source-coverage-group-[a-f0-9]+\.json$/.test(name))
    .map((name) => ({ name: "captures/" + name, file: path.join(historicalDirectory, name),
      value: JSON.parse(fs.readFileSync(path.join(historicalDirectory, name), "utf8")) }));
  const packages = fs.readdirSync(directory).filter((name) => /^capture-\d+\.json$/.test(name))
    .map((name) => ({ name, file: path.join(directory, name), value: JSON.parse(fs.readFileSync(path.join(directory, name), "utf8")) }));
  packages.push(...historicalPackages);
  const extractor = await loadAcceptedNativeRewardsExtractor();
  return Object.keys(receipt.rows).map((cardName) => {
    const observation = observations.find((row) => row.cardName === cardName);
    const retained = packages.find(({ value }) => value.sourceUrl === observation.sourceUrl);
    if (!retained) return { cardName, prepared: false, reason: "RETAINED_RELEASE_CAPTURE_MISSING" };
    return {
      retainedPackageFile: retained.name,
      retainedPackageBytesHash: sha256Bytes(fs.readFileSync(retained.file)),
      ...prepareNativeRewardsSourceAssociation({
        capturePackage: retained.value, target: targets.get(cardName), observation, extractor,
      }),
    };
  });
}
