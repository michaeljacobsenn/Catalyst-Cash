import { describe, expect, it } from "vitest";

import {
  ASSET_KIND,
  CARD_ART_FINDING,
  buildCardArtIntegrityReport,
  retainedCardArtFiles,
} from "./integrityModel.mjs";

// A landscape card at the sizes the build actually emits.
const STANDARD = { hash: "aaaaaaaaaaaa", decode: "DECODED", width: 480, height: 302 };
const RETINA = { hash: "bbbbbbbbbbbb", decode: "DECODED", width: 960, height: 604 };

function entry(overrides = {}) {
  return {
    slug: "demo-card",
    path: "/img/card-art/demo-card.aaaaaaaaaaaa.webp",
    retinaPath: "/img/card-art/demo-card.bbbbbbbbbbbb@2x.webp",
    bundled: false,
    aspect: 1.589,
    ...overrides,
  };
}

function report(entries, assets, { requiredDestinations = () => ["served"], mirrorEntries = null } = {}) {
  return buildCardArtIntegrityReport({
    entries,
    requiredDestinations,
    readAsset: (destination, name) => assets[`${destination}/${name}`] ?? null,
    mirrorEntries,
  });
}

const HEALTHY_ASSETS = {
  "served/demo-card.aaaaaaaaaaaa.webp": STANDARD,
  "served/demo-card.bbbbbbbbbbbb@2x.webp": RETINA,
};

function codesOf(result) {
  return result.rows.flatMap((row) => row.findings.map((item) => item.code));
}

describe("card art identity", () => {
  it("accepts an entry whose files are present, hash correctly and decode", () => {
    const result = report({ Demo: entry() }, HEALTHY_ASSETS);
    expect(result.okCount).toBe(1);
    expect(result.findingCount).toBe(0);
  });

  it("catches a file served under a hash it does not have", () => {
    // The whole point of a hashed path: the name is the claim and the bytes are
    // the evidence. Downstream caches treat these URLs as immutable, so a file
    // whose bytes changed under a fixed name is served wrongly forever.
    const result = report({ Demo: entry() }, {
      ...HEALTHY_ASSETS,
      "served/demo-card.aaaaaaaaaaaa.webp": { ...STANDARD, hash: "cccccccccccc" },
    });
    expect(codesOf(result)).toContain(CARD_ART_FINDING.IDENTITY_MISMATCH);
  });

  it("catches an advertised file that is absent from a destination", () => {
    const result = report({ Demo: entry({ bundled: true }) }, HEALTHY_ASSETS, {
      requiredDestinations: () => ["served", "bundled"],
    });
    const details = result.rows[0].findings.map((item) => item.detail).join(" ");
    expect(codesOf(result)).toContain(CARD_ART_FINDING.MISSING_FILE);
    expect(details).toContain("absent from bundled");
  });

  it("catches a path that does not belong to the entry's slug", () => {
    const result = report({ Demo: entry({ path: "/img/card-art/other-card.aaaaaaaaaaaa.webp" }) }, {
      ...HEALTHY_ASSETS,
      "served/other-card.aaaaaaaaaaaa.webp": STANDARD,
    });
    expect(codesOf(result)).toContain(CARD_ART_FINDING.SLUG_MISMATCH);
  });

  it("rejects a path that is not a hashed card-art name", () => {
    const result = report({ Demo: entry({ path: "/img/card-art/demo-card.webp" }) }, HEALTHY_ASSETS);
    expect(codesOf(result)).toContain(CARD_ART_FINDING.PATH_SHAPE);
  });
});

