import { describe, expect, it } from "vitest";

import {
  BRAND_ASSET_ADVISORY,
  BRAND_ASSET_FINDING,
  buildBrandAssetIntegrityReport,
  classifyLoyaltyLogoUrl,
  contrastRatio,
  isValidPathData,
} from "./integrityModel.mjs";

const DREW = { status: "RENDERED", ink: 512 };
const BLANK = { status: "RENDERED", ink: 0 };
const NO_RENDERER = { status: "UNVERIFIED" };
const GOOD_ICON = {
  path: "M12 0L24 24H0Z",
  viewBox: "0 0 24 24",
  fill: "#000000",
  background: "#FFFFFF",
  scale: 0.8,
};
const SERVED = "https://catalystcash.app/img/loyalty-logos/";

function report(overrides = {}) {
  return buildBrandAssetIntegrityReport({
    inventories: overrides.inventories ?? [],
    loyalty: {
      released: [],
      bundledCatalog: [],
      bundledAssets: { entries: [] },
      files: [],
      readAsset: () => null,
      ...overrides.loyalty,
    },
    bundledSvgs: {
      assets: { merchant: {}, institution: {}, issuer: {}, asset: {} },
      readSvg: () => null,
      renderSvg: () => DREW,
      officialIconWins: () => false,
      ...overrides.bundledSvgs,
    },
    officialIcons: { icons: {}, renderSvg: () => DREW, ...overrides.officialIcons },
    domains: overrides.domains ?? {},
    domainMetadata: overrides.domainMetadata ?? {},
  });
}

const codes = (result) => result.findings.map((entry) => entry.code);
const advisories = (result) => result.advisories.map((entry) => entry.code);
const svg = (body, render = DREW) => ({
  bundledSvgs: {
    assets: { merchant: { demo: "demo.svg" }, institution: {}, issuer: {}, asset: {} },
    readSvg: () => body,
    renderSvg: () => render,
    officialIconWins: () => false,
  },
});

describe("an svg fallback has to actually render", () => {
  const CLEAN = '<svg viewBox="0 0 64 64"><path d="M0 0h64v64H0z"/></svg>';

  it("accepts a self-contained svg that draws something", () => {
    const result = report(svg(CLEAN));
    expect(result.findingCount).toBe(0);
    expect(result.integrityFullyVerified).toBe(true);
  });

  it("catches an svg the renderer refuses", () => {
    // A viewBox substring and no http reference used to be enough to pass an
    // unterminated document with invalid path data.
    const result = report(svg('<svg viewBox="0 0 64 64"><path d="totally not path data"',
      { status: "UNRENDERABLE", reason: "XML parse error" }));
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.UNRENDERABLE);
    expect(result.integrityFullyVerified).toBe(false);
  });

  it("catches an svg that parses and paints nothing", () => {
    // A renderer skips path data it cannot read and returns an empty image
    // rather than an error, so "it rendered" is not "it drew".
    expect(codes(report(svg(CLEAN, BLANK)))).toContain(BRAND_ASSET_FINDING.RENDERS_BLANK);
  });

  it("refuses to call an svg verified when nothing rendered it", () => {
    // A missing capability is unresolved, not clean.
    const result = report(svg(CLEAN, NO_RENDERER));
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.RENDER_UNVERIFIED);
    expect(result.integrityFullyVerified).toBe(false);
    expect(result.unverifiedCount).toBe(1);
  });

  it("catches a missing viewBox, an embedded script and an absent file", () => {
    expect(codes(report(svg("<svg><script>x()</script></svg>")))).toEqual(expect.arrayContaining([
      BRAND_ASSET_FINDING.NO_VIEW_BOX,
      BRAND_ASSET_FINDING.EMBEDDED_SCRIPT,
    ]));
    expect(codes(report({ bundledSvgs: { ...svg(CLEAN).bundledSvgs, readSvg: () => null } })))
      .toContain(BRAND_ASSET_FINDING.MISSING_FILE);
  });
});

