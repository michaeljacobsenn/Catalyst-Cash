import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { canonicalCatalogJson, signCatalogEnvelope } from "../shared/catalogEnvelopeSignature.js";
import { a6PilotScope } from "../shared/a6PilotScopes.js";
import { deriveRewardsAvailabilityRecords } from "../shared/rewardsRecordIdentity.js";
import { resolveRewardsRecordInventory } from "../shared/rewardsRecordInventory.js";
import {
  C341_HISTORICAL_BASIS, C341_PURPOSE_FILE, C341_SCOPE,
  c341GitProjection, c341PurposeCoreId, inspectC341IntegrationPurpose, qualifyC341PurposeInTest,
} from "./freshness-k1-pilot-purpose.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = { full_name: "michaeljacobsenn/Catalyst-Cash" };
const keyId = "c341-test-projection";
const now = Date.parse("2027-01-11T13:30:00.000Z");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const hash = (value) => sha256(canonicalCatalogJson(value));
const git = (root, ...args) => execFileSync("git", args, {
  cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000,
}).trim();

async function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c341-purpose-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "C341 disposable test");
  git(root, "config", "user.email", "c341-fixture@example.invalid");
  fs.writeFileSync(path.join(root, "test-marker"), "disposable");
  git(root, "add", "test-marker");
  git(root, "commit", "-m", "fixture base");
  const base = git(root, "rev-parse", "HEAD");
  git(root, "update-ref", "refs/remotes/origin/main", base);
  git(root, "switch", "-c", "fixture/pilot");
  const scope = a6PilotScope(C341_SCOPE);
  const catalogFile = "public/data/catalog.json";
  const observationsFile = "catalog/evidence/cancellation-link-observations.json";
  for (const file of [catalogFile, observationsFile, "catalog/surface-contract.json", scope.manifestFile]) {
    const destination = path.join(root, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, file), destination);
  }
  git(root, "add", ".");
  git(root, "commit", "-m", "fixture inventory");
  const catalogBytes = fs.readFileSync(path.join(root, catalogFile));
  const catalog = JSON.parse(catalogBytes);
  const observations = JSON.parse(fs.readFileSync(path.join(root, observationsFile)));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, scope.manifestFile)));
  const project = c341GitProjection(root, git(root, "rev-parse", "HEAD"));
  const core = {
    repository: "michaeljacobsenn/catalyst-cash",
    base, scope: C341_SCOPE, recordIds: scope.recordIds, denominator: 341,
    catalogSha256: sha256(catalogBytes),
    inventorySha256: hash(resolveRewardsRecordInventory(deriveRewardsAvailabilityRecords(catalog.REWARDS_CATALOG))),
    sourceGroupsSha256: hash(manifest.sourceGroups), cancellationUrlSetSha256: observations.cancellationLinksHash,
    history: C341_HISTORICAL_BASIS,
    windows: Array.from({ length: 8 }, (_, index) => {
      const civilDate = "2027-01-" + (11 + index);
      return { civilDate, effectiveFrom: civilDate + "T14:00:00.000Z", expiresAt: civilDate + "T16:00:00.000Z" };
    }),
    notBefore: "2027-01-11T13:00:00.000Z", expiresAt: "2027-01-11T16:00:00.000Z",
    recoveryUntil: "2027-01-18T18:00:00.000Z",
    publicationAllowed: false, cancellationNavigationAllowed: false,
  };
  const credentials = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const signing = { keyId, privateKeyPkcs8: credentials.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url") };
  const publicKey = credentials.publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  const unsigned = {
    type: "catalystcash-c341-k1-pilot-purpose-v1", schemaVersion: 1, core,
    purposeCoreId: c341PurposeCoreId(core), gitProjectionSha256: project,
    programmeRootSha256: "4".repeat(64), consumerDigests: { registration: "1".repeat(64), full: "2".repeat(64), scoped: "3".repeat(64) },
    pullRequestNumber: 64,
  };
  function candidate(descriptor, alterTree) {
    fs.writeFileSync(path.join(root, C341_PURPOSE_FILE), JSON.stringify(descriptor) + "\n");
    git(root, "add", C341_PURPOSE_FILE);
    if (alterTree) {
      fs.appendFileSync(path.join(root, "test-marker"), "tampered");
      git(root, "add", "test-marker");
    }
    git(root, "commit", "-m", "fixture signed purpose");
    const head = git(root, "rev-parse", "HEAD");
    const merge = git(root, "commit-tree", git(root, "rev-parse", "HEAD^{tree}"), "-p", base, "-p", head, "-m", "fixture verified merge");
    git(root, "switch", "--detach", merge);
    const push = {
      name: "push", ref: "refs/heads/main", sha: merge,
      event: { ref: "refs/heads/main", before: base, after: merge, forced: false, repository },
    };
    const pull = {
      name: "pull_request", ref: "refs/pull/64/merge", sha: merge,
      event: { number: 64, repository, pull_request: { base: { ref: "main", sha: base, repo: repository }, head: { sha: head, repo: repository } } },
    };
    return { push, pull };
  }
  return { root, unsigned, signing, publicKey, base, candidate };
}

test("C341 verifies immutable PR and ordinary main merge trees in disposable custody only", async (t) => {
  const { root, unsigned, signing, publicKey, candidate } = await fixture(t);
  const descriptor = await signCatalogEnvelope(unsigned, signing);
  const { pull, push } = candidate(descriptor);
  for (const context of [pull, push]) {
    const result = await qualifyC341PurposeInTest({ root, context, now, keyId, publicKey });
    assert.equal(result.type, "C341_DISPOSABLE_TEST_ONLY");
    assert.equal(result.executionAuthority, false);
    assert.equal(result.descriptor.core.publicationAllowed, false);
    assert.equal(result.descriptor.core.cancellationNavigationAllowed, false);
  }
  await assert.rejects(qualifyC341PurposeInTest({ root, context: { ...pull, ref: "refs/pull/65/merge" }, now, keyId, publicKey }),
    /PR_GIT_BINDING_INVALID/);
  await assert.rejects(qualifyC341PurposeInTest({ root, context: push, now: Date.parse("2027-01-11T16:00:00.000Z"), keyId, publicKey }),
    /PURPOSE_NOT_CURRENT/);
  git(root, "update-ref", "refs/remotes/origin/main", push.sha);
  await assert.rejects(qualifyC341PurposeInTest({ root, context: pull, now, keyId, publicKey }), /PR_GIT_BINDING_INVALID/);
  assert.equal(await inspectC341IntegrationPurpose(), null);
});

test("C341 refuses tampered Git projection and altered signed core", async (t) => {
  for (const alterTree of [false, true]) {
    const { root, unsigned, signing, publicKey, candidate } = await fixture(t);
    const descriptor = await signCatalogEnvelope(unsigned, signing);
    if (!alterTree) descriptor.core = { ...descriptor.core, publicationAllowed: true };
    const { pull } = candidate(descriptor, alterTree);
    await assert.rejects(qualifyC341PurposeInTest({ root, context: pull, now, keyId, publicKey }),
      alterTree ? /PURPOSE_OR_TREE_CHANGED/ : /DESCRIPTOR_INVALID/);
  }
});
