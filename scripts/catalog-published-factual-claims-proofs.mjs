import {
  COMPETITOR_CLAIMS_SURFACE_ID,
  PRODUCT_CLAIMS_SURFACE_ID,
  exactKeys,
  isNonBlankString,
  isValidIsoDate,
  sha256,
} from "./catalog-published-factual-claims-support.mjs";
import {
  DELIVERY_PROOF_KEYS,
} from "./catalog-published-factual-claims-schema.mjs";
import {
  compareJson,
  isValidPublicHttpsUrl,
} from "./catalog-published-factual-claims-evidence.mjs";

export const PAGES_PROOF_PATH = "catalog/evidence/published-pages-delivery-proof.json";
export const APP_STORE_PROOF_PATH =
  "catalog/evidence/app-store-connect-storefront-proof.json";

const PAGES_PROOF_KEYS = [
  "schemaVersion", "deliveryTarget", "baseUrl", "status", "capturedAt", "expiresAt", "pages",
];
const PAGE_RECEIPT_KEYS = [
  "canonicalPath", "url", "httpStatus", "contentSha256", "repoSha256", "byteParity",
];
const APP_STORE_PROOF_KEYS = [
  "schemaVersion", "storefront", "status", "capturedAt", "expiresAt", "claims",
];
const STOREFRONT_RECEIPT_KEYS = ["claimId", "valueHash"];
const DIGEST = /^[a-f0-9]{64}$/;

function pageUrl(baseUrl, canonicalPath) {
  const route = canonicalPath === "site/index.html"
    ? "/"
    : canonicalPath.slice("site".length);
  return baseUrl + route;
}

function proofDateState(proof, asOf, field, errors) {
  for (const key of ["capturedAt", "expiresAt"]) {
    if (!isValidIsoDate(proof[key])) errors.push(field + "." + key + " must be an ISO date");
  }
  if (isValidIsoDate(proof.capturedAt) && proof.capturedAt > asOf) {
    errors.push(field + ".capturedAt must not be in the future");
  }
  if (isValidIsoDate(proof.capturedAt) && isValidIsoDate(proof.expiresAt) &&
    proof.expiresAt < proof.capturedAt) {
    errors.push(field + ".expiresAt must not precede capturedAt");
  }
  return isValidIsoDate(proof.expiresAt) && proof.expiresAt < asOf ? "stale" : "current";
}

export function validatePagesProof(proof, discoveredPages, asOf, errors) {
  const field = "pagesProof";
  const output = {
    path: PAGES_PROOF_PATH,
    baseUrl: "https://catalystcash.app",
    state: "missing",
    pages: new Map(),
  };
  if (!exactKeys(proof, PAGES_PROOF_KEYS, field, errors)) return output;
  if (proof.schemaVersion !== 1) errors.push(field + ".schemaVersion must be 1");
  if (proof.deliveryTarget !== "pages") errors.push(field + ".deliveryTarget must be pages");
  if (!isValidPublicHttpsUrl(proof.baseUrl) || proof.baseUrl !== "https://catalystcash.app") {
    errors.push(field + ".baseUrl must be the production Catalyst Cash HTTPS origin");
  } else {
    output.baseUrl = proof.baseUrl;
  }
  if (proof.status === "missing-production-receipt") {
    if (proof.capturedAt !== null || proof.expiresAt !== null) {
      errors.push(field + " missing receipt dates must be null");
    }
    compareJson(field + ".pages", proof.pages, [], errors);
    return output;
  }
  if (!["current", "stale-production-receipt"].includes(proof.status)) {
    errors.push(field + ".status is unsupported");
    return output;
  }
  const dateState = proofDateState(proof, asOf, field, errors);
  output.state = dateState;
  const rows = Array.isArray(proof.pages) ? proof.pages : [];
  if (!Array.isArray(proof.pages)) errors.push(field + ".pages must be an array");
  let previous = "";
  rows.forEach((row, index) => {
    const rowField = field + ".pages[" + index + "]";
    if (!exactKeys(row, PAGE_RECEIPT_KEYS, rowField, errors)) return;
    if (!isNonBlankString(row.canonicalPath) || row.canonicalPath <= previous) {
      errors.push(field + ".pages must be sorted by canonicalPath");
    }
    previous = row.canonicalPath;
    if (output.pages.has(row.canonicalPath)) errors.push(rowField + ".canonicalPath is duplicated");
    const expected = discoveredPages.find((page) => page.canonicalPath === row.canonicalPath);
    if (!expected) errors.push(rowField + ".canonicalPath is not in the canonical page inventory");
    if (row.url !== pageUrl(output.baseUrl, row.canonicalPath)) {
      errors.push(rowField + ".url does not match the production canonical URL");
    }
    if (row.httpStatus !== 200) errors.push(rowField + ".httpStatus must be 200");
    if (!DIGEST.test(row.contentSha256 || "") || !DIGEST.test(row.repoSha256 || "")) {
      errors.push(rowField + " content and repo hashes must be SHA-256 digests");
    }
    if (expected && row.repoSha256 !== expected.sha256) {
      errors.push(rowField + ".repoSha256 does not match current repo bytes");
    }
    if (row.byteParity !== true || row.contentSha256 !== row.repoSha256) {
      errors.push(rowField + " must prove byte parity with production");
    }
    output.pages.set(row.canonicalPath, row);
  });
  compareJson(
    field + " canonical page IDs",
    [...output.pages.keys()],
    discoveredPages.map((page) => page.canonicalPath),
    errors,
  );
  if (proof.status === "current" && dateState !== "current") {
    errors.push(field + ".status must be stale-production-receipt after expiry");
  }
  if (proof.status === "stale-production-receipt" && dateState !== "stale") {
    errors.push(field + ".status may only be stale after expiry");
  }
  return output;
}

