import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, beforeAll } from "vitest";

import {
  COMPETITOR_CLAIMS_SURFACE_ID,
  PRODUCT_CLAIMS_SURFACE_ID,
  discoverCanonicalHtmlPages,
  extractCandidateFacts,
  extractVisibleClaimCandidates,
  sha256,
} from "./catalog-published-factual-claims-support.mjs";
import { HIGH_RISK_CLASSES } from "./catalog-published-factual-claims-schema.mjs";
import { isValidPublicHttpsUrl } from "./catalog-published-factual-claims-evidence.mjs";
import {
  buildPublishedClaimsArtifacts,
  serializePublishedClaimArtifact,
} from "./catalog-published-factual-claims-generate.mjs";
import { auditPublishedFactualClaims } from "./catalog-published-factual-claims.mjs";

const ROOT = path.resolve(process.cwd());
const AS_OF = "2026-07-25";
const PAGES_MISSING = Object.freeze({
  schemaVersion: 1,
  deliveryTarget: "pages",
  baseUrl: "https://catalystcash.app",
  status: "missing-production-receipt",
  capturedAt: null,
  expiresAt: null,
  pages: [],
});
const APP_STORE_MISSING = Object.freeze({
  schemaVersion: 1,
  storefront: "USA",
  status: "missing-authenticated-receipt",
  capturedAt: null,
  expiresAt: null,
  claims: [],
});

function contractFor() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "catalog/surface-contract.json"), "utf8"));
}

function loadedShards(artifacts) {
  return new Map(artifacts.shards.map((shard) => [
    shard.path,
    { bytes: shard.bytes, payload: shard.payload },
  ]));
}

function fixture(pagesProof = PAGES_MISSING, appStoreProof = APP_STORE_MISSING) {
  const artifacts = buildPublishedClaimsArtifacts({
    root: ROOT,
    pagesProof,
    appStoreProof,
    asOf: AS_OF,
  });
  return {
    artifacts,
    contract: contractFor(),
    pagesProof,
    appStoreProof,
    claimShards: loadedShards(artifacts),
  };
}

function audit(input) {
  return auditPublishedFactualClaims({
    root: ROOT,
    contract: input.contract,
    manifest: input.artifacts.manifest,
    pagesProof: input.pagesProof,
    appStoreProof: input.appStoreProof,
    claimShards: input.claimShards,
    asOf: AS_OF,
  });
}

function mutateShard(input, findRow, mutate) {
  const artifacts = {
    ...input.artifacts,
    manifest: structuredClone(input.artifacts.manifest),
    shards: input.artifacts.shards.map((shard) => ({
      ...shard,
      payload: structuredClone(shard.payload),
    })),
  };
  let found = null;
  for (const shard of artifacts.shards) {
    for (const collectionName of ["productClaims", "competitorClaims"]) {
      const collection = shard.payload[collectionName];
      const index = collection.findIndex(findRow);
      if (index < 0) continue;
      found = { shard, collectionName, collection, index, row: collection[index] };
      mutate(found);
      shard.bytes = serializePublishedClaimArtifact(shard.payload);
      shard.sha256 = sha256(shard.bytes);
      const ref = artifacts.manifest.claimShards.find((entry) => entry.path === shard.path);
      ref.sha256 = shard.sha256;
      break;
    }
    if (found) break;
  }
  if (!found) throw new Error("Requested published claim row was not found");
  return {
    ...input,
    artifacts,
    claimShards: loadedShards(artifacts),
  };
}

let base;
let exemptedPlaceholder;

beforeAll(() => {
  base = fixture();
});

