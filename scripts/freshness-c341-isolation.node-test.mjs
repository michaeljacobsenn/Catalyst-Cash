import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { C341_ISOLATED_PATHS, C341_ISOLATED_SCHEDULES, c341IsolatedTargetDigest } from "../shared/c341IsolatedPilotTarget.js";
import { hashCatalogValueSync } from "../shared/catalogValueHash.js";
import { c341IsolatedRuntimeTrust, productionExecutableInputSourceBytes } from "./executable-runtime-inputs.mjs";
import { c341IsolatedDatabaseProof } from "./worker-c341-isolated-release-target.mjs";
import { verifyK1WorkerPermit } from "./worker-k1-release-permit.mjs";

const root = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/u, "");
const source = fileURLToPath(new URL("../shared/c341IsolatedPilotTarget.js", import.meta.url));
const originalTarget = fs.readFileSync(source, "utf8");
const catalogKeySource = fs.readFileSync(new URL("../shared/catalogSigningKeys.js", import.meta.url));
const sha = value => createHash("sha256").update(value).digest("hex");
const core = "b".repeat(64);
const publicBytes = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ type: "spki", format: "der" });
const identity = {
  accountId: "3dd82966616ac69a088bd19f7f96eb3d", workerId: "0123456789abcdef0123456789abcdef",
  workerName: "disposable-pilot-fixture", origin: "https://disposable-pilot-fixture.fixture.workers.dev",
  databaseId: "f1000000-0000-4000-8000-000000000001", rateLimiterNamespaceId: "fedcba9876543210fedcba9876543210",
  migrationSha256: "4".repeat(64), routesSha256: hashCatalogValueSync(C341_ISOLATED_PATHS),
  schedules: C341_ISOLATED_SCHEDULES, signingPublicSpkiSha256: sha(publicBytes),
  inertBasisSha256: "5".repeat(64), stopPolicySha256: "6".repeat(64),
};
const publicKeySpki = publicBytes.toString("base64url");
const sourceFor = (entry = { identity, purposeCoreId: core, publicKeySpki }) => originalTarget.replace(
  "export const C341_ISOLATED_TARGET = null;", "export const C341_ISOLATED_TARGET = Object.freeze(" + JSON.stringify(entry) + ");");
const purpose = {
  purposeCoreId: core, descriptorSha256: "a".repeat(64), assignmentIdentity: "c".repeat(64),
  lifecycleId: "a6-" + "e".repeat(64), mode: "ACTIVE", bootstrapFrom: "2027-01-11T14:00:00.000Z",
  bootstrapUntil: "2027-01-11T16:00:00.000Z", recoveryUntil: "2027-01-19T16:00:00.000Z",
  revokeFrom: "2027-01-11T14:00:00.000Z", revokeUntil: "2027-01-19T16:00:00.000Z",
  days: Array.from({ length: 7 }, (_, index) => {
    const date = "2027-01-" + (12 + index);
    return { date, from: date + "T14:00:00.000Z", monitorFrom: date + "T14:30:00.000Z", until: date + "T16:00:00.000Z" };
  }),
};

test("raw isolated Worker accepts only its exact origin, method, target database and role configuration", async () => {
  const built = await build({ absWorkingDir: root, entryPoints: ["worker/src/c341Pilot.js"], bundle: true, write: false,
    platform: "node", format: "esm", plugins: [{ name: "c341-disposable-target", setup(builder) {
      builder.onLoad({ filter: /\/c341IsolatedPilotTarget\.js$/ }, args => {
        assert.equal(args.path, source);
        assert.match(originalTarget, /^export const C341_ISOLATED_TARGET = null;$/mu);
        return { contents: sourceFor(), loader: "js" };
      });
    } }] });
  const { default: worker } = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].contents).toString("base64"));
  let identityReads = 0;
  const goodDigest = c341IsolatedTargetDigest(identity);
  const env = {
    DB: { prepare(sql) {
      identityReads += 1;
      assert.equal(sql, "SELECT target_sha256 FROM c341_pilot_database_identity WHERE singleton = 1");
      return { first: () => ({ target_sha256: goodDigest }) };
    } },
    RATE_LIMITER: {},
    CF_VERSION_METADATA: { id: "fa000000-0000-4000-8000-000000000001", timestamp: purpose.bootstrapFrom },
    CATALOG_K1_SUPERVISED_PILOT_PURPOSE_SHA256: JSON.stringify(purpose),
    CATALOG_A6_AUTHORITY_TOKEN: "a".repeat(48), CATALOG_A6_AUTHORITY_CONTROL_TOKEN: "b".repeat(48),
    CATALOG_A6_COMPILER_DELIVERY_TOKEN: "c".repeat(48), CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: "d".repeat(48),
    CATALOG_CONTROL_SCOPED_REPORT_TOKEN: "e".repeat(48), CATALOG_CONTROL_STATUS_TOKEN: "f".repeat(48),
  };
  const witness = "/api/admin/catalog-control/a6-authority-witness";
  assert.equal(await worker.fetch(new Request(identity.origin + witness, { method: "POST" }), env).then(r => r.status), 405);
  assert.equal(await worker.fetch(new Request("https://alias.invalid" + witness), env).then(r => r.status), 404);
  assert.equal(await worker.fetch(new Request(identity.origin + "/api/catalog"), env).then(r => r.status), 404);
  assert.equal(await worker.fetch(new Request(identity.origin + witness), { ...env, OTHER_BINDING: true }).then(r => r.status), 503);
  assert.equal(identityReads, 0);
  assert.equal(await worker.fetch(new Request(identity.origin + witness), { ...env,
    DB: { prepare: () => ({ first: () => ({ target_sha256: "0".repeat(64) }) }) } }).then(r => r.status), 503);
  assert.equal(await worker.fetch(new Request(identity.origin + witness), env).then(r => r.status), 401);
  assert.equal(identityReads, 1);
  const headers = { Authorization: "Bearer " + env.CATALOG_CONTROL_STATUS_TOKEN };
  assert.equal(await worker.fetch(new Request(identity.origin + witness, { headers }), env).then(r => r.status), 400);
  assert.equal(await worker.fetch(new Request(identity.origin + "/api/admin/catalog-control/a6-compiler-delivery",
    { method: "POST" }), env).then(r => r.status), 503);
});

