import fs from "node:fs";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ARTIFACT_PATH } from "./catalog-census-role-migration.mjs";
import { preflightCatalogFloorHistory, reconcileCatalogFloorHistory } from "./catalog-floor-migration-history.mjs";
import { captureCatalogFloorInputs, sealCatalogFloorInputs, verifyCatalogFloorInputs, verifyCatalogFloorCurrentCensus } from "./catalog-floor-input-snapshot.mjs";
import { readWelcomeBonusIdentityLinks, validateExactDerivedListing } from "./catalog-floor-welcome-identity-links.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The reconciler's accepted predecessor remains historical after a new floor is
// ratcheted. Bind that original input to an existing immutable ancestor.
const floorBytes = execFileSync("git", ["show", "6400ec67910604e290b6cacbc119b94c5b235615:catalog/surface-inventory-floors.json"], {
  cwd: ROOT, stdio: ["ignore", "pipe", "ignore"], timeout: 30000, maxBuffer: 16 * 1024 * 1024,
});
const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/catalog-floor-exact-history-policy.json"), "utf8"));
const head = JSON.parse(fs.readFileSync(path.join(ROOT, DEFAULT_ARTIFACT_PATH), "utf8"));
const temporary = [];
afterEach(() => { for (const root of temporary.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function preflight(overrides = {}) {
  return preflightCatalogFloorHistory({ root: ROOT, artifact: head, baselineRawBytes: floorBytes, ...overrides });
}

function tamperedRoot(relative, mutate) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-floor-preflight-test-"));
  temporary.push(root);
  fs.mkdirSync(path.join(root, "catalog"));
  for (const name of fs.readdirSync(path.join(ROOT, "catalog")).filter(name => name.startsWith("census-role-migration-"))) {
    fs.copyFileSync(path.join(ROOT, "catalog", name), path.join(root, "catalog", name));
  }
  const absolute = path.join(root, relative);
  fs.writeFileSync(absolute, mutate(fs.readFileSync(absolute, "utf8")));
  return root;
}

describe("exact historical floor interval preflight", () => {
  it("binds the authentic fifteen-link interval and separate twelve-plus-thirty-one entity dispositions", () => {
    const result = preflight();
    expect(crypto.createHash("sha256").update(floorBytes).digest("hex")).toBe(policy.floor.rawSha256);
    expect(result.ok).toBe(true);
    const historical = result.entries.slice(0, 15);
    expect(historical).toHaveLength(15);
    expect(historical.slice(-3).map(({ artifact }) => artifact.migrationId)).toEqual([
      "catalog-census-role-migration-v50.1",
      "catalog-census-role-migration-v51.1",
      "catalog-census-role-migration-v52.1",
    ]);
    expect(result.entries.slice(15).map(({ artifact }) => artifact.migrationId)).toEqual([
      "catalog-census-role-migration-v53.1",
      "catalog-census-role-migration-v54.1",
    ]);
    expect(result.retiredBaselinePolicy.listings).toHaveLength(31);
    expect(result.policy.listings).toHaveLength(12);
    expect(result.entries[0].artifact.targetSnapshot.inventoryHash).toBe(policy.floor.acceptedInventoryHash);
  });

  it.each(["acceptedInventoryHash", "acceptedRoleBindingHash", "acceptedCoverageUnitCount", "acceptedFactUnitCount"])(
    "rejects changed floor %s before historical execution", field => {
      const baseline = JSON.parse(floorBytes.toString("utf8"));
      baseline[field] = typeof baseline[field] === "number" ? baseline[field] + 1 : "0".repeat(64);
      expect(preflight({ baselineRawBytes: Buffer.from(JSON.stringify(baseline)) }).errors.join()).toContain("HISTORY_FLOOR_PREDECESSOR_MISMATCH");
    }
  );

  it("rejects equal semantic floor data with different raw bytes", () => {
    expect(preflight({ baselineRawBytes: Buffer.concat([floorBytes, Buffer.from(" ")]) }).ok).toBe(false);
  });

  it("requires the exact baseline instead of selecting by count alone", () => {
    expect(preflight({ baselineRawBytes: null }).ok).toBe(false);
  });

  it("rejects caller-supplied head authority and chain-policy overrides", () => {
    const changed = structuredClone(head);
    changed.migrationId = "unregistered";
    expect(preflight({ artifact: changed }).errors.join()).toContain("HISTORY_HEAD_NOT_COMMITTED");
    expect(preflight({ chainPolicy: {} }).errors.join()).toContain("OVERRIDE_FORBIDDEN");
  });

  it("rejects raw-byte tamper even if parsed predecessor data is unchanged", () => {
    const root = tamperedRoot("catalog/census-role-migration-v39.1.json", text => text + " ");
    expect(preflight({ root }).errors.join()).toContain("HISTORY_INTERVAL_ARTIFACT_PIN_MISMATCH");
  });

  it("rejects a missing interval link", () => {
    const root = tamperedRoot("catalog/census-role-migration-v40.1.json", () => "{}");
    fs.rmSync(path.join(root, "catalog/census-role-migration-v40.1.json"));
    expect(preflight({ root }).ok).toBe(false);
  });

  it("rejects changed predecessor linkage and immutable canonical contents", () => {
    const root = tamperedRoot("catalog/census-role-migration-v43.1.json", text => {
      const artifact = JSON.parse(text);
      artifact.predecessorAttestation.rawSha256 = "0".repeat(64);
      return JSON.stringify(artifact);
    });
    expect(preflight({ root }).ok).toBe(false);
  });
});

function readFixture(text) {
  return readWelcomeBonusIdentityLinks(relative => {
    if (relative !== "src/modules/publicWelcomeBonusCatalog.js") throw new Error("UNEXPECTED_IMPORT");
    return Buffer.from(text);
  });
}

describe("literal welcome replacement identities", () => {
  it("reads the full current composed roster without date filtering", () => {
    const result = readWelcomeBonusIdentityLinks(relative => fs.readFileSync(path.join(ROOT, relative)));
    for (const listing of policy.listings) {
      expect(result.rows.filter(row => row.supersedesId === listing.recordId).map(row => row.id)).toEqual([listing.successorId]);
      expect(result.rows.some(row => row.id === listing.recordId)).toBe(false);
      expect(result.retiredIds).toContain(listing.recordId);
    }
    expect(result.files.size).toBe(4);
  });

  it.each([
    'const BUNDLED_PUBLIC_WELCOME_BONUSES = [{id:"one"},{id:"one"}]; const RETIRED_PUBLIC_WELCOME_BONUS_IDS=Object.freeze([]);',
    'const BUNDLED_PUBLIC_WELCOME_BONUSES = [{id:"one",id:"two"}]; const RETIRED_PUBLIC_WELCOME_BONUS_IDS=Object.freeze([]);',
    'const BUNDLED_PUBLIC_WELCOME_BONUSES = [{id:"one",supersedesId:dynamic}]; const RETIRED_PUBLIC_WELCOME_BONUS_IDS=Object.freeze([]);',
    'const BUNDLED_PUBLIC_WELCOME_BONUSES = [{...dynamic,id:"one"}]; const RETIRED_PUBLIC_WELCOME_BONUS_IDS=Object.freeze([]);',
    'const BUNDLED_PUBLIC_WELCOME_BONUSES = getRows(); const RETIRED_PUBLIC_WELCOME_BONUS_IDS=Object.freeze([]);',
    'const BUNDLED_PUBLIC_WELCOME_BONUSES = [...unknown]; const RETIRED_PUBLIC_WELCOME_BONUS_IDS=Object.freeze([]);',
    'const BUNDLED_PUBLIC_WELCOME_BONUSES = [{id:"one"}]; const RETIRED_PUBLIC_WELCOME_BONUS_IDS=Object.freeze(["old","old"]);',
  ])("refuses unsupported or ambiguous literal inputs", text => {
    expect(() => readFixture(text)).toThrow();
  });
});

const listing = policy.listings[0];
const artifact = JSON.parse(fs.readFileSync(path.join(ROOT, listing.artifactPath), "utf8"));

function syntheticSummary({ present = false, role = "DERIVED", successor = true } = {}) {
  return { surfaces: [{
    id: listing.surfaceId,
    inventoryMetric: {
      signals: [{ signal: listing.signal, coverageRole: role, origins: [{
        origin: listing.origin, entityIds: present ? [listing.entityPath] : [],
      }] }],
      coverageUnits: successor ? [{
        role: "CANONICAL_FACT", signal: "table:" + listing.origin + "#BUNDLED_PUBLIC_WELCOME_BONUSES",
        origin: listing.origin, entityPath: "$/@id=" + listing.successorId,
      }] : [],
    },
  }] };
}

function listingEvidence() {
  const links = { rows: [{ id: listing.successorId, supersedesId: listing.recordId, origin: listing.origin }], retiredIds: [listing.recordId] };
  return {
    listing, artifact, sourceSummary: syntheticSummary({ present: true }),
    targetSummary: syntheticSummary(), currentSummary: syntheticSummary(),
    targetLinks: structuredClone(links), currentLinks: structuredClone(links),
  };
}

describe("entity-only derived listing proof", () => {
  it("requires an already-adopted same-record tombstone and unique linked canonical successor", () => {
    expect(validateExactDerivedListing(listingEvidence())).toEqual([]);
  });

  it.each(["sourceSummary", "targetSummary", "currentSummary"])("refuses non-derived %s origins", field => {
    const evidence = listingEvidence();
    evidence[field] = syntheticSummary({ present: field === "sourceSummary", role: "CANONICAL_FACT" });
    expect(validateExactDerivedListing(evidence)).toContain("LISTING_DERIVED_ORIGIN_REQUIRED");
  });

  it("refuses a missing authentic source listing or any still-present target listing", () => {
    expect(validateExactDerivedListing({ ...listingEvidence(), sourceSummary: syntheticSummary() })).toContain("LISTING_SOURCE_ABSENT");
    expect(validateExactDerivedListing({ ...listingEvidence(), targetSummary: syntheticSummary({ present: true }) })).toContain("LISTING_STILL_PRESENT");
    expect(validateExactDerivedListing({ ...listingEvidence(), currentSummary: syntheticSummary({ present: true }) })).toContain("LISTING_STILL_PRESENT");
  });

  it("refuses another path, id or origin instead of a broad derived exemption", () => {
    for (const field of ["entityPath", "recordId", "origin"]) {
      const evidence = listingEvidence();
      evidence.listing = { ...listing, [field]: listing[field] + "-unrelated" };
      expect(validateExactDerivedListing(evidence).length).toBeGreaterThan(0);
    }
  });

  it("refuses fact retirement without its original canonical tombstone mapping", () => {
    const changed = structuredClone(artifact);
    changed.identityMappings = changed.identityMappings.filter(mapping => mapping.source.entityPath !== "$/@id=" + listing.recordId);
    expect(validateExactDerivedListing({ ...listingEvidence(), artifact: changed })).toContain("LISTING_ADOPTED_REPLACEMENT_REQUIRED");
  });

  it("refuses an unadopted successor addition", () => {
    const changed = structuredClone(artifact);
    changed.additions = changed.additions.filter(addition => addition.target.entityPath !== "$/@id=" + listing.successorId);
    expect(validateExactDerivedListing({ ...listingEvidence(), artifact: changed })).toContain("LISTING_ADOPTED_REPLACEMENT_REQUIRED");
  });

  it.each(["targetLinks", "currentLinks"])("refuses missing, ambiguous, still-active or unlinked %s records", field => {
    for (const mutate of [
      links => { links.retiredIds = []; },
      links => { links.rows.push({ id: "another", supersedesId: listing.recordId }); },
      links => { links.rows.push({ id: listing.recordId, supersedesId: null }); },
      links => { links.rows[0].supersedesId = "another-old-id"; },
    ]) {
      const evidence = listingEvidence();
      mutate(evidence[field]);
      expect(validateExactDerivedListing(evidence)).toContain("LISTING_CURRENT_AND_HISTORICAL_SUCCESSOR_REQUIRED");
    }
  });

  it("refuses missing current canonical fact coverage for the successor", () => {
    expect(validateExactDerivedListing({ ...listingEvidence(), currentSummary: syntheticSummary({ successor: false }) }))
      .toContain("LISTING_CURRENT_AND_HISTORICAL_SUCCESSOR_REQUIRED");
  });
});

function physicalInputFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-floor-physical-input-test-"));
  temporary.push(root);
  execFileSync("git", ["init", "--quiet", root]);
  fs.mkdirSync(path.join(root, "catalog"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, ".gitignore"), "node_modules\n");
  fs.writeFileSync(path.join(root, "package.json"), '{"private":true}\n');
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(root, "node_modules"), "dir");
  const factBytes = Buffer.from("export const NON_WELCOME_FACT = 1;\n");
  fs.writeFileSync(path.join(root, "src/nonwelcome.js"), factBytes);
  const baselineRawBytes = Buffer.from('{"fixture":1}\n');
  fs.writeFileSync(path.join(root, "catalog/surface-inventory-floors.json"), baselineRawBytes);
  fs.writeFileSync(path.join(root, "package-lock.json"), '{"lock":1}\n');
  const summary = { inventoryComponents: [{
    path: "src/nonwelcome.js", sha256: crypto.createHash("sha256").update(factBytes).digest("hex"),
  }] };
  const snapshot = captureCatalogFloorInputs({ root });
  return { root, summary, baselineRawBytes, snapshot };
}