describe("published factual claim discovery", () => {
  it("audits SEO text, JSON-LD, required visible tags, and standalone fallbacks without nesting duplicates", () => {
    const html = `<!doctype html><html><head>
      <title>Plan costs $12.99</title>
      <meta name="description" content="Save 35% for 2 months">
      <meta property="og:image" content="https://cdn.example.org/2026/120x80.png">
      <script type="application/ld+json">{"@type":"FAQPage","text":"OpenAI and OpenAI"}</script>
      </head><body>
      <p>Read-only sync with <span>OpenAI</span></p>
      <div>Cancel anytime</div>
      <span hidden>Unlimited 99 accounts</span>
      <div aria-hidden="true">Delete all data in 7 days</div>
      <img width="120" height="80" src="/2026/card.png">
      </body></html>`;
    const candidates = extractVisibleClaimCandidates(html, "site/test.html");
    const facts = candidates.flatMap((candidate) => candidate.candidateFacts);
    expect(facts.filter((fact) => fact.value === "OpenAI")).toHaveLength(3);
    expect(facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ candidateClass: "currency", value: "$12.99" }),
      expect.objectContaining({ candidateClass: "percent", value: "35%" }),
      expect.objectContaining({ candidateClass: "duration", value: "2 months" }),
      expect.objectContaining({ candidateClass: "categorical-product-claim", value: "Read-only" }),
      expect.objectContaining({ candidateClass: "categorical-product-claim", value: "Cancel anytime" }),
    ]));
    expect(facts.some((fact) => ["2026", "120", "80", "99"].includes(fact.value))).toBe(false);
  });

  it("atomizes same-class values and duplicate occurrences instead of class-level coverage", () => {
    const facts = extractCandidateFacts(
      "$12.99/month or $249.99 lifetime; 35% for 2 months then 60%; OpenAI and OpenAI",
    );
    expect(facts.filter((fact) => fact.candidateClass === "currency").map((fact) => fact.value).sort())
      .toEqual(["$12.99", "$249.99"]);
    expect(facts.filter((fact) => fact.candidateClass === "percent").map((fact) => fact.value).sort())
      .toEqual(["35%", "60%"]);
    expect(facts.filter((fact) => fact.value === "OpenAI").map((fact) => fact.occurrence))
      .toEqual([0, 1]);
  });

  it("discovers all canonical pages and rejects local mirror drift structurally", () => {
    const discovered = discoverCanonicalHtmlPages(ROOT);
    expect(discovered.errors).toEqual([]);
    expect(discovered.pages).toHaveLength(18);
    expect(discovered.mirrorPairCount).toBe(15);
  });

  it("rejects credentialed, local, IP, nonstandard-port, and fragmented source URLs", () => {
    expect(isValidPublicHttpsUrl("https://www.ynab.com/pricing")).toBe(true);
    for (const value of [
      "https://user:password@www.ynab.com/pricing",
      "https://127.0.0.1/source",
      "https://issuer.local/source",
      "https://issuer.example/source",
      "https://www.ynab.com:8443/pricing",
      "https://www.ynab.com/pricing#annual",
    ]) {
      expect(isValidPublicHttpsUrl(value)).toBe(false);
    }
  });
});

