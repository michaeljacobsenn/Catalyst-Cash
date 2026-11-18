// TEST: a governed release over the pilot's two maintained surfaces, built by the candidate
// runtime's own governed-release fixture and the repository's own release builder, plus the
// production registration base (G2a) laid from it. Shared by the exact-lane anchor helper and the
// vitest registration suites, so both register on the same kind of governed root.
//
// `lifecycle: "production"` gives the two surfaces the production contract's lifecycle fields and
// schema (review g1r-design F4: the fixture's empty lifecycle is not the production state).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { prepareRegistrationBase } from "../freshness-pilot-state-root.mjs";

const PILOT_SURFACES = ["REWARDS_CATALOG", "ROTATING_CATEGORIES"];
let preparedCandidate = null;

/** The candidate runtime: the exact lane's, or one prepared by the production preparation (0.4 s). */
export function candidateRuntimeRoot() {
  if (process.env.OPTION_B_CANDIDATE_ROOT) return path.resolve(process.env.OPTION_B_CANDIDATE_ROOT);
  if (preparedCandidate && fs.existsSync(preparedCandidate)) return preparedCandidate;
  const output = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "governed-candidate-"))), "prepared");
  const result = JSON.parse(execFileSync(process.execPath, ["scripts/freshness-runtime-input.mjs", "prepare", output],
    { cwd: process.cwd(), encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  preparedCandidate = result.candidateRoot;
  return preparedCandidate;
}

function productionLifecycle() {
  const contract = JSON.parse(fs.readFileSync("catalog/surface-contract.json", "utf8"));
  return Object.fromEntries(contract.surfaces.filter((surface) => PILOT_SURFACES.includes(surface.id))
    .map((surface) => [surface.id, { lifecycleFields: surface.lifecycleFields, lifecycleSchema: surface.lifecycleSchema }]));
}

/** Build the governed release bundle and binding for `snapshot` under `root`. */
export async function buildGovernedPilotRelease({ runtime = candidateRuntimeRoot(), root, snapshot, now, lifecycle = "fixture",
  verifiedAt = new Date(Date.now() - 5000).toISOString() }) {
  process.env.CC_REPO = process.cwd();
  let fixtureSource = fs.readFileSync(path.join(runtime, "test/helpers/governed-release-fixture.mjs"), "utf8")
    .replace("index < 41", "index < 2")
    .replace("index === 18", 'index === 0 ? "REWARDS_CATALOG" : index === 1 ? "ROTATING_CATEGORIES" : index === 18')
    // The manifest writer accepts only `YYYY-MM-DD.N` catalog versions (production: "2026-09-08.1").
    .replace('contractVersion: "fixture-v41"', 'contractVersion: "2026-09-08.1"');
  if (lifecycle === "production") {
    const table = JSON.stringify(productionLifecycle());
    const declared = "lifecycleFields: [],\n      signals: [signal],\n      execution,\n      factSchema: null,\n      lifecycleSchema: [],";
    const census = "lifecycleFields: [],\n      lifecycleSchema: [],";
    if (!fixtureSource.includes(declared) || !fixtureSource.includes(census)) throw new Error("governed fixture lifecycle declarations moved");
    fixtureSource = "const PRODUCTION_LIFECYCLE = " + table + ";\n" + fixtureSource
      .replace(declared, "lifecycleFields: PRODUCTION_LIFECYCLE[id]?.lifecycleFields ?? [],\n      signals: [signal],\n      execution,\n      factSchema: null,\n      lifecycleSchema: PRODUCTION_LIFECYCLE[id]?.lifecycleSchema ?? [],")
      .replace(census, "lifecycleFields: PRODUCTION_LIFECYCLE[id]?.lifecycleFields ?? [],\n      lifecycleSchema: PRODUCTION_LIFECYCLE[id]?.lifecycleSchema ?? [],");
  } else if (lifecycle !== "fixture") {
    throw new Error("lifecycle must be fixture or production");
  }
  const factory = await import("data:text/javascript;base64," + Buffer.from(fixtureSource).toString("base64"));
  const { releaseApi, helpers, coverageApi } = await factory.loadReleaseModules();
  const fixture = factory.fixtureDocuments(helpers.sha256Canonical);
  const { surfaceId, record } = factory.migrationRecord({ fixture, roleAwareCoverage: coverageApi.CATALOG_COVERAGE_EXPORT_SCHEMA_VERSION >= 5, now });
  // Record discovery supplies the exact record identity/assertion sources; migration descriptors
  // contain no record proofs and cannot substitute.
  record.sources = [];
  if (lifecycle === "production") {
    // With the production lifecycle fields declared, an unevidenced unit names one debt per expected
    // evidence path, exactly as the production builder's `evidenceDebtUnit` writes it.
    const fields = productionLifecycle()[surfaceId]?.lifecycleFields ?? [];
    record.debt = fields.map((field) => "lifecycle." + field).sort().map((fieldPath) => ({ code: "MISSING_TYPED_EVIDENCE", path: fieldPath,
      reason: "No current receipt-backed evidence proves " + fieldPath + " for this canonical fact unit.", owner: "catalog-control", openedAt: now }));
  }
  const built = await releaseApi.buildCatalogControlReleaseArtifacts({ ...fixture, recordsBySurface: { [surfaceId]: [record] },
    migrationDescriptorCounts: { candidate: 1, mapped: 1, coverageUnits: 1 }, releaseId: "offline-bounded-governed",
    appSnapshotCommit: snapshot, generatedAt: now });
  const bundle = path.join(root, "bundle"), binding = path.join(root, "binding.json");
  releaseApi.writeCatalogControlReleaseAtomically(bundle, built.files);
  const bound = await releaseApi.buildCatalogControlReleaseBindingReceipt(built.files, { verifiedAt });
  releaseApi.writeCatalogControlReleaseBindingAtomically(binding, bound.receipt);
  return { bundle, binding, bindingReceipt: bound.receipt, runtime, lifecycle };
}

/** The runtime child environment for a fixture state root (its own transport and host trust). */
export function fixtureRuntimeEnvironment(f, extra = {}) {
  return { ...process.env, ...extra, CC_REPO: process.cwd(), WATCHER_STATE_DIR: f.stateRoot,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: f.trust.trustPolicy.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: f.trust.trustPolicy.expectedTrustStoreHash,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: f.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: f.transport.context.trustStore.canonicalHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: f.transport.context.signingCredential.signingKeyPath };
}

/**
 * TEST clock seam (vitest suites only; the exact lane runs on the real clock). These suites hold
 * the fixture ledger's clock at the retained pages' observation instants, so the runtime child
 * that coverage-syncs the base is given the same instant: a preload that offsets `Date` to it.
 * Nothing else about the child changes. Without it the child would judge a release generated at
 * the fixture instant by the real clock, and the suites would expire as the calendar moves.
 */
function fixtureClockPreload(root) {
  const file = path.join(root, "fixture-clock.mjs");
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, `const offset = Date.parse(process.env.FIXTURE_CLOCK_AT) - Date.now();
if (!Number.isFinite(offset)) throw new Error("FIXTURE_CLOCK_AT is not an instant");
const RealDate = Date;
class FixtureDate extends RealDate {
  constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = FixtureDate;
`, { mode: 0o600 });
  }
  return file;
}

