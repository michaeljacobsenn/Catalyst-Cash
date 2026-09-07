import { describe, expect, it } from "vitest";

import {
  BRAND_ASSET_FINDING,
  buildBrandAssetIntegrityReport,
  contrastRatio,
} from "./integrityModel.mjs";

const GOOD_ICON = {
  source: "simple-icons",
  title: "Demo",
  path: "M12 0L24 24H0Z",
  viewBox: "0 0 24 24",
  fill: "#000000",
  background: "#FFFFFF",
  scale: 0.8,
};

function report(overrides = {}) {
  return buildBrandAssetIntegrityReport({
    loyalty: {
      released: [],
      bundled: [],
      files: [],
      readAsset: () => null,
      bundledAssetIds: new Set(),
      ...overrides.loyalty,
    },
    bundledSvgs: {
      assets: { merchant: {}, institution: {}, issuer: {}, asset: {} },
      readSvg: () => null,
      officialIconWins: () => false,
      ...overrides.bundledSvgs,
    },
    officialIcons: overrides.officialIcons ?? {},
    domains: overrides.domains ?? {},
    domainMetadata: overrides.domainMetadata ?? {},
  });
}

const codes = (result) => result.findings.map((entry) => entry.code);

describe("loyalty logo identity", () => {
  const HEALTHY = {
    released: [{ id: "demo", logoUrl: "https://catalystcash.app/img/loyalty-logos/demo.aaaaaaaaaaaa.webp" }],
    files: ["demo.aaaaaaaaaaaa.webp"],
    readAsset: () => ({ hash: "aaaaaaaaaaaa", decode: "DECODED", width: 96, height: 96 }),
  };

  it("accepts a hashed logo whose bytes match its name and decode", () => {
    const result = report({ loyalty: HEALTHY });
    expect(result.findingCount).toBe(0);
    expect(result.integrityFullyVerified).toBe(true);
  });

  it("catches a logo served under a hash it does not have", () => {
    // The name is the claim and the bytes are the evidence. Caches treat these
    // URLs as immutable, so wrong bytes stay wrong forever.
    const result = report({ loyalty: { ...HEALTHY, readAsset: () => ({ hash: "bbbbbbbbbbbb", decode: "DECODED" }) } });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.IDENTITY_MISMATCH);
  });

  it("catches an advertised logo that is absent", () => {
    const result = report({ loyalty: { ...HEALTHY, readAsset: () => null } });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.MISSING_FILE);
  });

  it("refuses to call a logo verified when nothing decoded it", () => {
    const result = report({ loyalty: { ...HEALTHY, readAsset: () => ({ hash: "aaaaaaaaaaaa", decode: "UNVERIFIED" }) } });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.DECODE_UNVERIFIED);
    expect(result.decodeUnverifiedCount).toBe(1);
    expect(result.integrityFullyVerified).toBe(false);
  });

  it("keeps corruption distinct from an unavailable decoder", () => {
    const result = report({ loyalty: { ...HEALTHY, readAsset: () => ({ hash: "aaaaaaaaaaaa", decode: "CORRUPT" }) } });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.UNDECODABLE);
    expect(codes(result)).not.toContain(BRAND_ASSET_FINDING.DECODE_UNVERIFIED);
  });

  it("reports files kept for older clients without proposing their removal", () => {
    const result = report({ loyalty: { ...HEALTHY, files: [...HEALTHY.files, "demo.999999999999.webp"] } });
    expect(result.families.loyaltyLogos.retained).toEqual(["demo.999999999999.webp"]);
    expect(result.findingCount).toBe(0);
  });
});

