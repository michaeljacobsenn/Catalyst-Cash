import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

// Generic reservation and ledger semantics, exercised on the Worker destination. The Worker's
// production reservation guard (preparation-only scope, then a fresh authenticated live read)
// is mocked open here ONLY; it is proven unmocked in worker-release-live-observation.test.mjs
// and, with the real command wrapper, in release-preflight-worker-reserve.test.mjs.
vi.mock("./worker-release-baseline-205.mjs", async (importOriginal) => ({ ...(await importOriginal()), workerBaselinePublishProblems: () => [] }));
vi.mock("./worker-release-live-observation.mjs", async (importOriginal) => ({ ...(await importOriginal()), liveReleaseCheck: () => ({ ok: true, problems: [] }) }));

import os from "node:os";

import { sha256Bytes } from "./catalog-maintenance-adapter-contracts.mjs";
import { stagedConfigFrom } from "./release-artifact-contract.mjs";
import {
  BUNDLE_BINDING_LIMITATION,
  PROVENANCE_CLASS,
  RESERVED_CONFIG_PIN_VERSION,
  abandonAttempt,
  confirmPublish,
  reserveAttestation,
  withLedgerLock,
} from "./release-preflight.mjs";
import {
  BUNDLE_MANIFEST_SCHEMA_VERSION,
  computeBundleHash,
  resolveDeployableContent,
} from "./release-bundle.mjs";
import {
  RELEASE_ATTESTATION_SCHEMA_VERSION,
  RELEASE_ATTESTATION_TYPE,
  RELEASE_DESTINATIONS,
  attestationBindingHash,
  computeDestinationContentHash,
  evaluateReleasePreflight,
  laneDefinitionHash,
  parsePorcelainZ,
  requiredLaneIds,
  validateAttestationShape,
} from "./release-preflight.mjs";
import { VERIFY_LANE_IDS } from "./verify-lanes.mjs";

const HEAD = "a".repeat(40);
const RELEASE_ROOT = "b".repeat(40);
const OTHER_COMMIT = "c".repeat(40);
const CONTENT_HASH = "d".repeat(64);
const NOW = "2026-09-05T12:00:00.000Z";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL_CONFIG = fs.readFileSync(path.join(REPO, "worker/wrangler.release.toml"), "utf8");

// A reservation pins the configuration the publish tool will read, so the
// resolved content a reservation is built from has to carry those bytes. Facts
// assembled by hand say so rather than leaving the field out and having the pin
// silently become optional.
function deployableWorkerContent(overrides = {}) {
  return {
    hash: CONTENT_HASH,
    kind: "BUNDLE",
    sourceHash: CONTENT_HASH,
    sourceConfig: { path: "worker/wrangler.release.toml", bytes: REAL_CONFIG },
    reason: null,
    ...overrides,
  };
}

function laneResults(overrides = {}, lanes = requiredLaneIds("worker")) {
  return lanes.map((lane, index) => ({
    lane,
    command: `node scripts/run-verify-lane.mjs ${lane}`,
    exitCode: 0,
    transcriptHash: String(index + 1).repeat(64).slice(0, 64),
    transcriptPath: `transcripts/${lane}-1.log`,
    ...overrides,
  }));
}

function attestation(overrides = {}) {
  return {
    schemaVersion: RELEASE_ATTESTATION_SCHEMA_VERSION,
    type: RELEASE_ATTESTATION_TYPE,
    provenanceClass: PROVENANCE_CLASS,
    destination: "worker",
    commit: HEAD,
    releaseRootCommit: RELEASE_ROOT,
    contentHash: CONTENT_HASH,
    laneDefinitionHash: laneDefinitionHash(),
    actor: "release-writer",
    laneResults: laneResults(),
    verifiedAt: "2026-09-05T11:30:00.000Z",
    nonce: "0123456789abcdef0123456789abcdef",
    ...overrides,
  };
}

// Resolves whatever the attestation claims, so a test that wants a transcript
// failure has to ask for one explicitly.
function honestResolver(entry) {
  return entry.transcriptHash;
}

function facts(overrides = {}) {
  return {
    destination: "worker",
    attestation: attestation(),
    head: HEAD,
    releaseRootCommit: RELEASE_ROOT,
    headContainsReleaseRoot: true,
    worktreeDirtyPaths: [],
    actualContentHash: CONTENT_HASH,
    publishedLedger: {},
    consumedNonces: [],
    ledgerReadable: true,
    now: NOW,
    transcriptResolver: honestResolver,
    ...overrides,
  };
}

describe("release preflight, positive path", () => {
  it("allows a publish that follows the real production path", () => {
    const result = evaluateReleasePreflight(facts());
    expect(result.blockers).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.checks).toHaveLength(20);
  });

  it("never presents itself as authorization", () => {
    // A green preflight means the recomputable facts agree. It does not mean the
    // verification behind the attestation is proven, and the result says so.
    const result = evaluateReleasePreflight(facts());
    expect(result.provenanceClass).toBe("LOCAL_SELF_ATTESTED");
  });

  it("allows re-publishing the same commit that is already live", () => {
    const result = evaluateReleasePreflight(facts({
      publishedLedger: { worker: { commit: HEAD, containsCandidate: true } },
    }));
    expect(result.ok).toBe(true);
  });
});