export function validateDeliveryBinding(row, field, page, pagesProof, errors) {
  if (!page) {
    errors.push(field + ".renderedPath must name a canonical page inventory entry");
    return;
  }
  compareJson(field + ".mirrorPaths", row.mirrorPaths, page.mirrorPaths, errors);
  if (!exactKeys(row.deliveryProof, DELIVERY_PROOF_KEYS, field + ".deliveryProof", errors)) return;
  const expectedMode = page.mirrorPaths.length > 0
    ? "byte-identical-canonical-mirrors"
    : "canonical-page-hash";
  if (row.deliveryProof.mode !== expectedMode) {
    errors.push(field + ".deliveryProof.mode must be " + expectedMode);
  }
  if (row.deliveryProof.pageSha256 !== page.sha256) {
    errors.push(field + ".deliveryProof.pageSha256 does not match page inventory");
  }
  if (row.deliveryProof.liveProofPath !== pagesProof.path) {
    errors.push(field + ".deliveryProof.liveProofPath must name the canonical Pages receipt");
  }
  const receipt = pagesProof.pages.get(row.renderedPath);
  const expectedUrl = pageUrl(pagesProof.baseUrl, row.renderedPath);
  if (row.deliveryProof.liveUrl !== expectedUrl) {
    errors.push(field + ".deliveryProof.liveUrl does not match the production canonical URL");
  }
  const expectedLiveHash = receipt?.contentSha256 || null;
  if (row.deliveryProof.liveContentSha256 !== expectedLiveHash) {
    errors.push(field + ".deliveryProof.liveContentSha256 does not match the live receipt state");
  }
}

export function validateAppStoreProof(proof, appStoreClaims, asOf, errors) {
  const field = "appStoreProof";
  const output = { path: APP_STORE_PROOF_PATH, state: "missing", claims: new Map() };
  if (!exactKeys(proof, APP_STORE_PROOF_KEYS, field, errors)) return output;
  if (proof.schemaVersion !== 1) errors.push(field + ".schemaVersion must be 1");
  if (proof.storefront !== "USA") errors.push(field + ".storefront must be USA");
  if (proof.status === "missing-authenticated-receipt") {
    if (proof.capturedAt !== null || proof.expiresAt !== null) {
      errors.push(field + " missing receipt dates must be null");
    }
    compareJson(field + ".claims", proof.claims, [], errors);
    return output;
  }
  if (!["current", "stale-authenticated-receipt"].includes(proof.status)) {
    errors.push(field + ".status is unsupported");
    return output;
  }
  const dateState = proofDateState(proof, asOf, field, errors);
  output.state = dateState;
  const rows = Array.isArray(proof.claims) ? proof.claims : [];
  if (!Array.isArray(proof.claims)) errors.push(field + ".claims must be an array");
  let previous = "";
  rows.forEach((row, index) => {
    const rowField = field + ".claims[" + index + "]";
    if (!exactKeys(row, STOREFRONT_RECEIPT_KEYS, rowField, errors)) return;
    if (!isNonBlankString(row.claimId) || row.claimId <= previous) {
      errors.push(field + ".claims must be sorted by claimId");
    }
    previous = row.claimId;
    if (!DIGEST.test(row.valueHash || "")) errors.push(rowField + ".valueHash must be SHA-256");
    output.claims.set(row.claimId, row);
  });
  const expected = appStoreClaims.map((row) => ({ claimId: row.claimId, valueHash: sha256(row.claimValue) }));
  compareJson(field + ".claims", rows, expected, errors);
  if (proof.status === "current" && dateState !== "current") {
    errors.push(field + ".status must be stale-authenticated-receipt after expiry");
  }
  if (proof.status === "stale-authenticated-receipt" && dateState !== "stale") {
    errors.push(field + ".status may only be stale after expiry");
  }
  return output;
}

