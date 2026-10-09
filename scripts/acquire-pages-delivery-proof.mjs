#!/usr/bin/env node
// Read-only acquisition of the production Pages delivery receipt.
//
// The published-claims gate binds every `pages` claim to a receipt proving that
// the production origin serves bytes identical to the canonical page in this
// checkout. That proof is a measurement, not a formality: `contentSha256` is the
// digest of what the origin actually returned and `repoSha256` is the digest of
// the file here, and `byteParity` is true only when they are equal. Nothing in
// this script can make them equal — if the deployed site is not this revision,
// the honest receipt says so and the gate stays red.
//
// Every request is counted by the one cumulative grant ledger before the socket
// opens, and each page reserves its worst-case redirect chain before its first
// hop, so a redirect cannot discover halfway through that the grant is spent.
// Captured bytes are retained verbatim beside the receipt, because a digest
// nobody can recompute is not evidence.
//
// READ-ONLY. No form is submitted, no credential is presented, no cookie is
// kept, and nothing is published. `catalystcash.app` is a public origin.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  installAcquisitionAccounting,
  isAcquisitionAccountingError,
} from "./acquisition-grant-ledger.mjs";
import { discoverCanonicalHtmlPages } from "./catalog-published-factual-claims-support.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE_URL = "https://catalystcash.app";
const USER_AGENT = "CatalystCash-PagesDeliveryProof/1.0 (+https://catalystcash.app)";
// The existing proof validator's own redirect discipline: a canonical page is
// served directly, so anything beyond a single normalising hop is a finding.
const MAXIMUM_REDIRECTS = 3;
const RECEIPT_VALID_DAYS = 7;