/**
 * G2a on a fixture: the production registration base, its coverage-sync run by the candidate
 * runtime's own `run.mjs`. Returns the governed release and the base receipt.
 */
export async function layGovernedRegistrationBase(f, { snapshot, now, lifecycle = "fixture", root = f.root, environment = {} }) {
  const runtime = candidateRuntimeRoot();
  const atMs = Date.parse(now);
  const clockShifted = Number.isFinite(atMs) && (Math.abs(Date.now() - atMs) > 60_000
    || environment.FIXTURE_CLOCK_AT !== undefined);
  // On a shifted clock the binding is verified just after generation, and the child starts after both.
  const release = await buildGovernedPilotRelease({ runtime, root: path.join(root, "governed-" + lifecycle), snapshot, now, lifecycle,
    ...(clockShifted ? { verifiedAt: new Date(atMs + 1000).toISOString() } : {}) });
  const env = fixtureRuntimeEnvironment(f, clockShifted
    ? { ...environment, FIXTURE_CLOCK_AT: new Date(atMs + 2000).toISOString(),
      NODE_OPTIONS: `--import ${JSON.stringify(fixtureClockPreload(root))}` }
    : environment);
  const invoke = (args) => spawnSync(process.execPath, args, { cwd: runtime, env, encoding: "utf8", timeout: 60000 });
  const governance = await import(pathToFileURL(path.join(runtime, "lib/governed-release.mjs")).href);
  const base = await prepareRegistrationBase({ stateRoot: f.stateRoot, runtimeRoot: runtime, ledger: f.ledger, invoke,
    governance, control: f.control, releaseBundle: release.bundle, releaseBinding: release.binding, appSnapshotCommit: snapshot,
    fullCustody: path.join(os.homedir(), ".codex/automations/catalyst-cash-catalog-refresh/trust/catalog/control-v19/record-release"),
    now: clockShifted ? new Date(atMs + 3000) : new Date(), maxBundleAgeSeconds: 600 });
  return { release, base, env, invoke, runtime, governance, clockShifted };
}
