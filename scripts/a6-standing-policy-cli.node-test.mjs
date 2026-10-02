// Run only through the exact governed harness (it needs the staged candidate runtime).
//
// The capture standing policy is produced by the production operator commands, each run as its own
// process exactly as an operator runs them — `standing-core`, `standing-review`, `standing-judge`,
// `standing-assemble` — and the policy they write then carries a whole authority through the
// production `core` → `review` → `judge` → `assemble` commands. Role credentials are TEST files
// provisioned by the runtime's own `provisionExternalCatalogTrust` and loaded only through the
// runtime's `loadOfficialHostSigningContext` (the same custody the commands use); this file reads
// public bindings and never signs. Nothing is issued, installed or sent.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { validateUnsignedA6Authority } from "../shared/a6BoundedPilotAuthority.js";
import { validateA6CaptureStandingPolicy } from "../shared/a6CaptureStandingPolicy.js";
import { makePolicy, signingMaterial } from "../worker/src/routes/catalogControlA6AuthorityTestSupport.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "scripts/a6-authority-issuance.mjs");
const RUNTIME = process.env.CC_WATCHER_RUNTIME;

function protectedJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  return file;
}
function cli(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
function ok(args) {
  const result = cli(args);
  assert.equal(result.status, 0, `${args[0]}: ${result.stderr}`);
  return JSON.parse(fs.readFileSync(JSON.parse(result.stdout).output, "utf8"));
}

test("standing-core → standing-review → standing-judge → standing-assemble, then core → review → judge → assemble", async () => {
  // Only the exact lane runs this file, and it always stages the candidate runtime: a missing one is a harness fault.
  assert.ok(RUNTIME, "CC_WATCHER_RUNTIME (the staged candidate runtime) is required");
  const runtime = fs.realpathSync(RUNTIME);
  const integrity = await import(pathToFileURL(path.join(runtime, "lib/runtime-package-integrity.mjs")).href);
  const runtimeRootHash = integrity.verifyRuntimePackageIntegrity({ root: runtime }).rootHash;
  const tooling = await import(pathToFileURL(path.join(runtime, "lib/authenticated-role-tooling.mjs")).href);
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "a6-standing-cli-")));
  fs.chmodSync(work, 0o700);
  const stateRoot = path.join(work, "state");
  fs.mkdirSync(stateRoot, { mode: 0o700 });
  try {
    // TEST trust through the runtime's own provisioning; the credentials stay in this directory.
    const provisioned = tooling.provisionExternalCatalogTrust({ targetDirectory: path.join(work, "trust"), stateRoot });
    const trustPolicy = { trustStorePath: provisioned.officialHostTrustStorePath, expectedTrustStoreHash: provisioned.officialHostTrustStoreCanonicalHash };
    const credential = { reviewer: provisioned.reviewerSigningCredentialPath, judge: provisioned.judgeSigningCredentialPath };
    const roleKeys = {};
    for (const role of ["reviewer", "judge"]) {
      const context = tooling.loadOfficialHostSigningContext({ role, credentialPath: credential[role], trustPolicy, stateRoot });
      roleKeys[role] = { credentialId: context.trustedKey.credentialId, principalId: context.trustedKey.principalId,
        publicKeySpkiBase64: context.trustedKey.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
        trustStoreSha256: context.trustStore.canonicalHash, validFrom: new Date(context.trustedKey.validFromMs).toISOString(),
        validUntil: new Date(context.trustedKey.validUntilMs).toISOString() };
    }
    // A schema-2 draft whose standing policy is still the template's placeholder.
    const base = await makePolicy(await signingMaterial(), { standingPolicy: { PLACEHOLDER_SIGNED_A6_CAPTURE_STANDING_POLICY_SCHEMA_3: "pending" } });
    const draft = { ...base, runtimeRootHash, stateRoot, roleKeys, allocation: { ...base.allocation, runtimeRootHash },
      roles: { ...base.roles, reviewerPrincipalId: roleKeys.reviewer.principalId, judgePrincipalId: roleKeys.judge.principalId },
      watcherEnvironment: { ...base.watcherEnvironment,
      CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: trustPolicy.trustStorePath, CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: trustPolicy.expectedTrustStoreHash } };
    const file = (name) => path.join(work, name);
    protectedJson(file("draft-policy.json"), draft);
    protectedJson(file("scoped-run.json"), { schemaVersion: 1, type: "production-scoped-run", maintenanceRoot: path.join(work, "m"), owner: "catalystcash-mac-cycle",
      epoch: 1, policyFile: file("issuance-policy.json"), nativeReleaseDirectory: path.join(work, "n"), endpoint: "https://api.catalystcash.app/x",
      reportCredentialRef: "keychain:catalystcash-scoped-report", timeoutMs: 30_000 });
    const windowStart = new Date(Date.now() - 60_000).toISOString();
    const windowEnd = new Date(Date.now() + 8 * 86_400_000).toISOString();

    // Scoped standing credentials, provisioned by the production command (TEST keys, disposable directory).
    const standingDirectory = path.join(work, "standing-keys");
    const provision = cli(["standing-provision", "--directory", standingDirectory, "--reviewer-principal", roleKeys.reviewer.principalId,
      "--judge-principal", roleKeys.judge.principalId, "--valid-from", new Date(Date.now() - 120_000).toISOString(),
      "--valid-until", new Date(Date.now() + 9 * 86_400_000).toISOString()]);
    assert.equal(provision.status, 0, provision.stderr);
    const { trustFile, trustStoreSha256 } = JSON.parse(provision.stdout).output;
    const standingCredential = { reviewer: path.join(standingDirectory, "a6-standing-reviewer-signing-credential.json"),
      judge: path.join(standingDirectory, "a6-standing-judge-signing-credential.json") };

    const core = ok(["standing-core", "--policy", file("draft-policy.json"), "--policy-id", "two-card-standing-cli-test", "--scoped-run", file("scoped-run.json"),
      "--standing-trust", trustFile, "--standing-trust-sha256", trustStoreSha256,
      "--window-start", windowStart, "--window-end", windowEnd, "--max-renewals", "6", "--output", file("standing-core.json")]);
    assert.deepEqual([core.ownerPrincipalId, core.ownerEpoch, core.maxRenewals, core.schemaVersion], ["catalystcash-mac-cycle", 1, 6, 2]);
    assert.notEqual(core.roleKeys.judge.publicKeySpkiBase64, roleKeys.judge.publicKeySpkiBase64);
    const role = (command, credentialPath, extra = []) => ["--policy", file("draft-policy.json"), "--standing-core", file("standing-core.json"),
      "--standing-trust", trustFile, "--credential", credentialPath, ...extra, "--output", file(`${command}.json`)];

    // Role separation and scoped custody, enforced by the commands themselves before anything is signed.
    assert.match(cli(["standing-judge", ...role("standing-judge-early", standingCredential.judge)]).stderr, /requires --reviewer-authorization/);
    assert.match(cli(["standing-review", ...role("standing-review-wrong", standingCredential.judge)]).stderr, /PATH_UNSAFE/);
    // An official-host credential can never sign a standing authorization.
    assert.match(cli(["standing-review", ...role("standing-review-official", credential.reviewer)]).stderr, /PATH_UNSAFE/);
    assert.equal(fs.existsSync(file("standing-review-wrong.json")), false);

    const reviewer = ok(["standing-review", ...role("standing-review", standingCredential.reviewer)]);
    assert.equal(reviewer.role, "REVIEWER");
    assert.match(cli(["standing-judge", ...role("standing-judge-wrong", standingCredential.reviewer, ["--reviewer-authorization", file("standing-review.json")])]).stderr,
      /PATH_UNSAFE/);
    const judge = ok(["standing-judge", ...role("standing-judge", standingCredential.judge, ["--reviewer-authorization", file("standing-review.json")])]);
    assert.equal(judge.role, "JUDGE");
    const policy = ok(["standing-assemble", "--policy", file("draft-policy.json"), "--standing-core", file("standing-core.json"),
      "--reviewer-authorization", file("standing-review.json"), "--judge-authorization", file("standing-judge.json"), "--output", file("issuance-policy.json")]);
    await validateA6CaptureStandingPolicy(policy.standingPolicy, { subject: policy, officialRoleKeys: policy.roleKeys });
    // Write-once: the same output path cannot be overwritten with different bytes.
    assert.notEqual(cli(["standing-core", "--policy", file("draft-policy.json"), "--policy-id", "other-policy", "--scoped-run", file("scoped-run.json"),
      "--standing-trust", trustFile, "--standing-trust-sha256", trustStoreSha256, "--window-start", windowStart,
      "--window-end", windowEnd, "--max-renewals", "6", "--output", file("standing-core.json")]).status, 0);

    // The policy the commands wrote carries an authority through the production commands.
    ok(["core", "--policy", file("issuance-policy.json"), "--output", file("authority-core.json")]);
    const roleArgs = (who, extra = []) => ["--runtime", runtime, "--policy", file("issuance-policy.json"), "--authority-core", file("authority-core.json"),
      "--credential", credential[who], ...extra, "--output", file(`${who}-packet.json`)];
    ok(["review", ...roleArgs("reviewer")]);
    ok(["judge", ...roleArgs("judge", ["--reviewer-packet", file("reviewer-packet.json")])]);
    const authority = ok(["assemble", "--policy", file("issuance-policy.json"), "--authority-core", file("authority-core.json"),
      "--reviewer-packet", file("reviewer-packet.json"), "--judge-packet", file("judge-packet.json"), "--output", file("request.json")]);
    await validateUnsignedA6Authority(authority, policy);
    assert.deepEqual(authority.standingPolicy, policy.standingPolicy);

    // The template placeholder, by contrast, cannot carry an authority: the gap this closes.
    ok(["core", "--policy", file("draft-policy.json"), "--output", file("draft-core.json")]);
    const draftRole = (who, extra = []) => ["--runtime", runtime, "--policy", file("draft-policy.json"), "--authority-core", file("draft-core.json"),
      "--credential", credential[who], ...extra, "--output", file(`draft-${who}.json`)];
    ok(["review", ...draftRole("reviewer")]);
    ok(["judge", ...draftRole("judge", ["--reviewer-packet", file("draft-reviewer.json")])]);
    const refused = cli(["assemble", "--policy", file("draft-policy.json"), "--authority-core", file("draft-core.json"),
      "--reviewer-packet", file("draft-reviewer.json"), "--judge-packet", file("draft-judge.json"), "--output", file("draft-request.json")]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /a6_standing_invalid/);
    // The written policy differs from the draft only by its signed standing policy.
    const { standingPolicy: _signed, ...rest } = policy;
    const { standingPolicy: _placeholder, ...draftRest } = draft;
    assert.deepEqual(rest, draftRest);
    assert.notEqual(crypto.createHash("sha256").update(JSON.stringify(policy.standingPolicy)).digest("hex"),
      crypto.createHash("sha256").update(JSON.stringify(draft.standingPolicy)).digest("hex"));
  } finally {
    const writable = (target) => {
      const stat = fs.lstatSync(target);
      fs.chmodSync(target, stat.isDirectory() ? 0o700 : 0o600);
      if (stat.isDirectory()) for (const child of fs.readdirSync(target)) writable(path.join(target, child));
    };
    writable(work);
    fs.rmSync(work, { recursive: true, force: true });
  }
});
