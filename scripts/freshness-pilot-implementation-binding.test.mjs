// Protected implementation identity is distinct from the product snapshot; no live authority is created.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { captureExactInputs } from "./freshness-exact-tuple.mjs";
import { loadVerifiedEnvironmentModule } from "./freshness-pilot-environment-loader.mjs";
import {
  ANCHOR_RENEWAL_CONFIG, readAnchorRenewalConfiguration, runConfiguredRenewalCommand,
} from "./freshness-pilot-anchor-renewal.mjs";
import { runPilotDailyCycleCommand } from "./freshness-pilot-daily-cycle.mjs";

const roots = [];
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const temporary = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pilot-implementation-binding-")));
  fs.chmodSync(root, 0o700); roots.push(root); return root;
};
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function configuration(root, overrides = {}) {
  const value = {
    schemaVersion: 1, type: "pilot-anchor-renewal", activation: "INACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: path.join(root, "uncreated-state"), ledgerPath: path.join(root, "uncreated-ledger.jsonl"),
    appSnapshotCommit: "a".repeat(40), ownerPrincipalId: "fixture-owner", ownerEpoch: 1,
    expectedHosts: ["one.example.test", "two.example.test"], expectedSourceCount: 2, maximumStarts: 4,
    environmentModule: null, environmentModuleSha256: null, delegation: null, revocation: null, ...overrides,
  };
  fs.writeFileSync(path.join(root, ANCHOR_RENEWAL_CONFIG), JSON.stringify(value), { mode: 0o600 });
  return value;
}
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8",
  env: { ...process.env, GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@example.test" } }).trim();
function repository(environmentSource = "import { VALUE } from './dependency.mjs';\nexport const loaded = VALUE;\n") {
  const root = temporary();
  git(root, "init", "-q");
  fs.mkdirSync(path.join(root, "scripts"));
  const packages = { "node_modules/jsdom": { version: "1.0.0", integrity: "sha512-jsdom" },
    "node_modules/typescript": { version: "5.0.0", integrity: "sha512-typescript" } };
  fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages: { "": {}, ...packages } }));
  fs.writeFileSync(path.join(root, ".gitignore"), "node_modules/\n");
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.writeFileSync(path.join(root, "node_modules", ".package-lock.json"), JSON.stringify({ lockfileVersion: 3, packages }));
  for (const [name, record] of Object.entries(packages)) {
    fs.mkdirSync(path.join(root, name));
    fs.writeFileSync(path.join(root, name, "package.json"), JSON.stringify({ version: record.version }));
  }
  const module = path.join(root, "scripts", "environment.mjs");
  fs.writeFileSync(module, environmentSource);
  fs.writeFileSync(path.join(root, "scripts", "dependency.mjs"), "export const VALUE = 'reviewed';\n");
  git(root, "add", "-A"); git(root, "commit", "-q", "-m", "fixture");
  const commit = git(root, "rev-parse", "HEAD");
  return { root, commit, module, config: { schemaVersion: 2, appSnapshotCommit: "a".repeat(40),
    implementationCommit: commit, implementationInputDigest: captureExactInputs(root, commit).digest,
    environmentModule: module, environmentModuleSha256: sha(module) } };
}