test("sealed native authority and floor use the isolated key while catalog trust is identical", () => {
  const trust = c341IsolatedRuntimeTrust(Buffer.from(sourceFor()), catalogKeySource);
  assert.equal(trust.publicKeySpki, publicKeySpki);
  assert.equal(trust.purposeCoreId, core);
  assert.throws(() => c341IsolatedRuntimeTrust(Buffer.from(sourceFor({ identity: { ...identity,
    signingPublicSpkiSha256: "a".repeat(64) }, purposeCoreId: core, publicKeySpki })), catalogKeySource));
  assert.throws(() => c341IsolatedRuntimeTrust(Buffer.from(sourceFor()), Buffer.from(publicKeySpki)));
  assert.equal(c341IsolatedRuntimeTrust(Buffer.from(originalTarget), catalogKeySource), null);
  assert.deepEqual(productionExecutableInputSourceBytes("lib/catalog-signing-keys.mjs", catalogKeySource, trust), catalogKeySource);
  for (const [runtime, source] of [["lib/bounded-pilot-authorization.mjs", "authorization"],
    ["lib/a6-authority-revocation-floor.mjs", "revocation-floor"]]) {
    const before = fs.readFileSync(new URL("./runtime-patches/bounded-executable/" + source + ".mjs", import.meta.url));
    const result = productionExecutableInputSourceBytes(runtime, before, trust).toString("utf8");
    assert.match(result, /purposeCoreId === isolatedAuthorityTrust.purposeCoreId/u);
    assert.doesNotMatch(result, /ACTIVE_CATALOG_SIGNING_KEY_ID|PINNED_CATALOG_PUBLIC_KEYS/u);
    execFileSync(process.execPath, ["--input-type=module", "--check"], { input: result });
  }
  assert.throws(() => verifyK1WorkerPermit({ body: { c341: { targetDigest: c341IsolatedTargetDigest(identity) } } }),
    /K1_WORKER_ISOLATED_RELEASE_HELD/u);
});

test("isolated migration proof admits the exact nine source migrations and one isolated schema only", async () => {
  const migrationFiles = fs.readdirSync(root + "/worker/migrations").filter(name => /^00(?:29|3[2-9])_/u.test(name))
    .sort().map(file => "worker/migrations/" + file);
  migrationFiles.push("worker/pilot-migrations/0040_c341_isolated_pilot_identity_and_tick.sql");
  const input = { files: Object.fromEntries(migrationFiles.map(name => [name, { sha256: sha(fs.readFileSync(root + "/" + name)) }])) };
  const migrationSha256 = sha(JSON.stringify(migrationFiles.map(name => [name, input.files[name].sha256])));
  const target = { ...identity, migrationSha256, targetDigest: "a".repeat(64) };
  assert.throws(() => c341IsolatedDatabaseProof(root, { ...target, migrationSha256: "0".repeat(64) }, input),
    /MIGRATION_ROSTER_DRIFT/u);
  const verify = c341IsolatedDatabaseProof(root, target, input);
  let reads = 0;
  await assert.rejects(() => verify({ readC341Database: async query => {
    reads += 1;
    assert.match(query, /^SELECT type, name, tbl_name, sql FROM sqlite_schema/u);
    return [{ success: true, results: [], meta: { rows_written: 0, changed_db: false } }];
  } }, true), /DATABASE_BASIS_DRIFT/u);
  assert.equal(reads, 1);
});