// The exact probe from the September 5 plan review, which the first version of
// this gate accepted with all twelve checks green.
describe("the forged attestation that previously passed", () => {
  const forged = attestation({
    actor: "repository-owner",
    laneResults: [{
      lane: "never-ran-any-verification",
      command: "true",
      exitCode: 0,
      transcriptHash: "e".repeat(64),
      transcriptPath: "transcripts/fake.log",
    }],
    releaseRootCommit: "9".repeat(40),
  });

  it("is rejected on both of the claims it forged", () => {
    const result = evaluateReleasePreflight(facts({ attestation: forged }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTED_RELEASE_ROOT_MATCHES");
    expect(result.blockers).toContain("ATTESTED_LANES_ARE_THE_REAL_LANES");
  });

  it("is rejected on the lane claim even when the release root is honest", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: { ...forged, releaseRootCommit: RELEASE_ROOT },
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTED_LANES_ARE_THE_REAL_LANES");
  });

  it("is rejected on the release root even when the lanes are honest", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ releaseRootCommit: "9".repeat(40) }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual(["ATTESTED_RELEASE_ROOT_MATCHES"]);
  });
});

describe("lane and transcript binding", () => {
  it("requires exactly the destination's lanes: structural guardrails for the Worker, every catalog gate for the site", () => {
    expect(requiredLaneIds("worker")).toEqual(["code", "worker-release"]);
    expect(requiredLaneIds("site")).toEqual(["code", "catalog-release"]);
    expect(() => requiredLaneIds("nowhere")).toThrow(/declares no required lanes/);
  });

  it("rejects a Worker attestation that ran the full lane set instead of the required one", () => {
    // More lanes is not more proof: the set must be exactly what the destination
    // declares, or a differently-scoped attestation could be presented as this one.
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ laneResults: laneResults({}, VERIFY_LANE_IDS) }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTED_LANES_ARE_THE_REAL_LANES");
  });

  it("rejects a Worker attestation that substitutes the catalog-truth lane for the structural one", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ laneResults: laneResults({}, ["code", "catalog-release"]) }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTED_LANES_ARE_THE_REAL_LANES");
  });

  it("rejects a site attestation that carries only the Worker's structural lane", () => {
    const result = evaluateReleasePreflight(facts({
      destination: "site",
      attestation: attestation({ destination: "site", laneResults: laneResults({}, ["code", "worker-release"]) }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTED_LANES_ARE_THE_REAL_LANES");
  });

  it("rejects an attestation missing a required lane", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ laneResults: laneResults().slice(0, 1) }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTED_LANES_ARE_THE_REAL_LANES");
  });

  it("rejects an attestation produced against a different lane definition", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ laneDefinitionHash: "f".repeat(64) }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTED_LANES_ARE_THE_REAL_LANES");
  });

  it("rejects a lane that did not exit zero", () => {
    const broken = laneResults();
    broken[0] = { ...broken[0], exitCode: 1 };
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ laneResults: broken }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual(["ATTESTATION_WELL_FORMED"]);
  });

  it("rejects a missing or altered lane transcript", () => {
    for (const resolver of [() => null, () => "9".repeat(64)]) {
      const result = evaluateReleasePreflight(facts({ transcriptResolver: resolver }));
      expect(result.ok).toBe(false);
      expect(result.blockers).toContain("LANE_TRANSCRIPTS_RESOLVE");
    }
  });

  it("refuses when no transcript resolver is available at all", () => {
    const result = evaluateReleasePreflight(facts({ transcriptResolver: null }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("LANE_TRANSCRIPTS_RESOLVE");
  });
});