describe("card art retina claims", () => {
  it("catches a retina path that reuses the standard content hash", () => {
    // Found in the real manifest: 44 entries advertising a @2x asset that is
    // byte-identical to the standard one, so a retina display is told a
    // higher-resolution file exists and is served the same pixels.
    const result = report({ Demo: entry({ retinaPath: "/img/card-art/demo-card.aaaaaaaaaaaa@2x.webp" }) }, {
      ...HEALTHY_ASSETS,
      "served/demo-card.aaaaaaaaaaaa@2x.webp": STANDARD,
    });
    expect(codesOf(result)).toContain(CARD_ART_FINDING.RETINA_REUSES_STANDARD_IDENTITY);
    expect(codesOf(result)).toContain(CARD_ART_FINDING.RETINA_NOT_LARGER);
  });

  it("catches a distinct retina file that is not actually larger", () => {
    const result = report({ Demo: entry() }, {
      ...HEALTHY_ASSETS,
      "served/demo-card.bbbbbbbbbbbb@2x.webp": { ...RETINA, width: 480, height: 302 },
    });
    expect(codesOf(result)).toContain(CARD_ART_FINDING.RETINA_NOT_LARGER);
    expect(codesOf(result)).not.toContain(CARD_ART_FINDING.RETINA_REUSES_STANDARD_IDENTITY);
  });
});

describe("card art dimensions", () => {
  it("accepts the one-pixel rounding a resize introduces", () => {
    // The catalog publishes the source aspect; the delivered file is resized to
    // a fixed long edge with a whole-pixel short edge. 480x302 is 1.589 and the
    // source was 1.587 — a rounding artefact, not a mismatch.
    const result = report({ Demo: entry({ aspect: 1.587 }) }, HEALTHY_ASSETS);
    expect(codesOf(result)).not.toContain(CARD_ART_FINDING.DIMENSIONS_DISAGREE);
  });

  it("scales the tolerance to the image, not to a fixed constant", () => {
    // A 0.005 difference is one pixel of short edge at 302px and two at 604px.
    // Each entry advertises only its standard file, so the two sizes are
    // compared against the same published aspect in isolation.
    const small = report({ Demo: entry({ aspect: 1.584, retinaPath: null }) }, HEALTHY_ASSETS);
    expect(codesOf(small)).not.toContain(CARD_ART_FINDING.DIMENSIONS_DISAGREE);

    const large = report(
      {
        Demo: entry({
          aspect: 1.584,
          retinaPath: null,
          path: "/img/card-art/demo-card.bbbbbbbbbbbb.webp",
        }),
      },
      { "served/demo-card.bbbbbbbbbbbb.webp": RETINA },
    );
    expect(codesOf(large)).toContain(CARD_ART_FINDING.DIMENSIONS_DISAGREE);
  });

  it("catches a genuinely wrong published aspect", () => {
    const result = report({ Demo: entry({ aspect: 0.63 }) }, HEALTHY_ASSETS);
    expect(codesOf(result)).toContain(CARD_ART_FINDING.DIMENSIONS_DISAGREE);
  });

  it("refuses a file that does not decode and does not judge its dimensions", () => {
    const result = report({ Demo: entry() }, {
      ...HEALTHY_ASSETS,
      "served/demo-card.aaaaaaaaaaaa.webp": { hash: "aaaaaaaaaaaa", decode: "CORRUPT", width: null, height: null },
    });
    expect(codesOf(result)).toContain(CARD_ART_FINDING.UNDECODABLE);
    expect(codesOf(result)).not.toContain(CARD_ART_FINDING.DIMENSIONS_DISAGREE);
  });

});

describe("mirrors and the rollback window", () => {
  it("catches a mirrored catalog entry that drifted from the canonical one", () => {
    const result = report({ Demo: entry() }, HEALTHY_ASSETS, {
      mirrorEntries: { Demo: entry({ accent: "#000000" }) },
    });
    expect(codesOf(result)).toContain(CARD_ART_FINDING.MIRROR_DISAGREES);
  });

  it("reports files kept for older clients without proposing their removal", () => {
    // Removing a hashed file an installed client still references is a release
    // failure, so these are listed as retained, never as cleanup.
    const retained = retainedCardArtFiles(
      { Demo: entry() },
      [
        "demo-card.aaaaaaaaaaaa.webp",
        "demo-card.bbbbbbbbbbbb@2x.webp",
        "demo-card.999999999999.webp",
      ],
    );
    expect(retained).toEqual(["demo-card.999999999999.webp"]);
  });
});

