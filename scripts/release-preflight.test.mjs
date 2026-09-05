import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  RELEASE_ATTESTATION_SCHEMA_VERSION,
  RELEASE_ATTESTATION_TYPE,
  RELEASE_DESTINATIONS,
  attestationBindingHash,
  evaluateReleasePreflight,
  validateAttestationShape,
} from "./release-preflight.mjs";

const HEAD = "a".repeat(40);
const RELEASE_ROOT = "b".repeat(40);
const OTHER_COMMIT = "c".repeat(40);
const CONTENT_HASH = "d".repeat(64);
const NOW = "2026-09-05T12:00:00.000Z";

function attestation(overrides = {}) {
  return {
    schemaVersion: RELEASE_ATTESTATION_SCHEMA_VERSION,
    type: RELEASE_ATTESTATION_TYPE,
    destination: "worker",
    commit: HEAD,
    releaseRootCommit: RELEASE_ROOT,
    contentHash: CONTENT_HASH,
    actor: "release-writer",
    lanes: ["code", "catalog-release"],
    verifiedAt: "2026-09-05T11:30:00.000Z",
    nonce: "0123456789abcdef0123456789abcdef",
    ...overrides,
  };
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
    now: NOW,
    ...overrides,
  };
}

describe("release preflight, positive path", () => {
  it("allows a publish that follows the real production path", () => {
    const result = evaluateReleasePreflight(facts());
    expect(result.blockers).toEqual([]);
    expect(result.ok).toBe(true);
    // Every declared check must actually have run, or a green result would only
    // mean the checks it happened to reach were satisfied.
    expect(result.checks.map((check) => check.check).sort())
      .toEqual([...new Set(result.checks.map((check) => check.check))].sort());
    expect(result.checks).toHaveLength(12);
  });

  it("allows re-publishing the same commit that is already live", () => {
    const result = evaluateReleasePreflight(facts({
      publishedLedger: { worker: { commit: HEAD, containsCandidate: true } },
    }));
    expect(result.ok).toBe(true);
  });

  it("allows a first publish with no ledger history", () => {
    expect(evaluateReleasePreflight(facts({ publishedLedger: {} })).ok).toBe(true);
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

  it("rejects a stale approval", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ verifiedAt: "2026-09-01T11:30:00.000Z" }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTATION_NOT_STALE");
  });

  it("rejects an attestation dated in the future", () => {
    const result = evaluateReleasePreflight(facts({
      attestation: attestation({ verifiedAt: "2026-09-06T11:30:00.000Z" }),
    }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toContain("ATTESTATION_NOT_STALE");
  });

  it("rejects a replayed attestation nonce", () => {
    const consumed = attestation();
    const result = evaluateReleasePreflight(facts({ consumedNonces: [consumed.nonce] }));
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
    // The unmerged-base case: a stacked or stale branch that would publish an
    // older snapshot over newer live bytes.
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

  it("rejects an unknown destination", () => {
    const result = evaluateReleasePreflight(facts({ destination: "dashboard" }));
    expect(result.ok).toBe(false);
    expect(result.blockers).toEqual(["UNKNOWN_DESTINATION"]);
  });

  it("stops on a malformed attestation instead of reading its fields", () => {
    for (const bad of [
      attestation({ schemaVersion: 99 }),
      attestation({ type: "something-else" }),
      attestation({ commit: "not-a-sha" }),
      attestation({ contentHash: "short" }),
      attestation({ verifiedAt: "2026-09-05" }),
      attestation({ actor: "" }),
      attestation({ lanes: [] }),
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

describe("attestation shape and binding", () => {
  it("accepts a well-formed attestation", () => {
    expect(validateAttestationShape(attestation())).toEqual([]);
  });

  it("binds the commit, destination, content and nonce together", () => {
    const base = attestationBindingHash(attestation());
    for (const change of [
      { commit: OTHER_COMMIT },
      { destination: "site" },
      { contentHash: "e".repeat(64) },
      { nonce: "fedcba9876543210fedcba9876543210" },
      { releaseRootCommit: OTHER_COMMIT },
    ]) {
      expect(attestationBindingHash(attestation(change))).not.toBe(base);
    }
  });

  it("does not bind fields that are not part of the trust decision", () => {
    // The actor and timestamp are checked separately; folding them into the
    // binding hash would make an otherwise-identical release look like a
    // different one and invite a re-attest to work around a real blocker.
    expect(attestationBindingHash(attestation({ actor: "repository-owner" })))
      .toBe(attestationBindingHash(attestation()));
  });
});

describe("release destinations", () => {
  it("covers each local publishing credential with named published paths", () => {
    for (const [id, spec] of Object.entries(RELEASE_DESTINATIONS)) {
      expect(spec.id).toBe(id);
      expect(spec.publishedPaths.length).toBeGreaterThan(0);
      expect(spec.authorizedActors.length).toBeGreaterThan(0);
      expect(spec.credential).toBeTruthy();
    }
  });
});

describe("publishing paths consume the gate", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const scripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts;

  // Without this, the gate can be removed from the deploy path in a one-line
  // edit and nothing would notice until something stale had already shipped.
  it.each([
    ["deploy:worker", "consume worker"],
    ["deploy:site", "consume site"],
  ])("%s runs the preflight before publishing", (scriptName, expected) => {
    const script = scripts[scriptName];
    expect(script, scriptName).toBeTruthy();
    expect(script).toContain(`release-preflight.mjs ${expected}`);
    const gateIndex = script.indexOf("release-preflight.mjs");
    const publishIndex = script.indexOf("wrangler");
    expect(gateIndex).toBeGreaterThanOrEqual(0);
    expect(publishIndex).toBeGreaterThan(gateIndex);
  });

  it("keeps the aggregate deploy script routed through the gated scripts", () => {
    expect(scripts.deploy).toBe("npm run deploy:worker && npm run deploy:site");
  });

  it("gitignores attestations so a receipt cannot be committed and reused", () => {
    const ignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(ignore).toContain(".release-attestations/");
  });
});