describe("a fallback may not depend on anything beside itself", () => {
  it("catches a relative file dependency", () => {
    // The bundle carries the SVG and nothing next to it, so `missing.png` is
    // not a resource this can reach — and it used to pass entirely.
    const result = report(svg('<svg viewBox="0 0 64 64"><image href="missing.png"/></svg>'));
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.UNRESOLVED_LOCAL_REFERENCE);
  });

  it("catches a rooted path and a css dependency", () => {
    for (const body of [
      '<svg viewBox="0 0 64 64"><image href="/img/x.png"/></svg>',
      '<svg viewBox="0 0 64 64"><rect style="fill:url(../paint.svg#g)"/></svg>',
    ]) {
      expect(codes(report(svg(body)))).toContain(BRAND_ASSET_FINDING.UNRESOLVED_LOCAL_REFERENCE);
    }
  });

  it("catches an absolute and a protocol-relative reference", () => {
    for (const reference of ["https://cdn.test/x.png", "//cdn.test/x.png"]) {
      expect(codes(report(svg(`<svg viewBox="0 0 64 64"><image href="${reference}"/></svg>`))))
        .toContain(BRAND_ASSET_FINDING.EXTERNAL_REFERENCE);
    }
  });

  it("allows an in-document fragment and an embedded data uri", () => {
    const body = '<svg viewBox="0 0 64 64"><use href="#glyph"/>'
      + '<image href="data:image/png;base64,AAAA"/><rect style="fill:url(#grad)"/></svg>';
    expect(report(svg(body)).findingCount).toBe(0);
  });
});