function blocker({ blockerId, surfaceId, deliveryTarget, claimIds, reasonCode, proofPath, asOf }) {
  const expiry = new Date(asOf + "T00:00:00.000Z");
  expiry.setUTCDate(expiry.getUTCDate() + 7);
  return {
    blockerId,
    surfaceId,
    deliveryTarget,
    claimIds: [...claimIds].sort((left, right) => left.localeCompare(right)),
    reasonCode,
    owner: "catalog-control-owner",
    detectedAt: asOf,
    expiresAt: expiry.toISOString().slice(0, 10),
    status: "open",
    proofPath,
  };
}

export function expectedPublishedClaimBlockers({
  productClaims,
  competitorClaims,
  appStoreClaims,
  pagesProof,
  appStoreProof,
  asOf,
}) {
  const blockers = [];
  const pageReason = pagesProof.state === "stale"
    ? "DELIVERY_PARITY_STALE"
    : pagesProof.state === "missing"
      ? "DELIVERY_PARITY_MISSING"
      : null;
  if (pageReason) {
    for (const [surfaceId, claims] of [
      [PRODUCT_CLAIMS_SURFACE_ID, productClaims],
      [COMPETITOR_CLAIMS_SURFACE_ID, competitorClaims],
    ]) {
      if (claims.length === 0) continue;
      blockers.push(blocker({
        blockerId: "blocker:" + pageReason.toLowerCase().replaceAll("_", "-") + ":" + surfaceId.toLowerCase(),
        surfaceId,
        deliveryTarget: "pages",
        claimIds: claims.map((row) => row.claimId),
        reasonCode: pageReason,
        proofPath: pagesProof.path,
        asOf,
      }));
    }
  }
  if (appStoreProof.state !== "current" && appStoreClaims.length > 0) {
    const reasonCode = appStoreProof.state === "stale"
      ? "STALE_AUTHENTICATED_STOREFRONT_RECEIPT"
      : "MISSING_AUTHENTICATED_STOREFRONT_RECEIPT";
    blockers.push(blocker({
      blockerId: "blocker:" + reasonCode.toLowerCase().replaceAll("_", "-") + ":" + PRODUCT_CLAIMS_SURFACE_ID.toLowerCase(),
      surfaceId: PRODUCT_CLAIMS_SURFACE_ID,
      deliveryTarget: "app-store-connect",
      claimIds: appStoreClaims.map((row) => row.claimId),
      reasonCode,
      proofPath: appStoreProof.path,
      asOf,
    }));
  }
  const missingWatcherClaimIds = competitorClaims
    .filter((row) => row.watcherBinding?.status === "missing-registration")
    .map((row) => row.claimId);
  if (missingWatcherClaimIds.length > 0) {
    blockers.push(blocker({
      blockerId: "blocker:missing-watcher-registration:" + COMPETITOR_CLAIMS_SURFACE_ID.toLowerCase(),
      surfaceId: COMPETITOR_CLAIMS_SURFACE_ID,
      deliveryTarget: "source-watcher",
      claimIds: missingWatcherClaimIds,
      reasonCode: "MISSING_WATCHER_REGISTRATION",
      proofPath: "catalog/evidence/published-factual-claims.json",
      asOf,
    }));
  }
  return blockers.sort((left, right) => left.blockerId.localeCompare(right.blockerId));
}