describe("required placements come from resolver behaviour", () => {
  it("does not require a local retina file where nothing requests one", () => {
    // resolveEntrySrc returns a single local src and no srcSet for a bundled
    // entry, and fallbackSrc resolves to the same standard path. Requiring a
    // bundled @2x reported a delivery failure no code path can cause.
    const result = report({ Demo: entry({ bundled: true }) }, {
      "bundled/demo-card.aaaaaaaaaaaa.webp": STANDARD,
    }, {
      requiredDestinations: (_entry, kind) => (kind === ASSET_KIND.STANDARD ? ["bundled"] : []),
    });
    expect(result.findingCount).toBe(0);
    expect(result.okCount).toBe(1);
  });

  it("does not judge a retina claim that nothing requests", () => {
    // Same duplicate hash that is a real defect where the file is served, and
    // inert where it is not.
    const duplicate = entry({ retinaPath: "/img/card-art/demo-card.aaaaaaaaaaaa@2x.webp" });
    const served = report({ Demo: duplicate }, {
      ...HEALTHY_ASSETS,
      "served/demo-card.aaaaaaaaaaaa@2x.webp": STANDARD,
    });
    expect(served.findingCount).toBeGreaterThan(0);

    const bundledOnly = report({ Demo: duplicate }, { "bundled/demo-card.aaaaaaaaaaaa.webp": STANDARD }, {
      requiredDestinations: (_entry, kind) => (kind === ASSET_KIND.STANDARD ? ["bundled"] : []),
    });
    expect(bundledOnly.findingCount).toBe(0);
  });

  it("examines every required destination, not just the first", () => {
    // A file that decodes where it is served says nothing about the copy that
    // ships. Taking the first observation and stopping hid the second.
    const result = report({ Demo: entry({ retinaPath: null }) }, {
      "served/demo-card.aaaaaaaaaaaa.webp": STANDARD,
      "bundled/demo-card.aaaaaaaaaaaa.webp": { ...STANDARD, hash: "dddddddddddd" },
    }, { requiredDestinations: () => ["served", "bundled"] });
    const codes = result.rows.flatMap((row) => row.findings.map((item) => item.code));
    expect(codes).toContain(CARD_ART_FINDING.IDENTITY_MISMATCH);
    expect(result.rows[0].placements).toHaveLength(2);
  });
});

describe("an unverified decode is not a pass", () => {
  it("refuses to call integrity verified when nothing decoded it", () => {
    // The section 15 probe: a valid filename and hash with decode UNVERIFIED
    // previously returned okCount 1 and findingCount 0, so a decoder-unavailable
    // environment could certify success.
    const result = report({ Demo: entry() }, {
      "served/demo-card.aaaaaaaaaaaa.webp": { ...STANDARD, decode: "UNVERIFIED" },
      "served/demo-card.bbbbbbbbbbbb@2x.webp": { ...RETINA, decode: "UNVERIFIED" },
    });
    expect(result.integrityFullyVerified).toBe(false);
    expect(result.okCount).toBe(0);
    expect(result.decodeUnverifiedEntryCount).toBe(1);
    const codes = result.rows.flatMap((row) => row.findings.map((item) => item.code));
    expect(codes).toContain(CARD_ART_FINDING.DECODE_UNVERIFIED);
    // Kept distinct from corruption: they are different facts.
    expect(codes).not.toContain(CARD_ART_FINDING.UNDECODABLE);
  });

  it("verifies integrity only when everything decoded", () => {
    const result = report({ Demo: entry() }, HEALTHY_ASSETS);
    expect(result.integrityFullyVerified).toBe(true);
  });

  it("counts affected entries apart from overlapping findings", () => {
    // One broken entry commonly raises two or three assertions; reporting the
    // finding count as a count of broken images overstates it.
    const result = report({ Demo: entry({ retinaPath: "/img/card-art/demo-card.aaaaaaaaaaaa@2x.webp" }) }, {
      ...HEALTHY_ASSETS,
      "served/demo-card.aaaaaaaaaaaa@2x.webp": STANDARD,
    });
    expect(result.affectedEntryCount).toBe(1);
    expect(result.findingCount).toBe(2);
  });

  it("names what a clean report does not establish", () => {
    const result = report({ Demo: entry() }, HEALTHY_ASSETS);
    expect(result.notEstablishedHere.join(" ")).toMatch(/correct card product/);
    expect(result.notEstablishedHere.join(" ")).toMatch(/rollback/);
  });
});