describe("physical current-input boundaries", () => {
  it("binds the actual inputs before sealing the current summary", () => {
    const fixture = physicalInputFixture();
    expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toEqual([]);
    expect(verifyCatalogFloorInputs(fixture.snapshot, { summary: fixture.summary, baseline: { fixture: 1 } })).toEqual([]);
  });

  it("refuses a non-welcome fact changed after discovery but before sealing", () => {
    const fixture = physicalInputFixture();
    fs.writeFileSync(path.join(fixture.root, "src/nonwelcome.js"), "export const NON_WELCOME_FACT = 2;\n");
    expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toContain("FLOOR_PHYSICAL_INPUT_DRIFT");
  });

  it.each(["src/nonwelcome.js", "package-lock.json", "catalog/surface-inventory-floors.json"])(
    "invalidates authorization on physical %s drift after sealing", relative => {
      const fixture = physicalInputFixture();
      expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toEqual([]);
      fs.appendFileSync(path.join(fixture.root, relative), " ");
      expect(verifyCatalogFloorInputs(fixture.snapshot)).toContain("FLOOR_PHYSICAL_INPUT_DRIFT");
      if (relative.startsWith("catalog/")) expect(verifyCatalogFloorInputs(fixture.snapshot)).toContain("FLOOR_BASELINE_BYTES_DRIFT");
    }
  );

  it("invalidates a newly introduced project input", () => {
    const fixture = physicalInputFixture();
    expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toEqual([]);
    fs.writeFileSync(path.join(fixture.root, "src/newfact.js"), "export const NEW_FACT = 3;\n");
    expect(verifyCatalogFloorInputs(fixture.snapshot)).toContain("FLOOR_PHYSICAL_INPUT_DRIFT");
  });

  it("rejects mutated summaries, supplied baselines, another root and forged tokens", () => {
    const fixture = physicalInputFixture();
    expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toEqual([]);
    expect(verifyCatalogFloorInputs(fixture.snapshot, { baseline: { fixture: 2 } })).toContain("FLOOR_BASELINE_INPUT_DRIFT");
    expect(verifyCatalogFloorInputs(fixture.snapshot, { root: ROOT })).toContain("FLOOR_INPUT_ROOT_MISMATCH");
    fixture.summary.inventoryComponents[0].sha256 = "0".repeat(64);
    expect(verifyCatalogFloorInputs(fixture.snapshot)).toContain("FLOOR_SUMMARY_INPUT_DRIFT");
    expect(verifyCatalogFloorInputs({})).toEqual(["FLOOR_INPUT_SNAPSHOT_UNVERIFIED"]);
  });

  // Both refusal cases validate the full pinned history before rejecting targets.
  // Hosted Linux measured 16.573s; keep a finite budget for both refusals and
  // the zero-historical-subprocess assertion to complete.
  it("refuses missing or drifted current targets before historical execution", () => {
    const calls = [];
    for (const summary of [null, { inventoryHash: "0".repeat(64) }]) {
      const result = reconcileCatalogFloorHistory({ root: ROOT, artifact: head, baselineRawBytes: floorBytes,
        summary, onSubprocess: call => calls.push(call) });
      expect(result.ok).toBe(false);
    }
    expect(calls).toEqual([]);
  }, 30_000);
});