describe("versioned protected implementation binding", () => {
  it("retains the exact legacy schema1 key contract and rejects silently added implementation fields", () => {
    const root = temporary();
    configuration(root);
    expect(readAnchorRenewalConfiguration(root)).toMatchObject({ schemaVersion: 1, appSnapshotCommit: "a".repeat(40) });
    for (const extra of [{ implementationCommit: "b".repeat(40) }, { implementationInputDigest: "c".repeat(64) }]) {
      configuration(root, extra);
      expect(() => readAnchorRenewalConfiguration(root)).toThrow(expect.objectContaining({ code: "RENEWAL_CONFIGURATION_INVALID" }));
    }
  });
  it("reads protected schema2 with a separate implementation commit and exact input digest", () => {
    const root = temporary();
    configuration(root, { schemaVersion: 2, implementationCommit: "b".repeat(40), implementationInputDigest: "c".repeat(64) });
    const config = readAnchorRenewalConfiguration(root);
    expect(config).toMatchObject({ schemaVersion: 2, appSnapshotCommit: "a".repeat(40),
      implementationCommit: "b".repeat(40), implementationInputDigest: "c".repeat(64) });
    expect(Object.isFrozen(config)).toBe(true);
  });
  it("refuses missing, malformed, unknown and extra schema2 fields", () => {
    const root = temporary();
    const valid = { schemaVersion: 2, implementationCommit: "b".repeat(40), implementationInputDigest: "c".repeat(64) };
    for (const overrides of [{ implementationCommit: undefined }, { implementationInputDigest: undefined },
      { implementationCommit: "B".repeat(40) }, { implementationInputDigest: "c".repeat(63) },
      { implementationInputDigest: null }, { schemaVersion: 3 }, { unexpected: true }]) {
      configuration(root, { ...valid, ...overrides });
      expect(() => readAnchorRenewalConfiguration(root)).toThrow(expect.objectContaining({ code: "RENEWAL_CONFIGURATION_INVALID" }));
    }
    fs.writeFileSync(path.join(root, ANCHOR_RENEWAL_CONFIG), "null");
    expect(() => readAnchorRenewalConfiguration(root)).toThrow(expect.objectContaining({ code: "RENEWAL_CONFIGURATION_INVALID" }));
  });
  it("loads the exact implementation closure independently of the product snapshot label", async () => {
    const repo = repository();
    const loaded = await loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root });
    expect(loaded.module.loaded).toBe("reviewed");
    expect(loaded.checkout).toMatchObject({ commit: repo.commit, digest: repo.config.implementationInputDigest });
    expect(loaded.checkout.commit).not.toBe(repo.config.appSnapshotCommit);
    // This proves only the implementation closure. Application/authority verification is a later gate.
  });
  it("keeps schema1's application-as-implementation behavior", async () => {
    const repo = repository();
    const config = { schemaVersion: 1, appSnapshotCommit: repo.commit,
      environmentModule: repo.module, environmentModuleSha256: sha(repo.module) };
    expect((await loadVerifiedEnvironmentModule(config, { checkoutRoot: repo.root })).module.loaded).toBe("reviewed");
    await expect(loadVerifiedEnvironmentModule({ ...config, appSnapshotCommit: "b".repeat(40) }, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "PILOT_CHECKOUT_NOT_SNAPSHOT" });
  });
  it("refuses a wrong implementation commit or input digest before module execution", async () => {
    const repo = repository("throw new Error('MODULE_MUST_NOT_EXECUTE');\n");
    await expect(loadVerifiedEnvironmentModule({ ...repo.config, implementationCommit: "b".repeat(40) }, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "PILOT_CHECKOUT_NOT_SNAPSHOT" });
    await expect(loadVerifiedEnvironmentModule({ ...repo.config, implementationInputDigest: "0".repeat(64) }, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "PILOT_IMPLEMENTATION_CLOSURE_MISMATCH" });
  });
  it("refuses schema downgrade, mixed identity fields and malformed direct loader inputs before import", async () => {
    const repo = repository("throw new Error('MODULE_MUST_NOT_EXECUTE');\n");
    for (const overrides of [{ schemaVersion: 1 }, { schemaVersion: undefined }, { schemaVersion: 3 },
      { implementationCommit: null }, { implementationInputDigest: undefined }, { implementationInputDigest: 5 }]) {
      await expect(loadVerifiedEnvironmentModule({ ...repo.config, ...overrides }, { checkoutRoot: repo.root }))
        .rejects.toMatchObject({ code: "PILOT_IMPLEMENTATION_BINDING_INVALID" });
    }
  });
  it("rejects tracked dependency drift even with the original implementation tuple", async () => {
    const repo = repository("throw new Error('MODULE_MUST_NOT_EXECUTE');\n");
    fs.appendFileSync(path.join(repo.root, "scripts", "dependency.mjs"), "// drift\n");
    await expect(loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "PILOT_CHECKOUT_NOT_SNAPSHOT" });
  });
  it("rechecks the same captured implementation identity across an asynchronous import", async () => {
    const key = "pilotBinding" + crypto.randomUUID().replaceAll("-", "");
    const repo = repository("await globalThis[" + JSON.stringify(key) + "]();\nexport const loaded = 'reviewed';\n");
    globalThis[key] = async () => {
      await Promise.resolve();
      repo.config.implementationCommit = "b".repeat(40);
      repo.config.implementationInputDigest = "0".repeat(64);
    };
    try {
      const loaded = await loadVerifiedEnvironmentModule(repo.config, { checkoutRoot: repo.root });
      expect(loaded.checkout.commit).toBe(repo.commit);
      expect(loaded.checkout.digest).toBe(captureExactInputs(repo.root, repo.commit).digest);
    } finally { delete globalThis[key]; }
  });
  it("rejects tracked bytes changed during import under schema2", async () => {
    const repo = repository();
    fs.writeFileSync(repo.module, "import fs from 'node:fs';\nfs.appendFileSync(" +
      JSON.stringify(path.join(repo.root, "scripts", "dependency.mjs")) + ", '// changed\\n');\n");
    git(repo.root, "commit", "-q", "-am", "self-editing fixture");
    repo.commit = git(repo.root, "rev-parse", "HEAD");
    const config = { ...repo.config, implementationCommit: repo.commit,
      implementationInputDigest: captureExactInputs(repo.root, repo.commit).digest, environmentModuleSha256: sha(repo.module) };
    await expect(loadVerifiedEnvironmentModule(config, { checkoutRoot: repo.root }))
      .rejects.toMatchObject({ code: "PILOT_CHECKOUT_CHANGED_DURING_LOAD" });
  });
  it("keeps both production commands at preclaim HOLD without importing, claiming or mutating state", async () => {
    const root = temporary(), marker = path.join(root, "imported");
    const module = path.join(root, "poison-environment.mjs");
    fs.writeFileSync(module, "import fs from 'node:fs';\nfs.writeFileSync(" + JSON.stringify(marker) + ", 'bad');\n");
    configuration(root, { schemaVersion: 2, activation: "ACTIVE", environmentModule: module,
      environmentModuleSha256: sha(module), implementationCommit: "b".repeat(40), implementationInputDigest: "c".repeat(64) });
    const config = readAnchorRenewalConfiguration(root);
    fs.mkdirSync(config.stateRoot, { mode: 0o700 });
    const before = fs.readdirSync(root).sort();
    for (const result of [await runConfiguredRenewalCommand({ root, config }),
      await runPilotDailyCycleCommand({ root })]) {
      expect(result).toMatchObject({ code: 78, preclaim: { status: "HOLD", claimCreated: false, launchAllowed: false } });
    }
    expect(fs.existsSync(marker)).toBe(false);
    expect(fs.readdirSync(root).sort()).toEqual(before);
    expect(fs.readdirSync(config.stateRoot)).toEqual([]);
    expect(fs.existsSync(config.ledgerPath)).toBe(false);
  });
});
