import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bindAssetUnits, classifyAssetFile, defaultRasterDecoder } from "./maintenance-asset-bindings.mjs";
import { ASSERTION_PRODUCERS, PRODUCER_STATUS } from "./maintenance-proof-producers.mjs";

// Real files, real hashing, the real decoder, and the real producers. The
// fixtures are copies of assets this repository actually ships, so a raster
// that decodes here is one that decodes in the audit too.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL_WEBP = path.join(REPO, "assets/card-art-raw/marriott-bonvoy-boundless.webp");
const REAL_PNG = path.join(REPO, "assets/loyalty-logo-raw/jetblue-trueblue.png");
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

let root;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "asset-binding-"));
  fs.mkdirSync(path.join(root, "assets"), { recursive: true });
  fs.copyFileSync(REAL_WEBP, path.join(root, "assets/one.webp"));
  fs.copyFileSync(REAL_PNG, path.join(root, "assets/two.png"));
  fs.writeFileSync(path.join(root, "assets/three.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function unit(relativePath, overrides = {}) {
  const absolute = path.join(root, relativePath);
  return {
    id: `cu:${sha256(relativePath).slice(0, 16)}`,
    declaredRole: "ASSET",
    origin: relativePath,
    valueHash: fs.existsSync(absolute) ? sha256(fs.readFileSync(absolute)) : "0".repeat(64),
    ...overrides,
  };
}

function roster(units) {
  return { coverageUnitCount: units.length, coverageUnitIds: units.map((entry) => entry.id) };
}

const defaultUnits = () => [unit("assets/one.webp"), unit("assets/two.png"), unit("assets/three.svg")];

async function bind(units = defaultUnits(), overrides = {}) {
  return bindAssetUnits({ root, surfaceUnits: units, inventory: roster(units), ...overrides });
}

const contextFor = (binding) => ({ target: { surfaceId: "CARD_ART" }, assetBinding: binding });
const availability = (binding) => ASSERTION_PRODUCERS.ASSET_AVAILABILITY(contextFor(binding));
const byteHash = (binding) => ASSERTION_PRODUCERS.ASSET_BYTE_HASH(contextFor(binding));
const dimensions = (binding) => ASSERTION_PRODUCERS.ASSET_DIMENSIONS_WHEN_RASTER(contextFor(binding));

describe("each asset unit binds to the file it actually names", () => {
  it("resolves, hashes and measures every unit, and produces all three assertions", async () => {
    const binding = await bind();

    expect(binding.assetUnitCount).toBe(3);
    expect(binding.fullyBound).toBe(true);
    expect(binding.rasterCount).toBe(2);
    expect(binding.vectorCount).toBe(1);
    for (const record of binding.units) {
      expect(record.present).toBe(true);
      expect(record.measuredHash).toBe(record.declaredHash);
    }
    // Dimensions come from the files themselves, per unit.
    const measured = binding.units.filter((record) => record.kind === "RASTER");
    expect(measured).toHaveLength(2);
    for (const record of measured) {
      expect(record.dimensions.width).toBeGreaterThan(0);
      expect(record.dimensions.height).toBeGreaterThan(0);
    }
    expect(binding.units.find((record) => record.kind === "VECTOR").dimensions).toBeNull();

    expect(availability(binding)).toMatchObject({ status: PRODUCER_STATUS.PRODUCED, verifier: "asset-availability-v1" });
    expect(byteHash(binding)).toMatchObject({ status: PRODUCER_STATUS.PRODUCED, verifier: "asset-byte-hash-v1" });
    const measuredOutcome = dimensions(binding);
    expect(measuredOutcome.status).toBe(PRODUCER_STATUS.PRODUCED);
    expect(measuredOutcome.summary).toMatch(/All 2 raster asset file\(s\) decoded to positive pixel dimensions/);
    expect(measuredOutcome.summary).toMatch(/1 vector unit\(s\) carry no pixel dimension/);
  }, 30_000);

  it("fails availability when a maintained unit's file is gone", async () => {
    fs.rmSync(path.join(root, "assets/two.png"));
    const binding = await bind();

    expect(binding.missing.map((record) => record.origin)).toEqual(["assets/two.png"]);
    expect(binding.fullyBound).toBe(false);
    const outcome = availability(binding);
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/1 of 3 asset unit\(s\) do not resolve/);
    expect(outcome.unmetInputs.paths.join(" ")).toMatch(/assets\/two\.png could not be read \(ENOENT\)/);
    // And the other two are not reported as proved over a set that did not resolve.
    expect(byteHash(binding).status).toBe(PRODUCER_STATUS.FAILED);
    expect(dimensions(binding).status).toBe(PRODUCER_STATUS.FAILED);
  }, 30_000);

  it("fails the byte hash when the file is not the bytes the census recorded", async () => {
    const binding = await bind([
      unit("assets/one.webp"),
      unit("assets/two.png", { valueHash: "f".repeat(64) }),
      unit("assets/three.svg"),
    ]);

    expect(binding.hashMismatches.map((record) => record.origin)).toEqual(["assets/two.png"]);
    const outcome = byteHash(binding);
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/1 of 3 asset file\(s\) do not hash to the value the census recorded/);
    expect(outcome.unmetInputs).toMatchObject({ kind: "ASSET_BYTES_CHANGED", paths: ["assets/two.png"] });
    // Availability and dimensions are about different facts and still hold.
    expect(availability(binding).status).toBe(PRODUCER_STATUS.PRODUCED);
    expect(dimensions(binding).status).toBe(PRODUCER_STATUS.PRODUCED);
  }, 30_000);

  it("fails dimensions on a raster that does not decode", async () => {
    // Truncated to a fragment of a header: still a file, still hashable, no
    // longer an image.
    const corrupt = fs.readFileSync(path.join(root, "assets/one.webp")).subarray(0, 24);
    fs.writeFileSync(path.join(root, "assets/one.webp"), corrupt);
    const binding = await bind();

    expect(binding.undecoded.map((record) => record.origin)).toEqual(["assets/one.webp"]);
    const outcome = dimensions(binding);
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.summary).toMatch(/1 of 2 raster file\(s\) did not yield usable dimensions/);
    // The bytes are still present and still hash to what the roster says.
    expect(availability(binding).status).toBe(PRODUCER_STATUS.PRODUCED);
    expect(byteHash(binding).status).toBe(PRODUCER_STATUS.PRODUCED);
  }, 30_000);

  it("refuses every assertion when the roster is incomplete", async () => {
    const units = defaultUnits();
    const binding = await bindAssetUnits({
      root,
      surfaceUnits: units,
      // The census says there are four units and three were handed over.
      inventory: { coverageUnitCount: 4, coverageUnitIds: units.map((entry) => entry.id) },
    });

    expect(binding.rosterProblems.join(" ")).toMatch(/census counts 4 coverage unit\(s\) and 3 were supplied/);
    for (const outcome of [availability(binding), byteHash(binding), dimensions(binding)]) {
      expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
      expect(outcome.owner).toBe("catalog-asset-integrity");
    }
  }, 30_000);

  it("refuses a unit the census roster does not list", async () => {
    const units = defaultUnits();
    const binding = await bindAssetUnits({
      root,
      surfaceUnits: units,
      inventory: { coverageUnitCount: 3, coverageUnitIds: [units[0].id, units[1].id, "cu:someone-else"] },
    });

    expect(binding.rosterProblems.join(" ")).toMatch(/1 supplied unit\(s\) are not in the census roster/);
    expect(availability(binding).status).toBe(PRODUCER_STATUS.BLOCKED);
  }, 30_000);

  it("refuses an ambiguous mapping rather than picking one", async () => {
    const duplicate = { ...unit("assets/one.webp"), id: "cu:second-claimant" };
    const binding = await bind([unit("assets/one.webp"), duplicate]);

    const outcome = availability(binding);
    expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    expect(outcome.unmetInputs.paths.join(" ")).toMatch(/assets\/one\.webp is also bound by/);
  }, 30_000);

  it("refuses an origin that names a region rather than a file", async () => {
    const binding = await bind([unit("assets/one.webp", { origin: "public/data/catalog.json#/entry" })]);
    expect(availability(binding).unmetInputs.paths.join(" ")).toMatch(/names a region, not a file/);
  });

  it("refuses a format it does not classify", async () => {
    fs.writeFileSync(path.join(root, "assets/four.bin"), Buffer.from([1, 2, 3]));
    const binding = await bind([unit("assets/four.bin")]);

    expect(classifyAssetFile("assets/four.bin").kind).toBe("UNCLASSIFIED");
    expect(availability(binding).unmetInputs.paths.join(" ")).toMatch(/\.bin is not a format this binding classifies/);
  });

  it("treats an empty asset set as unmeasured, not as clean", async () => {
    const binding = await bind([]);
    expect(binding.empty).toBe(true);
    for (const outcome of [availability(binding), byteHash(binding), dimensions(binding)]) {
      expect(outcome.status).toBe(PRODUCER_STATUS.FAILED);
    }
    expect(availability(binding).summary).toMatch(/roster holds no asset unit/);
  });

  it("leaves dimensions unresolved when no decoder is installed", async () => {
    const binding = await bind(defaultUnits(), {
      decoder: { available: false, name: "sharp", reason: "not installed", measure: null },
    });

    const outcome = dimensions(binding);
    expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(outcome.owner).toBe("catalog-asset-integrity");
    expect(outcome.reason).toMatch(/decoder is unavailable/);
    // Not measuring is not the same as measuring nothing wrong.
    expect(availability(binding).status).toBe(PRODUCER_STATUS.PRODUCED);
  }, 30_000);

  it("leaves dimensions unresolved when the roster holds no raster at all", async () => {
    const binding = await bind([unit("assets/three.svg")]);
    const outcome = dimensions(binding);
    expect(outcome.status).toBe(PRODUCER_STATUS.BLOCKED);
    expect(outcome.reason).toMatch(/no raster unit/);
  });

  it("says roster completeness is unknown when no census inventory is supplied", async () => {
    const binding = await bindAssetUnits({ root, surfaceUnits: defaultUnits(), inventory: null });
    expect(binding.rosterProblems.join(" ")).toMatch(/roster completeness is unknown/);
    expect(availability(binding).status).toBe(PRODUCER_STATUS.BLOCKED);
  }, 30_000);

  it("ignores units that are not asset units", async () => {
    const binding = await bind([
      unit("assets/one.webp"),
      { id: "cu:derived", declaredRole: "DERIVED", origin: "public/data/catalog.json", valueHash: "a".repeat(64) },
    ]);
    expect(binding.assetUnitCount).toBe(1);
    expect(availability(binding).status).toBe(PRODUCER_STATUS.PRODUCED);
  }, 30_000);

  it("offers a real decoder in this environment", async () => {
    const decoder = await defaultRasterDecoder();
    expect(decoder.available).toBe(true);
    const measured = await decoder.measure(path.join(root, "assets/two.png"));
    expect(measured.width).toBeGreaterThan(0);
    expect(measured.height).toBeGreaterThan(0);
  }, 30_000);
});

describe("what an asset binding still does not establish", () => {
  it("leaves identity and source approval to their own owner", () => {
    for (const assertion of ["ASSET_IDENTITY", "ASSET_SOURCE_APPROVAL"]) {
      const outcome = ASSERTION_PRODUCERS[assertion]({ target: { surfaceId: "CARD_ART" } });
      expect(outcome.status, assertion).toBe(PRODUCER_STATUS.BLOCKED);
      expect(outcome.owner, assertion).toBe("catalog-asset-approver");
    }
  });
});

describe("exact asset acceptance", () => {
  it("rejects a duplicated census id replacing another unit", async () => {
    const original = defaultUnits();
    const changed = original.map((entry) => ({ ...entry }));
    changed[1].id = changed[0].id;
    const binding = await bind(changed, { inventory: roster(original) });
    expect(availability(binding).status).not.toBe(PRODUCER_STATUS.PRODUCED);
  });

  it("rejects a raster with a valid header but truncated pixel data", async () => {
    const file = path.join(root, "assets/two.png");
    fs.writeFileSync(file, fs.readFileSync(file).subarray(0, 100));
    const binding = await bind();
    expect(dimensions(binding).status).not.toBe(PRODUCER_STATUS.PRODUCED);
  });
});