describe("loyalty logos are checked whatever they are named", () => {
  const decoded = { hash: "aaaaaaaaaaaa", decode: "DECODED" };

  it("checks presence and decode for a mutable name, not just its naming", () => {
    // The mutable name used to short-circuit the whole check, so a missing file
    // produced one advisory and a clean audit.
    const result = report({
      loyalty: {
        released: [{ id: "demo", logoUrl: `${SERVED}demo.webp` }],
        readAsset: () => null,
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.MISSING_FILE);
    expect(advisories(result)).toContain(BRAND_ASSET_ADVISORY.MUTABLE_ASSET_URL);
  });

  it("catches corrupt and unverified bytes under a mutable name", () => {
    for (const [decode, code] of [
      ["CORRUPT", BRAND_ASSET_FINDING.UNDECODABLE],
      ["UNVERIFIED", BRAND_ASSET_FINDING.DECODE_UNVERIFIED],
    ]) {
      const result = report({
        loyalty: {
          released: [{ id: "demo", logoUrl: `${SERVED}demo.webp` }],
          readAsset: () => ({ hash: "aaaaaaaaaaaa", decode }),
        },
      });
      expect(codes(result)).toContain(code);
    }
  });

  it("catches a hashed name whose bytes are something else", () => {
    const result = report({
      loyalty: {
        released: [{ id: "demo", logoUrl: `${SERVED}demo.aaaaaaaaaaaa.webp` }],
        readAsset: () => ({ hash: "bbbbbbbbbbbb", decode: "DECODED" }),
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.IDENTITY_MISMATCH);
  });

  it("will not pretend to have checked a url this repository does not serve", () => {
    // A hash-shaped string in a foreign URL proves only that somebody wrote one.
    const result = report({
      loyalty: { released: [{ id: "demo", logoUrl: "https://example.com/logo.aaaaaaaaaaaa.webp" }] },
    });
    expect(codes(result)).toEqual([BRAND_ASSET_FINDING.UNVERIFIABLE_ASSET_ORIGIN]);
    expect(result.integrityFullyVerified).toBe(false);
  });

  it("classifies the three shapes of logo url", () => {
    expect(classifyLoyaltyLogoUrl("/img/loyalty-logos/a.webp")).toEqual({ location: "SITE_RELATIVE", name: "a.webp" });
    expect(classifyLoyaltyLogoUrl(`${SERVED}a.webp`)).toEqual({ location: "SERVED", name: "a.webp" });
    // No traversal, no query, no other path on the same host.
    for (const url of ["/img/loyalty-logos/../x.webp", `${SERVED}a.webp?v=2`, "https://catalystcash.app/other/a.webp"]) {
      expect(classifyLoyaltyLogoUrl(url).location).toBe("UNVERIFIABLE");
    }
  });

  it("flags a site-relative path the bundle does not cover, and not one it does", () => {
    const bundled = [{ id: "demo", logoUrl: "/img/loyalty-logos/demo.webp" }];
    const uncovered = report({ loyalty: { bundledCatalog: bundled, readAsset: () => decoded } });
    expect(codes(uncovered)).toContain(BRAND_ASSET_FINDING.UNSERVED_LOCAL_PATH);

    const covered = report({
      loyalty: {
        bundledCatalog: bundled,
        bundledAssets: { entries: [{ catalogId: "demo", file: "demo.aaaaaaaaaaaa.webp" }] },
        readAsset: () => decoded,
      },
    });
    expect(codes(covered)).not.toContain(BRAND_ASSET_FINDING.UNSERVED_LOCAL_PATH);
  });
});

describe("the files the resolver actually selects", () => {
  it("fails a mapped bundle asset that is missing even though the site alias exists", () => {
    // The site alias and the file the app bundles are different bytes under
    // different names; checking only the alias leaves the shipped one unchecked.
    const result = report({
      loyalty: {
        bundledCatalog: [{ id: "demo", logoUrl: "/img/loyalty-logos/demo.webp" }],
        bundledAssets: { entries: [{ catalogId: "demo", file: "demo.aaaaaaaaaaaa.webp" }] },
        files: ["demo.webp"],
        readAsset: (name) => (name === "demo.webp" ? { hash: "cccccccccccc", decode: "DECODED" } : null),
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.MISSING_FILE);
    expect(result.findings.some((entry) => entry.detail.includes("demo.aaaaaaaaaaaa.webp"))).toBe(true);
  });

  it("fails a mapped bundle asset that is corrupt", () => {
    const result = report({
      loyalty: {
        bundledAssets: { entries: [{ catalogId: "demo", file: "demo.aaaaaaaaaaaa.webp" }] },
        readAsset: () => ({ hash: "aaaaaaaaaaaa", decode: "CORRUPT" }),
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.UNDECODABLE);
  });

  it("checks a bundled entry with no catalog url at all", () => {
    const result = report({
      loyalty: {
        bundledAssets: { entries: [{ catalogId: "orphan", file: "orphan.aaaaaaaaaaaa.webp" }] },
        readAsset: () => null,
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.MISSING_FILE);
  });

  it("refuses an inventory it could not read completely", () => {
    // Silently dropping entries turns an unchecked asset into a clean one.
    const result = report({
      inventories: [{ name: "logo assets", complete: false, reason: "aeroplan: entry uses a spread" }],
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.INVENTORY_UNREADABLE);
    expect(result.integrityFullyVerified).toBe(false);
  });

  it("catches bundled and released bytes disagreeing for the same program", () => {
    const result = report({
      loyalty: {
        released: [{ id: "demo", logoUrl: `${SERVED}demo.aaaaaaaaaaaa.webp` }],
        bundledCatalog: [{ id: "demo", logoUrl: "/img/loyalty-logos/demo.webp" }],
        bundledAssets: { entries: [{ catalogId: "demo", file: "demo.aaaaaaaaaaaa.webp" }] },
        readAsset: (name) => (name === "demo.webp"
          ? { hash: "cccccccccccc", decode: "DECODED" }
          : { hash: "aaaaaaaaaaaa", decode: "DECODED" }),
      },
    });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.BUNDLED_DISAGREES_WITH_RELEASE);
  });

  it("lists unadvertised files as retention candidates, not as a rollback window", () => {
    const result = report({
      loyalty: {
        released: [{ id: "demo", logoUrl: `${SERVED}demo.aaaaaaaaaaaa.webp` }],
        files: ["demo.aaaaaaaaaaaa.webp", "demo.999999999999.webp"],
        readAsset: () => ({ hash: "aaaaaaaaaaaa", decode: "DECODED" }),
      },
    });
    expect(result.families.loyaltyLogos.retentionCandidates).toEqual(["demo.999999999999.webp"]);
    expect(result.findingCount).toBe(0);
    expect(result.notEstablishedHere.join(" ")).toMatch(/retention candidates/);
  });
});

describe("official brand icons", () => {
  it("accepts a well-formed icon that draws", () => {
    expect(report({ officialIcons: { icons: { demo: GOOD_ICON } } }).findingCount).toBe(0);
  });

  it("catches path data no renderer will draw", () => {
    expect(codes(report({ officialIcons: { icons: { demo: { ...GOOD_ICON, path: "totally not path data" } } } })))
      .toContain(BRAND_ASSET_FINDING.ICON_PATH_INVALID);
  });

  it("accepts exponent notation, which a letter-splitting scanner tore in half", () => {
    // `e` is a command letter to a splitter and an exponent to a renderer.
    expect(isValidPathData("M1e1 10 L20 20")).toBe(true);
    expect(isValidPathData("M1E-1 10")).toBe(true);
    expect(isValidPathData("M0 0 1e")).toBe(false);
  });

  it("accepts arc flags written without separators", () => {
    // Three real brand icons write `0 004.613` for two flags and an x. Counting
    // numbers instead of scanning the grammar called all three broken.
    expect(isValidPathData("M0 0a4.59 4.59 0 004.613 4.494 4.717 4.717 0 004.135-2.457")).toBe(true);
    expect(isValidPathData("M0 0a.92.92 0 00-.898-.899")).toBe(true);
    expect(isValidPathData("M0 0a4.59 4.59 0 904.613 4.494")).toBe(false);
    expect(isValidPathData("M0 0 L10")).toBe(false);
    expect(isValidPathData("L10 10")).toBe(false);
  });

  it("catches an icon that parses and still paints nothing", () => {
    expect(codes(report({ officialIcons: { icons: { demo: GOOD_ICON }, renderSvg: () => BLANK } })))
      .toContain(BRAND_ASSET_FINDING.RENDERS_BLANK);
  });

  it("refuses to call an icon verified when nothing rendered it", () => {
    const result = report({ officialIcons: { icons: { demo: GOOD_ICON }, renderSvg: () => NO_RENDERER } });
    expect(codes(result)).toContain(BRAND_ASSET_FINDING.RENDER_UNVERIFIED);
    expect(result.integrityFullyVerified).toBe(false);
  });

  it("catches a malformed viewBox, scale or colour", () => {
    for (const broken of [{ viewBox: "0 0 0 24" }, { scale: 0 }, { scale: 2 }, { fill: "rebeccapurple" }]) {
      expect(codes(report({ officialIcons: { icons: { demo: { ...GOOD_ICON, ...broken } } } })))
        .toContain(BRAND_ASSET_FINDING.ICON_SHAPE_INVALID);
    }
  });

  it("keeps a low contrast ratio as a review signal, not a defect", () => {
    // The applicable criterion depends on the role the mark plays where it is
    // rendered, so this reports and does not fail.
    const result = report({ officialIcons: { icons: { demo: { ...GOOD_ICON, fill: "#4894FE", background: "#EAF5FF" } } } });
    expect(result.findingCount).toBe(0);
    expect(advisories(result)).toContain(BRAND_ASSET_ADVISORY.ICON_CONTRAST_FOR_REVIEW);
    expect(result.families.officialIcons.rows[0].contrast).toBe(2.74);
  });
});

describe("domain-backed marks and the report's own claims", () => {
  it("accepts bare registrable domains and counts them by kind", () => {
    const result = report({
      domains: { merchant: { netflix: "netflix.com" }, institution: {}, issuer: {}, asset: { btc: "bitcoin.org" } },
    });
    expect(result.findingCount).toBe(0);
    expect(result.families.domains.counts).toEqual({ merchant: 1, institution: 0, issuer: 0, asset: 1 });
  });

  it("catches a scheme, a path, an uppercase host and dangling metadata", () => {
    for (const domain of ["https://netflix.com", "netflix.com/logo", "Netflix.com", "netflix."]) {
      expect(codes(report({ domains: { merchant: { netflix: domain } } })))
        .toContain(BRAND_ASSET_FINDING.DOMAIN_SHAPE_INVALID);
    }
    expect(codes(report({
      domains: { merchant: { netflix: "netflix.com" } },
      domainMetadata: { "ghost.example": { needsLightPlate: true } },
    }))).toContain(BRAND_ASSET_FINDING.DANGLING_DOMAIN_METADATA);
  });

  it("keeps advisories out of the findings and counts subjects apart from findings", () => {
    const result = report({ officialIcons: { icons: { demo: { ...GOOD_ICON, viewBox: "0 0 0 0", scale: 3 } } } });
    expect(result.findingCount).toBe(2);
    expect(result.affectedSubjectCount).toBe(1);
    expect(result.advisoryCount).toBe(0);
  });

  it("names what a clean run does not establish", () => {
    const text = report().notEstablishedHere.join(" ");
    expect(text).toMatch(/correct brand/);
    expect(text).toMatch(/licensing/);
    expect(text).toMatch(/shape coverage only/);
  });

  it("computes contrast symmetrically and refuses unreadable colours", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBe(contrastRatio("#FFFFFF", "#000000"));
    expect(contrastRatio("#000000", "not-a-colour")).toBeNull();
  });
});