describe("published factual claim fail-closed audit", () => {
  it("covers every exact atom while typed evidence gaps force runtime currentness false", () => {
    const result = audit(base);
    expect(result).toMatchObject({
      ok: true,
      runtimeCurrentnessEligible: false,
      metrics: {
        appStoreClaimCount: 5,
        blockerCount: 4,
        canonicalPageCount: 18,
        competitorClaimCount: 266,
        mirrorPairCount: 15,
        productClaimCount: 799,
      },
    });
    expect(result.metrics.candidateFactCount).toBe(1065);
    expect(result.blockers.map((row) => row.reasonCode)).toEqual([
      "DELIVERY_PARITY_MISSING",
      "DELIVERY_PARITY_MISSING",
      "MISSING_AUTHENTICATED_STOREFRONT_RECEIPT",
      "MISSING_WATCHER_REGISTRATION",
    ]);
    expect(result.coverageUnits[PRODUCT_CLAIMS_SURFACE_ID]).toMatchObject({
      coverageUnitCount: 804,
      coverageUnitHash: "dace41c069e4412c8df4a2905db4231c2b5b275dce8fa2b9e67b565113859593",
    });
    expect(result.coverageUnits[COMPETITOR_CLAIMS_SURFACE_ID]).toMatchObject({
      coverageUnitCount: 266,
      coverageUnitHash: "6bf101c4a11417a8b0139b4e962d1a70c2f989369015eebf37939dee101b19c7",
    });
    expect(base.artifacts.competitorClaims).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          watcherBinding: expect.objectContaining({ status: "missing-registration" }),
          observedAt: null,
          effectiveFrom: null,
          expiresAt: null,
          status: "evidence-debt",
        }),
      ]),
    );
  });

  it("fails when a newly rendered product or competitor fact lacks an exact row", () => {
    const missingProduct = mutateShard(base, () => true, ({ collection, index }) => {
      collection.splice(index, 1);
    });
    expect(audit(missingProduct).errors).toEqual(expect.arrayContaining([
      expect.stringContaining("Unregistered published claim candidate"),
    ]));

    const missingCompetitor = mutateShard(
      base,
      (row) => row.surfaceId === COMPETITOR_CLAIMS_SURFACE_ID,
      ({ collection, index }) => collection.splice(index, 1),
    );
    expect(audit(missingCompetitor).errors).toEqual(expect.arrayContaining([
      expect.stringContaining("Unregistered published claim candidate"),
    ]));
  });

  it("fails fabricated canonical values and locator drift against current source bytes", () => {
    const fabricated = mutateShard(
      base,
      (row) => row.surfaceId === PRODUCT_CLAIMS_SURFACE_ID,
      ({ row }) => { row.canonicalValueHash = "f".repeat(64); },
    );
    expect(audit(fabricated).errors).toEqual(expect.arrayContaining([
      expect.stringContaining("canonicalValueHash must hash the actually resolved canonical value"),
    ]));

    const locatorDrift = mutateShard(
      base,
      (row) => row.surfaceId === PRODUCT_CLAIMS_SURFACE_ID,
      ({ row }) => { row.locator.textHash = "e".repeat(64); },
    );
    expect(audit(locatorDrift).errors).toEqual(expect.arrayContaining([
      expect.stringContaining("locator does not match current rendered text"),
    ]));
  });

  it("never labels an unregistered competitor claim current or fabricates lifecycle dates", () => {
    const laundered = mutateShard(
      base,
      (row) => row.surfaceId === COMPETITOR_CLAIMS_SURFACE_ID,
      ({ row }) => {
        row.observedAt = AS_OF;
        row.effectiveFrom = AS_OF;
        row.expiresAt = "2026-08-01";
        row.status = "current";
      },
    );
    expect(audit(laundered).errors).toEqual(expect.arrayContaining([
      expect.stringContaining("status must be evidence-debt while watcher registration is missing"),
      expect.stringContaining("observedAt must be null while watcher registration is missing"),
      expect.stringContaining("effectiveFrom must be null while watcher registration is missing"),
      expect.stringContaining("expiresAt must be null while watcher registration is missing"),
    ]));
  });

  it("rejects high-risk exemptions and requires every typed blocker exactly", () => {
    const exempted = mutateShard(
      base,
      (row) => HIGH_RISK_CLASSES.has(row.candidateFact?.candidateClass),
      ({ collection, index, row }) => {
        collection.splice(index, 1);
        exemptedPlaceholder = row;
      },
    );
    exempted.artifacts.manifest.exemptions.push({
      exemptionId: "exemption:unsafe-high-risk",
      surfaceId: exemptedPlaceholder.surfaceId,
      renderedPath: exemptedPlaceholder.renderedPath,
      mirrorPaths: exemptedPlaceholder.mirrorPaths,
      locator: exemptedPlaceholder.locator,
      candidateFact: exemptedPlaceholder.candidateFact,
      reasonCode: "EDITORIAL_COMPARISON_OPINION",
      rationale: "Attack fixture attempts to hide a maintained high-risk published fact.",
      owner: "catalog-control-owner",
      approvedAt: AS_OF,
      expiresAt: "2026-08-01",
      deliveryProof: exemptedPlaceholder.deliveryProof,
    });
    expect(audit(exempted).errors).toEqual(expect.arrayContaining([
      expect.stringContaining("cannot exempt a high-risk candidate class"),
    ]));

    const missingWatcherBlocker = {
      ...base,
      artifacts: {
        ...base.artifacts,
        manifest: {
          ...base.artifacts.manifest,
          blockers: base.artifacts.manifest.blockers.filter(
            (row) => row.reasonCode !== "MISSING_WATCHER_REGISTRATION",
          ),
        },
      },
    };
    expect(audit(missingWatcherBlocker).errors).toEqual(expect.arrayContaining([
      expect.stringContaining("manifest.blockers drifted from the canonical generated value"),
    ]));
  });

  it("turns an expired production receipt into DELIVERY_PARITY_STALE debt", () => {
    const pageInventory = base.artifacts.manifest.pageInventory;
    const staleProof = {
      schemaVersion: 1,
      deliveryTarget: "pages",
      baseUrl: "https://catalystcash.app",
      status: "stale-production-receipt",
      capturedAt: "2026-07-01",
      expiresAt: "2026-07-02",
      pages: pageInventory.map((page) => ({
        canonicalPath: page.canonicalPath,
        url: "https://catalystcash.app" +
          (page.canonicalPath === "site/index.html" ? "/" : page.canonicalPath.slice("site".length)),
        httpStatus: 200,
        contentSha256: page.sha256,
        repoSha256: page.sha256,
        byteParity: true,
      })),
    };
    const stale = fixture(staleProof);
    const result = audit(stale);
    expect(result.ok).toBe(true);
    expect(result.runtimeCurrentnessEligible).toBe(false);
    expect(result.blockers.filter((row) => row.reasonCode === "DELIVERY_PARITY_STALE"))
      .toHaveLength(2);
  });
});