describe("logos the app itself has to serve", () => {
  const bundledEntry = { id: "demo", logoUrl: "/img/loyalty-logos/demo.webp" };
  const readAsset = (name) => (name === "demo.webp"
    ? { hash: "cccccccccccc", decode: "DECODED" }
    : { hash: "aaaaaaaaaaaa", decode: "DECODED" });

  it("flags a bundled logo path that is not content-addressed", () => {
    const result = report({
      loyalty: { bundled: [bundledEntry], files: ["demo.webp"], readAsset, bundledAssetIds: new Set(["demo"]) },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.MUTABLE_ASSET_URL);
  });

  it("flags a site-relative path the app bundles no image for", () => {
    // The marketing site serves /img/loyalty-logos; the app does not. With
    // nothing in the bundle to fall back to, the request cannot be answered.
    const result = report({
      loyalty: { bundled: [bundledEntry], files: ["demo.webp"], readAsset, bundledAssetIds: new Set() },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.UNSERVED_LOCAL_PATH);
  });

  it("does not flag one the bundle covers", () => {
    const result = report({
      loyalty: { bundled: [bundledEntry], files: ["demo.webp"], readAsset, bundledAssetIds: new Set(["demo"]) },
    });
    expect(codes(result)).not.toContain(BRAND_ASSET_FINDING.UNSERVED_LOCAL_PATH);
  });

  it("catches bundled and released bytes disagreeing for the same program", () => {
    // Offline and online users are shown the same program; different bytes mean
    // they are shown different marks for it.
    const result = report({
      loyalty: {
        released: [{ id: "demo", logoUrl: "https://catalystcash.app/img/loyalty-logos/demo.aaaaaaaaaaaa.webp" }],
        bundled: [bundledEntry],
        files: ["demo.webp", "demo.aaaaaaaaaaaa.webp"],
        readAsset,
        bundledAssetIds: new Set(["demo"]),
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.BUNDLED_DISAGREES_WITH_RELEASE);
  });
});

describe("bundled svg fallbacks", () => {
  const assets = { merchant: { demo: "demo.svg" }, institution: {}, issuer: {}, asset: {} };
  const clean = '<svg viewBox="0 0 64 64"><path d="M0 0h64v64H0z"/></svg>';

  it("accepts a self-contained svg with a viewBox", () => {
    const result = report({ bundledSvgs: { assets, readSvg: () => clean } });
    expect(result.findingCount).toBe(0);
  });

  it("catches a fallback that reaches outside the bundle", () => {
    // A fallback that needs the network is not a fallback.
    const result = report({
      bundledSvgs: { assets, readSvg: () => '<svg viewBox="0 0 64 64"><image href="https://cdn.test/x.png"/></svg>' },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.EXTERNAL_REFERENCE);
  });

  it("catches an embedded script and a missing viewBox", () => {
    const result = report({ bundledSvgs: { assets, readSvg: () => "<svg><script>x()</script></svg>" } });
    expect(codes(result)).toEqual(expect.arrayContaining([
      BRAND_ASSET_FINDING.NO_VIEW_BOX,
      BRAND_ASSET_FINDING.EMBEDDED_SCRIPT,
    ]));
  });

  it("catches a referenced svg that is absent", () => {
    const result = report({ bundledSvgs: { assets, readSvg: () => null } });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.MISSING_FILE);
  });

  it("reports a file every one of its identifiers shadows", () => {
    // BrandMark suppresses the bundled asset whenever an official icon exists,
    // so such a file ships in the bundle and is never drawn.
    const result = report({
      bundledSvgs: {
        assets: { merchant: { demo: "demo.svg", demotv: "demo.svg" }, institution: {}, issuer: {}, asset: {} },
        readSvg: () => clean,
        officialIconWins: () => true,
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.SHADOWED_BUNDLED_ASSET);
  });

  it("does not report one that still has a reachable identifier", () => {
    const result = report({
      bundledSvgs: {
        assets: { merchant: { demo: "demo.svg", demotv: "demo.svg" }, institution: {}, issuer: {}, asset: {} },
        readSvg: () => clean,
        officialIconWins: (_kind, identifier) => identifier === "demo",
      },
    });
    expect(codes(result)).not.toContain(BRAND_ASSET_FINDING.SHADOWED_BUNDLED_ASSET);
    expect(result.families.bundledSvgs.rows[0].reachableIdentifiers).toEqual(["demotv"]);
  });
});

describe("official brand icons", () => {
  it("accepts a well-formed icon with a legible plate", () => {
    expect(report({ officialIcons: { demo: GOOD_ICON } }).findingCount).toBe(0);
  });

  it("catches an icon drawn below the non-text contrast minimum", () => {
    // A brand-accurate colour on a brand-accurate plate can still be a mark
    // nobody can make out.
    const result = report({ officialIcons: { demo: { ...GOOD_ICON, fill: "#4894FE", background: "#EAF5FF" } } });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.ICON_CONTRAST_BELOW_MINIMUM);
    expect(result.families.officialIcons.rows[0].contrast).toBe(2.74);
  });

  it("catches a malformed viewBox, path, scale or colour", () => {
    for (const broken of [
      { viewBox: "0 0 0 24" },
      { path: "not a path" },
      { scale: 0 },
      { scale: 2 },
      { fill: "rebeccapurple" },
    ]) {
      const result = report({ officialIcons: { demo: { ...GOOD_ICON, ...broken } } });
      expect(codes(result)).toContain(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID);
    }
  });
});

describe("domain-backed marks", () => {
  it("accepts bare registrable domains and counts them by kind", () => {
    const result = report({
      domains: { merchant: { netflix: "netflix.com" }, institution: {}, issuer: {}, asset: { btc: "bitcoin.org" } },
    });
    expect(result.findingCount).toBe(0);
    expect(result.families.domains.total).toBe(2);
    expect(result.families.domains.counts).toEqual({ merchant: 1, institution: 0, issuer: 0, asset: 1 });
  });

  it("catches a scheme, a path or an uppercase host", () => {
    for (const domain of ["https://netflix.com", "netflix.com/logo", "Netflix.com", "netflix."]) {
      const result = report({ domains: { merchant: { netflix: domain } } });
      expect(codes(result)).toContain(BRAND_ASSET_FINDING.DOMAIN_SHAPE_INVALID);
    }
  });

  it("catches metadata describing a domain nothing maps to", () => {
    const result = report({
      domains: { merchant: { netflix: "netflix.com" } },
      domainMetadata: { "ghost.example": { needsLightPlate: true } },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.DANGLING_DOMAIN_METADATA);
  });
});

describe("what the report says about itself", () => {
  it("counts affected subjects apart from overlapping findings", () => {
    // One broken subject commonly raises two assertions; reporting the finding
    // count as a count of broken graphics overstates it.
    const result = report({ officialIcons: { demo: { ...GOOD_ICON, viewBox: "0 0 0 0", scale: 3 } } });
    expect(result.findingCount).toBe(2);
    expect(result.affectedSubjectCount).toBe(1);
  });

  it("names what a clean run does not establish", () => {
    const text = report().notEstablishedHere.join(" ");
    expect(text).toMatch(/correct brand/);
    expect(text).toMatch(/licensing/);
    expect(text).toMatch(/loads for any user/);
  });

  it("computes contrast symmetrically and refuses unreadable colours", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBe(contrastRatio("#FFFFFF", "#000000"));
    expect(contrastRatio("#000000", "not-a-colour")).toBeNull();
  });
});