describe("initial current census provenance", () => {
  it("rejects a caller-sealed historical or partial summary as current census proof", () => {
    const fixture = physicalInputFixture();
    expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toEqual([]);
    expect(verifyCatalogFloorCurrentCensus(fixture.snapshot, fixture)).toEqual(["FLOOR_CURRENT_CENSUS_PROVENANCE_REQUIRED"]);
    expect(verifyCatalogFloorCurrentCensus({}, fixture)).toEqual(["FLOOR_CURRENT_CENSUS_PROVENANCE_REQUIRED"]);
  });

  it("invalidates replacement of the installed TypeScript closure without a project-file change", () => {
    const fixture = physicalInputFixture();
    expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toEqual([]);
    fs.rmSync(path.join(fixture.root, "node_modules"));
    const directory = path.join(fixture.root, "node_modules/typescript");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "package.json"), '{"name":"typescript","version":"0.0.0"}\n');
    expect(verifyCatalogFloorInputs(fixture.snapshot)).toContain("FLOOR_DEPENDENCY_INPUT_DRIFT");
  });
});

describe("physical discovery membership and file kind", () => {
  it.each(["src/modules/extraCatalog 2.js", "src/extraPolicy 2.js", "scripts/tmp/sources.json"])(
    "invalidates ignored but physically scanned input %s", relative => {
      const fixture = physicalInputFixture();
      fs.appendFileSync(path.join(fixture.root, ".gitignore"), "* [2-9].*\nscripts/tmp/\n");
      const snapshot = captureCatalogFloorInputs({ root: fixture.root });
      expect(sealCatalogFloorInputs(snapshot, fixture)).toEqual([]);
      const absolute = path.join(fixture.root, relative);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      fs.writeFileSync(absolute, relative.endsWith(".json") ? '{"catalog":[]}\n' : "export const EXTRA_CATALOG = [];\n");
      execFileSync("git", ["check-ignore", "--quiet", relative], { cwd: fixture.root });
      expect(verifyCatalogFloorInputs(snapshot)).toContain("FLOOR_PHYSICAL_INPUT_DRIFT");
    }
  );

  it.each(["scripts/asc_update.js", "scripts/asc_privacy_audit.js"])(
    "invalidates an ignored semantic extra source introduced at %s", relative => {
      const fixture = physicalInputFixture();
      fs.appendFileSync(path.join(fixture.root, ".gitignore"), relative + "\n");
      const snapshot = captureCatalogFloorInputs({ root: fixture.root });
      expect(sealCatalogFloorInputs(snapshot, fixture)).toEqual([]);
      fs.mkdirSync(path.join(fixture.root, "scripts"), { recursive: true });
      fs.writeFileSync(path.join(fixture.root, relative), "export const EXTRA_POLICY = 1;\n");
      execFileSync("git", ["check-ignore", "--quiet", relative], { cwd: fixture.root });
      expect(verifyCatalogFloorInputs(snapshot)).toContain("FLOOR_PHYSICAL_INPUT_DRIFT");
    }
  );

  it("invalidates a regular source replaced by a symlink to identical bytes", () => {
    const fixture = physicalInputFixture();
    const external = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-floor-identical-link-target-"));
    temporary.push(external);
    const target = path.join(external, "identical.js");
    const source = path.join(fixture.root, "src/nonwelcome.js");
    fs.copyFileSync(source, target);
    expect(sealCatalogFloorInputs(fixture.snapshot, fixture)).toEqual([]);
    const originalBytes = fs.readFileSync(source);
    fs.rmSync(source);
    fs.symlinkSync(target, source);
    expect(fs.readFileSync(source)).toEqual(originalBytes);
    expect(verifyCatalogFloorInputs(fixture.snapshot)).toEqual(["FLOOR_INPUT_RECHECK_FAILED"]);
  });
});

describe("discovery root link refusal", () => {
  it("refuses an initial source-directory symlink whose external membership cannot be frozen", () => {
    const fixture = physicalInputFixture();
    const external = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-floor-external-modules-"));
    temporary.push(external);
    fs.symlinkSync(external, path.join(fixture.root, "src/modules"), "dir");
    expect(() => captureCatalogFloorInputs({ root: fixture.root })).toThrow(/FLOOR_PHYSICAL_DISCOVERY_SYMLINK_FORBIDDEN/);
  });
});