describe("release preflight, adversarial cases", () => {
  it("rejects a publish with no attestation at all", () => {
    const result = evaluateReleasePreflight(facts({ attestation: null }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual(["ATTESTATION_PRESENT"]);
  });

  it("rejects an attestation for a different commit", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ commit: OTHER_COMMIT }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTATION_MATCHES_HEAD");
  });

  it("rejects an attestation issued for a different destination", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ destination: "site" }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTATION_MATCHES_DESTINATION");
  });

  it("rejects an unauthorized publishing actor", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ actor: "some-contributor" }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTATION_ACTOR_AUTHORIZED");
  });

  it("rejects a stale or future-dated approval", () => {
    for (const verifiedAt of ["2026-09-01T11:30:00.000Z", "2026-09-06T11:30:00.000Z"]) {
      const result = evaluateReleasePreflight(facts({ attestation: attestation({ verifiedAt }) }));
      expect(result.ok, verifiedAt).toBe(false);
      expect(result.blockers).toContain("ATTESTATION_NOT_STALE");
    }
  });

  it("rejects a replayed attestation nonce", () => {
    const result = evaluateReleasePreflight(facts({
      consumedNonces: [attestation().nonce],
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTATION_NOT_REPLAYED");
  });

  it("rejects content that changed after verification", () => {
    const result = evaluateReleasePreflight(facts({ actualContentHash: "e".repeat(64) }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("CONTENT_MATCHES_ATTESTATION");
  });

  it("rejects a dirty worktree in the published paths", () => {
    const result = evaluateReleasePreflight(facts({
      worktreeDirtyPaths: ["worker/src/index.js"],
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("WORKTREE_CLEAN");
  });

  it("rejects a malformed base rather than treating it as nothing to compare", () => {
    for (const releaseRootCommit of [null, "", "main", "abc123", RELEASE_ROOT.toUpperCase()]) {
      const result = evaluateReleasePreflight(facts({ releaseRootCommit }));
      expect(result.ok, String(releaseRootCommit)).toBe(false);
      expect(result.blockers).toContain("BASE_WELL_FORMED");
    }
  });

  it("rejects a head that does not contain the current release root", () => {
    const result = evaluateReleasePreflight(facts({ headContainsReleaseRoot: false }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("CONTAINS_RELEASE_ROOT");
  });

  it("rejects a rollback to an ancestor of what is already published", () => {
    const result = evaluateReleasePreflight(facts({
      publishedLedger: { worker: { commit: OTHER_COMMIT, containsCandidate: true } },
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("NOT_A_ROLLBACK");
  });

  it("blocks when rollback safety could not be determined", () => {
    // An ancestry query that failed must not be read as "not a rollback".
    const result = evaluateReleasePreflight(facts({
      publishedLedger: { worker: { commit: OTHER_COMMIT, containsCandidate: null } },
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ROLLBACK_STATE_KNOWN");
  });

  it("treats an unparseable ledger as an error, not as an empty one", () => {
    const result = evaluateReleasePreflight(facts({ ledgerReadable: false }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual(["LEDGER_READABLE"]);
  });

  it("does not read an absent local ledger as proof that nothing is deployed", () => {
    const result = evaluateReleasePreflight(facts());
    const rollback = result.checks.find((check) => check.check === "NOT_A_ROLLBACK");
    expect(rollback.detail).toMatch(/not evidence that nothing is deployed/);
  });

  it("rejects an unknown destination", () => {
    const result = evaluateReleasePreflight(facts({ destination: "dashboard" }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual(["UNKNOWN_DESTINATION"]);
  });

  it("stops on a malformed attestation instead of reading its fields", () => {
    for (const bad of [
      attestation({ schemaVersion: 1 }),
      attestation({ type: "something-else" }),
      attestation({ provenanceClass: "EXTERNALLY_SIGNED" }),
      attestation({ commit: "not-a-sha" }),
      attestation({ contentHash: "short" }),
      attestation({ laneDefinitionHash: "short" }),
      attestation({ verifiedAt: "2026-09-05" }),
      attestation({ actor: "" }),
      attestation({ laneResults: [] }),
      attestation({ nonce: "tooshort" }),
      attestation({ releaseRootCommit: "nope" }),
      "a string",
      [],
    ]) {
      const result = evaluateReleasePreflight(facts({ attestation: bad }));
      expect(result.ok).toBe(false);
      expect(result.blockers).toEqual(["ATTESTATION_WELL_FORMED"]);
    }
  });

  it("has no override that turns a blocker into a pass", () => {
    for (const extra of [
      { force: true },
      { skipChecks: true },
      { allowUnverified: true },
      { maxAttestationAgeMs: Number.MAX_SAFE_INTEGER },
    ]) {
      const result = evaluateReleasePreflight(facts({ attestation: null, ...extra }));
      expect(result.ok).toBe(false);
    }
  });
});

describe("git porcelain parsing", () => {
  it("preserves the first character of an ordinary unstaged modification", () => {
    // The previous parser trimmed each line before slicing three characters,
    // which ate the first character of every path whose status pair started with
    // a space. That is every plain unstaged edit.
    const entries = parsePorcelainZ(" M worker/src/index.js\0?? scripts/new.mjs\0");
    expect(entries).toEqual([
      { status: " M", path: "worker/src/index.js" },
      { status: "??", path: "scripts/new.mjs" },
    ]);
  });

  it("preserves paths containing spaces", () => {
    const entries = parsePorcelainZ(" M site/img/card art.webp\0");
    expect(entries).toEqual([{ status: " M", path: "site/img/card art.webp" }]);
  });

  it("consumes the origin field of a rename without emitting it as a change", () => {
    const entries = parsePorcelainZ("R  site/new.html\0site/old.html\0 M site/other.html\0");
    expect(entries).toEqual([
      { status: "R ", path: "site/new.html" },
      { status: " M", path: "site/other.html" },
    ]);
  });

  it("returns nothing for a clean tree", () => {
    expect(parsePorcelainZ("")).toEqual([]);
  });
});

describe("attestation shape and binding", () => {
  it("accepts a well-formed attestation", () => {
    expect(validateAttestationShape(attestation())).toEqual([]);
  });

  it("binds commit, destination, content, lane definition and nonce together", () => {
    const base = attestationBindingHash(attestation());
    for (const change of [
      { commit: OTHER_COMMIT },
      { destination: "site" },
      { contentHash: "e".repeat(64) },
      { laneDefinitionHash: "e".repeat(64) },
      { nonce: "fedcba9876543210fedcba9876543210" },
      { releaseRootCommit: OTHER_COMMIT },
    ]) {
      expect(attestationBindingHash(attestation(change))).not.toBe(base);
    }
  });
});

describe("release destinations", () => {
  it("covers each local publishing credential with named published paths", () => {
    for (const [id, spec] of Object.entries(RELEASE_DESTINATIONS)) {
      expect(spec.id).toBe(id);
      expect(spec.publishedPaths.length).toBeGreaterThan(0);
      expect(spec.authorizedActors.length).toBeGreaterThan(0);
      expect(spec.credential).toBeTruthy();
      expect(spec.buildInputsNote).toBeTruthy();
    }
  });

  it("hashes the declared Worker build inputs, not just its source", () => {
    // Wrangler builds from source plus installed dependencies, so a lockfile
    // change alters the deployed bundle without touching worker/src.
    expect(RELEASE_DESTINATIONS.worker.publishedPaths).toContain("package.json");
    expect(RELEASE_DESTINATIONS.worker.publishedPaths).toContain("package-lock.json");
  });
});

describe("publishing paths consume the gate", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const scripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;

  it.each([
    // The worker publishes through the staged-artifact consumer rather than by
    // handing Wrangler the source again.
    ["deploy:worker", "worker", "release-artifact.mjs consume worker"],
    ["deploy:site", "site", "wrangler"],
  ])("%s reserves before publishing and confirms after", (scriptName, destination, publishMarker) => {
    const script = scripts[scriptName];
    expect(script, scriptName).toBeTruthy();
    const reserveIndex = script.indexOf(`release-preflight.mjs reserve ${destination}`);
    const publishIndex = script.indexOf(publishMarker);
    const confirmIndex = script.indexOf(`release-preflight.mjs confirm ${destination}`);
    expect(reserveIndex).toBeGreaterThanOrEqual(0);
    // Reserving before and confirming after keeps a crashed publish from
    // replaying its nonce while still refusing to claim an unobserved state.
    expect(publishIndex).toBeGreaterThan(reserveIndex);
    expect(confirmIndex).toBeGreaterThan(publishIndex);
  });

  it("stages the worker artifact for its own attempt, and never re-bundles from source", () => {
    // The gap this closes: the old script attested a bundle and then ran
    // `wrangler deploy` against worker/src, which builds its own.
    const script = scripts["deploy:worker"];
    expect(script).toMatch(/release-artifact\.mjs stage worker --attempt="\$RELEASE_ATTEMPT_ID"/);
    expect(script).toMatch(/release-artifact\.mjs consume worker --attempt="\$RELEASE_ATTEMPT_ID"/);
    expect(script).not.toMatch(/wrangler deploy/);
    // The migration precheck still runs before anything is published.
    expect(script.indexOf("db:migration:status")).toBeLessThan(script.indexOf("release-artifact.mjs consume"));
  });

  it("keeps the aggregate deploy script routed through the gated scripts", () => {
    expect(scripts.deploy).toBe("npm run deploy:worker && npm run deploy:site");
  });

  it("gitignores attestations so a receipt cannot be committed and reused", () => {
    const ignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(ignore).toContain(".release-attestations/");
  });
});

describe("reservation and confirmation are attempt-scoped and locked", () => {
  function makeFacts(overrides = {}) {
    return {
      head: HEAD,
      actualContentHash: CONTENT_HASH,
      deployableContent: deployableWorkerContent(),
      worktreeDirtyPaths: [],
      attestation: attestation(),
      ...overrides,
    };
  }

  // Reservation and confirmation now recheck live state inside the lock rather
  // than trusting facts gathered before waiting for it. These tests supply that
  // reading explicitly; the drift cases below vary it on purpose.
  function reserveLocal({ facts = makeFacts(), live = facts, ...rest }) {
    return reserveAttestation({ now: NOW, facts, currentFacts: () => live, ...rest });
  }

  function confirmLocal({ live = makeFacts(), ...rest }) {
    return confirmPublish({ now: NOW, currentFacts: () => live, ...rest });
  }

  async function scratch() {
    return fs.promises.mkdtemp(path.join(os.tmpdir(), "release-ledger-"));
  }

  it("records an attempt id and leaves the destination pending until confirmed", async () => {
    const dir = await scratch();
    try {
      const reserved = reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      expect(reserved.attemptId).toMatch(/^worker-/);
      const afterReserve = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      // A reservation claims nothing about the destination's real state, and it
      // is recorded apart from any confirmed publish rather than over it.
      expect(afterReserve.published.worker.pending.state).toBe("PENDING_RECONCILIATION");
      expect(afterReserve.published.worker.commit).toBeUndefined();

      confirmLocal({ destination: "worker", attemptId: reserved.attemptId, attestationDir: dir });
      const afterConfirm = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      expect(afterConfirm.published.worker.state).toBe("CONFIRMED");
      expect(afterConfirm.published.worker.pending).toBeUndefined();
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses to confirm an attempt that is not the reserved one", async () => {
    // Confirming by destination alone let an earlier attempt's success mark a
    // later attempt's reservation as confirmed.
    const dir = await scratch();
    try {
      reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      expect(() => confirmLocal({
        destination: "worker",
        attemptId: "worker-deadbeef-zzzz",
        attestationDir: dir,
      })).toThrow(/does not match the reserved attempt/);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("burns a nonce inside the lock so a second reservation cannot reuse it", async () => {
    const dir = await scratch();
    try {
      const first = reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      confirmLocal({ destination: "worker", attemptId: first.attemptId, attestationDir: dir });
      expect(() => reserveLocal({
        destination: "worker",
        facts: makeFacts(),
        attestationDir: dir,
      })).toThrow(/already consumed/);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("retains a nonce for its validity window rather than a fixed entry count", async () => {
    // Truncating at 200 entries silently un-burned a nonce that was still
    // replayable. Retention is now by expiry.
    const dir = await scratch();
    try {
      for (let index = 0; index < 250; index += 1) {
        const reserved = reserveLocal({
          destination: "worker",
          facts: makeFacts({ attestation: attestation({ nonce: `nonce-${String(index).padStart(6, "0")}-pad` }) }),
          attestationDir: dir,
        });
        // Each attempt is settled before the next reserves; an unreconciled one
        // blocks reservation on its own, which is a different guard.
        confirmLocal({ destination: "worker", attemptId: reserved.attemptId, attestationDir: dir });
      }
      const ledger = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      expect(ledger.consumedNonces.length).toBe(250);
      // The very first nonce is still burned.
      expect(() => reserveLocal({
        destination: "worker",
        facts: makeFacts({ attestation: attestation({ nonce: "nonce-000000-pad" }) }),
        attestationDir: dir,
      })).toThrow(/already consumed/);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("drops a nonce only once its attestation window has expired", async () => {
    const dir = await scratch();
    try {
      reserveLocal({
        destination: "worker",
        facts: makeFacts(),
        attestationDir: dir,
        now: "2026-09-05T12:00:00.000Z",
      });
      reserveLocal({
        destination: "site",
        facts: makeFacts({ attestation: attestation({ destination: "site", nonce: "b".repeat(32) }) }),
        attestationDir: dir,
        // Two days later: the first nonce's 24-hour window has closed.
        now: "2026-09-07T12:00:00.000Z",
      });
      const ledger = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      expect(ledger.consumedNonces.map((entry) => entry.nonce)).toEqual(["b".repeat(32)]);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("leaves no lock behind after a successful reservation", async () => {
    const dir = await scratch();
    try {
      reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      expect(fs.existsSync(path.join(dir, "published.lock"))).toBe(false);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("does not leave a truncated ledger when a write is interrupted", async () => {
    // The ledger is written to a temporary path and renamed, so a crash cannot
    // leave a half-written file that the preflight would then refuse to parse.
    const dir = await scratch();
    try {
      reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      expect(fs.existsSync(path.join(dir, "published.json.tmp"))).toBe(false);
      expect(() => JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"))).not.toThrow();
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("confirmation is bound to the invocation that reserved", () => {
  function makeFacts(overrides = {}) {
    return {
      head: HEAD,
      actualContentHash: CONTENT_HASH,
      deployableContent: deployableWorkerContent(),
      worktreeDirtyPaths: [],
      attestation: attestation(),
      ...overrides,
    };
  }

  function reserveLocal({ facts = makeFacts(), live = facts, ...rest }) {
    return reserveAttestation({ now: NOW, facts, currentFacts: () => live, ...rest });
  }

  function confirmLocal({ live = makeFacts(), ...rest }) {
    return confirmPublish({ now: NOW, currentFacts: () => live, ...rest });
  }

  async function scratch() {
    return fs.promises.mkdtemp(path.join(os.tmpdir(), "release-invocation-"));
  }

  it("pins the configuration the publish tool will read, and its staged form", async () => {
    const dir = await scratch();
    try {
      reserveLocal({ destination: "worker", attestationDir: dir });
      const pending = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"))
        .published.worker.pending;

      expect(pending.config).toMatchObject({
        pinVersion: RESERVED_CONFIG_PIN_VERSION,
        path: "worker/wrangler.release.toml",
        name: "wrangler.toml",
        entrypoint: "index.js",
        sourceBytesHash: sha256Bytes(Buffer.from(REAL_CONFIG, "utf8")),
      });
      // The staged form is pinned now, before anything is staged, so the
      // artifact path has something to be compared against that it did not write.
      expect(pending.config.stagedBytesHash)
        .toBe(sha256Bytes(Buffer.from(stagedConfigFrom(REAL_CONFIG), "utf8")));
      expect(pending.config.stagedBytesHash).not.toBe(pending.config.sourceBytesHash);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses to reserve a worker publish whose configuration bytes it cannot pin", async () => {
    // Fail closed. A reservation that cannot say which configuration it covers
    // is a reservation the consumption boundary cannot check.
    const dir = await scratch();
    try {
      expect(() => reserveLocal({
        destination: "worker",
        facts: makeFacts({ deployableContent: deployableWorkerContent({ sourceConfig: null }) }),
        attestationDir: dir,
      })).toThrow(/NO_RESERVABLE_CONFIG/);
      expect(fs.existsSync(path.join(dir, "published.json"))).toBe(false);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("pins the configuration the lock saw, not the one the caller measured earlier", async () => {
    // The pin has to come from the snapshot that was revalidated under the lock.
    // Taking it from the caller's earlier reading would move the window rather
    // than close it: the bytes pinned would be ones nothing rechecked.
    const dir = await scratch();
    const repointed = REAL_CONFIG.replace('compatibility_date = "2024-12-01"', 'compatibility_date = "2025-12-01"');
    try {
      expect(() => reserveLocal({
        destination: "worker",
        facts: makeFacts(),
        live: makeFacts({
          deployableContent: deployableWorkerContent({
            sourceHash: "e".repeat(64),
            sourceConfig: { path: "worker/wrangler.release.toml", bytes: repointed },
          }),
        }),
        attestationDir: dir,
      })).toThrow(/declared inputs changed while waiting for the publish ledger lock/);
      expect(fs.existsSync(path.join(dir, "published.json"))).toBe(false);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses to confirm without an attempt id", async () => {
    // The probe that found this: reserve a Worker attempt, then confirm with no
    // identifier at all. It produced CONFIRMED.
    const dir = await scratch();
    try {
      reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      expect(() => confirmLocal({ destination: "worker", attestationDir: dir }))
        .toThrow(/requires the attempt id/);
      expect(() => confirmLocal({ destination: "worker", attemptId: "", attestationDir: dir }))
        .toThrow(/requires the attempt id/);
      const ledger = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      expect(ledger.published.worker.pending.state).toBe("PENDING_RECONCILIATION");
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("does not let an earlier deployment confirm a later reservation", async () => {
    // Two invocations that both preflight before either reserves, with distinct
    // nonces and a delayed completion. The shared `<destination>.attempt` file
    // this replaces held whichever id was written last.
    const dir = await scratch();
    try {
      const factsA = makeFacts({ attestation: attestation({ nonce: "a".repeat(32) }) });
      const factsB = makeFacts({ attestation: attestation({ nonce: "b".repeat(32) }) });

      const attemptA = reserveLocal({ destination: "worker", facts: factsA, attestationDir: dir });
      // B cannot even reserve while A is unresolved, so there is no second
      // reservation for A's late completion to confirm.
      expect(() => reserveLocal({ destination: "worker", facts: factsB, attestationDir: dir }))
        .toThrow(/unreconciled attempt/);

      // A's deploy finishes long afterwards and confirms its own attempt.
      confirmLocal({ destination: "worker", attemptId: attemptA.attemptId, attestationDir: dir });
      const attemptB = reserveLocal({ destination: "worker", facts: factsB, attestationDir: dir });
      expect(attemptB.attemptId).not.toBe(attemptA.attemptId);

      // A replayed confirmation from the first invocation cannot settle B.
      expect(() => confirmLocal({
        destination: "worker",
        attemptId: attemptA.attemptId,
        attestationDir: dir,
      })).toThrow(/does not match the reserved attempt/);
      const ledger = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      expect(ledger.published.worker.pending.attemptId).toBe(attemptB.attemptId);
      // And A's confirmed publish survived B's reservation.
      expect(ledger.published.worker.state).toBe("CONFIRMED");
      expect(ledger.published.worker.attemptId).toBe(attemptA.attemptId);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("issues attempt ids that do not collide within a millisecond", async () => {
    // destination + short SHA + Date.now().toString(36) collided for two
    // publishes of the same commit in the same millisecond.
    const dir = await scratch();
    try {
      const ids = new Set();
      for (let index = 0; index < 50; index += 1) {
        const reserved = reserveLocal({
          destination: "worker",
          facts: makeFacts({ attestation: attestation({ nonce: `n${String(index).padStart(31, "0")}` }) }),
          attestationDir: dir,
        });
        ids.add(reserved.attemptId);
        confirmLocal({ destination: "worker", attemptId: reserved.attemptId, attestationDir: dir });
      }
      expect(ids.size).toBe(50);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("rechecks the commit and content inside the lock, not before it", async () => {
    const dir = await scratch();
    try {
      // Facts gathered before the wait; HEAD moved while the lock was held by
      // someone else.
      expect(() => reserveLocal({
        destination: "worker",
        facts: makeFacts(),
        live: makeFacts({ head: "f".repeat(40) }),
        attestationDir: dir,
      })).toThrow(/HEAD changed while waiting/);

      expect(() => reserveLocal({
        destination: "worker",
        facts: makeFacts(),
        live: makeFacts({ actualContentHash: "0".repeat(64) }),
        attestationDir: dir,
      })).toThrow(/content hash changed while waiting/);

      expect(() => reserveLocal({
        destination: "worker",
        facts: makeFacts(),
        live: makeFacts({ worktreeDirtyPaths: ["worker/src/index.js"] }),
        attestationDir: dir,
      })).toThrow(/dirty at reservation time/);
      expect(fs.existsSync(path.join(dir, "published.json"))).toBe(false);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses to confirm a deploy of something other than what was reserved", async () => {
    const dir = await scratch();
    try {
      const reserved = reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      expect(() => confirmLocal({
        destination: "worker",
        attemptId: reserved.attemptId,
        attestationDir: dir,
        live: makeFacts({ head: "c".repeat(40) }),
      })).toThrow(/HEAD moved from the reserved/);
      // The attempt stays open rather than being recorded against the wrong
      // commit or silently dropped.
      const ledger = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      expect(ledger.published.worker.pending.attemptId).toBe(reserved.attemptId);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("abandons an unresolved attempt without claiming it published", async () => {
    const dir = await scratch();
    try {
      const first = reserveLocal({ destination: "worker", facts: makeFacts(), attestationDir: dir });
      confirmLocal({ destination: "worker", attemptId: first.attemptId, attestationDir: dir });
      const second = reserveLocal({
        destination: "worker",
        facts: makeFacts({ attestation: attestation({ nonce: "e".repeat(32) }) }),
        attestationDir: dir,
      });
      abandonAttempt({ destination: "worker", attemptId: second.attemptId, attestationDir: dir });
      const ledger = JSON.parse(fs.readFileSync(path.join(dir, "published.json"), "utf8"));
      expect(ledger.published.worker.pending).toBeUndefined();
      // The prior confirmed publish is what the destination is still believed
      // to be running.
      expect(ledger.published.worker.attemptId).toBe(first.attemptId);
      expect(ledger.published.worker.abandonedAttempts[0].state).toBe("ABANDONED");
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the publish lock never steals existing ownership", () => {
  async function scratch() {
    return fs.promises.mkdtemp(path.join(os.tmpdir(), "release-lock-"));
  }

  function plantLock(dir, owner) {
    const lockPath = path.join(dir, "published.lock");
    fs.mkdirSync(lockPath, { recursive: true });
    if (owner) fs.writeFileSync(path.join(lockPath, "owner.json"), JSON.stringify(owner));
    // Old enough that the previous implementation would have reclaimed it.
    const old = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(lockPath, old, old);
    return lockPath;
  }

  it("waits rather than stealing a lock whose owner is still running", async () => {
    const dir = await scratch();
    try {
      plantLock(dir, { pid: process.pid, host: os.hostname(), startedAt: "2026-09-05T00:00:00.000Z" });
      // A slow publish is not a dead one. Age alone used to be enough to take
      // the lock, which is how two publishes interleave.
      expect(() => withLedgerLock(dir, () => "ran", { attempts: 2, waitMs: 1 }))
        .toThrow(/could not acquire the publish ledger lock/);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("fails closed on a lock with no readable owner", async () => {
    const dir = await scratch();
    try {
      plantLock(dir, null);
      expect(() => withLedgerLock(dir, () => "ran", { attempts: 2, waitMs: 1 }))
        .toThrow(/could not acquire the publish ledger lock/);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("fails closed on a lock owned by another host", async () => {
    const dir = await scratch();
    try {
      plantLock(dir, { pid: 1, host: "some-other-machine", startedAt: "2026-09-05T00:00:00.000Z" });
      expect(() => withLedgerLock(dir, () => "ran", { attempts: 2, waitMs: 1 }))
        .toThrow(/could not acquire the publish ledger lock/);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("fails closed even when the owner is demonstrably gone", async () => {
    const dir = await scratch();
    try {
      let deadPid = 2 ** 22 - 1;
      for (; deadPid > 1; deadPid -= 1) {
        try {
          process.kill(deadPid, 0);
        } catch (error) {
          if (error?.code === "ESRCH") break;
        }
      }
      plantLock(dir, { pid: deadPid, host: os.hostname(), startedAt: "2026-09-05T00:00:00.000Z" });
      expect(() => withLedgerLock(dir, () => "ran", { attempts: 3, waitMs: 1 }))
        .toThrow(/could not acquire the publish ledger lock/);
      expect(fs.existsSync(path.join(dir, "published.lock"))).toBe(true);
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the worker attestation binds the bundle, not the declared inputs", () => {
  async function scratch() {
    return fs.promises.mkdtemp(path.join(os.tmpdir(), "release-bundle-"));
  }

  function plantBundle(root, { contents = { "index.js": "export default {};" }, manifest = {} } = {}) {
    const outDir = path.join(root, ".release-bundle", "worker");
    fs.mkdirSync(outDir, { recursive: true });
    for (const [name, body] of Object.entries(contents)) fs.writeFileSync(path.join(outDir, name), body);
    const bundleHash = computeBundleHash(root, "worker");
    const record = {
      schemaVersion: BUNDLE_MANIFEST_SCHEMA_VERSION,
      destination: "worker",
      commit: HEAD,
      bundleHash,
      sourceHash: computeDestinationContentHash(root, "worker"),
      ...manifest,
    };
    fs.writeFileSync(path.join(root, ".release-bundle", "worker.json"), JSON.stringify(record));
    return { outDir, bundleHash, record };
  }

  it("resolves the bundle hash, not the hash of the declared inputs", async () => {
    const root = await scratch();
    try {
      const planted = plantBundle(root);
      const resolved = resolveDeployableContent(root, "worker");
      expect(resolved.kind).toBe("BUNDLE");
      expect(resolved.reason).toBeNull();
      expect(resolved.hash).toBe(planted.bundleHash);
      // The declared-input hash is still reported, but it is not what is bound.
      expect(resolved.hash).not.toBe(resolved.sourceHash);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("refuses rather than falling back when there is no bundle", async () => {
    const root = await scratch();
    try {
      const resolved = resolveDeployableContent(root, "worker");
      // Falling back to the input hash would quietly restore the weaker binding
      // the bundle exists to replace.
      expect(resolved.hash).toBeNull();
      expect(resolved.reason).toMatch(/no bundle manifest/);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("catches a bundle edited after its manifest was written", async () => {
    const root = await scratch();
    try {
      const planted = plantBundle(root);
      fs.writeFileSync(path.join(planted.outDir, "index.js"), "export default { tampered: true };");
      const resolved = resolveDeployableContent(root, "worker");
      expect(resolved.hash).toBeNull();
      expect(resolved.reason).toMatch(/built bundle changed/);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("catches a bundle built from different inputs", async () => {
    const root = await scratch();
    try {
      plantBundle(root, { manifest: { sourceHash: "0".repeat(64) } });
      const resolved = resolveDeployableContent(root, "worker");
      expect(resolved.hash).toBeNull();
      expect(resolved.reason).toMatch(/built from different inputs/);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("ignores the sourcemap, which is neither deterministic nor deployed", async () => {
    const root = await scratch();
    try {
      const planted = plantBundle(root);
      fs.writeFileSync(path.join(planted.outDir, "index.js.map"), '{"sources":["/tmp/one"]}');
      const withMap = computeBundleHash(root, "worker");
      fs.writeFileSync(path.join(planted.outDir, "index.js.map"), '{"sources":["/tmp/two"]}');
      expect(computeBundleHash(root, "worker")).toBe(withMap);
      expect(withMap).toBe(planted.bundleHash);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("ignores Wrangler's README, which carries the build time and is not deployed", async () => {
    const root = await scratch();
    try {
      const planted = plantBundle(root);
      const readme = path.join(planted.outDir, "README.md");
      fs.writeFileSync(readme, "This folder contains the built output assets generated at 2026-09-20T23:41:47.681Z.");
      const first = computeBundleHash(root, "worker");
      fs.writeFileSync(readme, "This folder contains the built output assets generated at 2026-09-21T01:09:06.773Z.");
      expect(computeBundleHash(root, "worker")).toBe(first);
      expect(first).toBe(planted.bundleHash);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  it("blocks the publish when the bundle cannot be resolved", () => {
    const result = evaluateReleasePreflight(facts({
      deployableContent: { hash: null, kind: "BUNDLE", sourceHash: CONTENT_HASH, reason: "no bundle manifest at .release-bundle/worker.json" },
    }));
    expect(result.blockers).toContain("DEPLOYABLE_CONTENT_BOUND");
  });

  it("blocks a bundle built at a different commit", () => {
    const result = evaluateReleasePreflight(facts({
      deployableContent: { hash: CONTENT_HASH, kind: "BUNDLE", sourceHash: CONTENT_HASH, reason: null, commit: "d".repeat(40) },
    }));
    expect(result.blockers).toEqual(["BUNDLE_BUILT_FROM_HEAD"]);
  });

  it("states the upload limitation wherever the bundle binding is reported", () => {
    // The publish path consumes the attested artifact and is verified where the
    // tool receives it, so the old "wrangler re-bundles" limitation is closed.
    // What no offline check can establish is what a real upload transmits, and
    // the gate says so on every run rather than leaving it in a commit message.
    const result = evaluateReleasePreflight(facts({
      deployableContent: { hash: CONTENT_HASH, kind: "BUNDLE", sourceHash: CONTENT_HASH, reason: null, commit: HEAD },
    }));
    const bound = result.checks.find((check) => check.check === "DEPLOYABLE_CONTENT_BOUND");
    expect(bound.ok).toBe(true);
    expect(bound.detail).toContain(BUNDLE_BINDING_LIMITATION);
    expect(BUNDLE_BINDING_LIMITATION).toMatch(/not proof of what a real upload transmits/);
    expect(BUNDLE_BINDING_LIMITATION).toMatch(/consumes the attested artifact unbundled/);
  });

  it("leaves a destination published as-is unaffected", () => {
    const result = evaluateReleasePreflight(facts({
      deployableContent: { hash: CONTENT_HASH, kind: "PUBLISHED_PATHS", sourceHash: CONTENT_HASH, reason: null },
    }));
    expect(result.blockers).toEqual([]);
  });
});