export function canonicalPageUrl(canonicalPath, baseUrl = BASE_URL) {
  const route = canonicalPath === "site/index.html" ? "/" : canonicalPath.slice("site".length);
  return baseUrl + route;
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * One page, followed through its own redirect chain under the reservation this
 * page already holds. Hops are counted by the ledger's transport wrapper; the
 * loop only bounds them.
 */
async function fetchCanonicalPage(url) {
  const redirectHosts = [];
  let current = new URL(url);
  for (let hop = 0; hop <= MAXIMUM_REDIRECTS; hop += 1) {
    if (current.protocol !== "https:" || current.username || current.password) {
      throw Object.assign(new Error("SECURITY_BLOCKED: canonical page URL must be credential-free https"),
        { code: "SECURITY_BLOCKED" });
    }
    redirectHosts.push(current.hostname);
    const response = await fetch(current, {
      redirect: "manual",
      headers: { "user-agent": USER_AGENT, accept: "text/html" },
    });
    if (response.status < 300 || response.status >= 400) {
      const bytes = Buffer.from(await response.arrayBuffer());
      return {
        httpStatus: response.status,
        finalUrl: current.toString(),
        redirectCount: hop,
        redirectHosts,
        contentType: response.headers.get("content-type"),
        bytes,
      };
    }
    const location = response.headers.get("location");
    if (!location) throw Object.assign(new Error("HTTP_ERROR: redirect omitted Location"), { code: "HTTP_ERROR" });
    if (hop === MAXIMUM_REDIRECTS) {
      throw Object.assign(new Error(`REDIRECT_LIMIT: more than ${MAXIMUM_REDIRECTS} redirects`), { code: "REDIRECT_LIMIT" });
    }
    current = new URL(location, current);
  }
  throw Object.assign(new Error("REDIRECT_LIMIT: redirect bound exceeded"), { code: "REDIRECT_LIMIT" });
}

export async function acquirePagesDeliveryProof({
  root = ROOT,
  captureDirectory,
  ledger,
  baseUrl = BASE_URL,
  now = () => new Date(),
} = {}) {
  const discovered = discoverCanonicalHtmlPages(root);
  if (discovered.errors.length > 0) {
    throw Object.assign(new Error(`canonical page inventory is inconsistent: ${discovered.errors.join("; ")}`),
      { code: "PAGE_INVENTORY_INVALID" });
  }
  fs.mkdirSync(captureDirectory, { recursive: true });
  const capturedAt = now();
  const rows = [];
  const findings = [];
  for (const page of discovered.pages) {
    const url = canonicalPageUrl(page.canonicalPath, baseUrl);
    // Worst case for this page: the first hop plus its whole redirect bound.
    // This is a local planning check — it stops this process beginning a page it
    // cannot finish within the grant as it stands, and holds nothing another
    // process would see. Per-start admission is what actually enforces the
    // ceiling, and it is serialized.
    let hold;
    try {
      hold = ledger.planLocalAllowance(
        MAXIMUM_REDIRECTS + 1, `pages delivery proof ${page.canonicalPath}`);
    } catch (error) {
      if (isAcquisitionAccountingError(error)) throw error;
      findings.push({ canonicalPath: page.canonicalPath, code: error.code, message: error.message });
      break;
    }
    try {
      const result = await fetchCanonicalPage(url);
      const contentSha256 = sha256(result.bytes);
      const captureName = `${page.canonicalPath.replace(/[^A-Za-z0-9._-]/g, "_")}.${contentSha256.slice(0, 16)}.bin`;
      fs.writeFileSync(path.join(captureDirectory, captureName), result.bytes, { mode: 0o600 });
      rows.push({
        canonicalPath: page.canonicalPath,
        url,
        httpStatus: result.httpStatus,
        contentSha256,
        repoSha256: page.sha256,
        byteParity: contentSha256 === page.sha256,
      });
      if (contentSha256 !== page.sha256) {
        findings.push({
          canonicalPath: page.canonicalPath,
          code: "BYTE_PARITY_ABSENT",
          message: "production bytes differ from this checkout's canonical page",
          httpStatus: result.httpStatus,
          liveBytes: result.bytes.length,
          repoBytes: fs.statSync(path.join(root, page.canonicalPath)).size,
          redirectCount: result.redirectCount,
          capture: captureName,
        });
      }
    } catch (error) {
      if (isAcquisitionAccountingError(error)) throw error;
      findings.push({ canonicalPath: page.canonicalPath, code: error.code || "FETCH_FAILED", message: String(error.message || error) });
    } finally {
      hold.release();
    }
  }
  const expires = new Date(capturedAt.getTime() + RECEIPT_VALID_DAYS * 86_400_000);
  const parity = rows.filter((row) => row.byteParity).length;
  return {
    proof: {
      schemaVersion: 1,
      deliveryTarget: "pages",
      baseUrl,
      // The validator's own vocabulary. A receipt is only `current` when it
      // actually proves what the gate requires of it.
      status: rows.length === discovered.pages.length && parity === rows.length
        ? "current"
        : "missing-production-receipt",
      capturedAt: capturedAt.toISOString().slice(0, 10),
      expiresAt: expires.toISOString().slice(0, 10),
      pages: rows.sort((left, right) => left.canonicalPath.localeCompare(right.canonicalPath)),
    },
    measured: {
      capturedAt: capturedAt.toISOString(),
      canonicalPageCount: discovered.pages.length,
      observedPageCount: rows.length,
      byteParityCount: parity,
      findings,
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const captureDirectory = process.argv[process.argv.indexOf("--captures") + 1];
  if (!captureDirectory || captureDirectory.startsWith("--")) {
    process.stderr.write("--captures DIR is required\n");
    process.exitCode = 1;
  } else {
    const ledger = installAcquisitionAccounting({ campaign: "pages-delivery-proof" });
    try {
      const result = await acquirePagesDeliveryProof({ captureDirectory, ledger });
      process.stdout.write(`${JSON.stringify({ ...result, grant: ledger.state() }, null, 2)}\n`);
    } finally {
      ledger.restore();
    }
  }
}
