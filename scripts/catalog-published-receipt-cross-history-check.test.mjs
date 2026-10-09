import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import {
  PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION,
  PUBLISHED_RECEIPT_CROSS_HISTORY_DISPOSITION,
} from "./catalog-published-receipt-cross-history-attestation.mjs";
import {
  checkPublishedReceiptCrossHistory,
  validatePublishedReceiptCrossHistoryAttestation,
} from "./catalog-published-receipt-cross-history-check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECKER_PATH = path.join(
  ROOT,
  "scripts/catalog-published-receipt-cross-history-check.mjs",
);
const EXPECTED_CONTENT_HASH =
  "84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df";
const temporaryRoots = [];

function cloneAttestation() {
  return JSON.parse(JSON.stringify(PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION));
}

function validHexMutation(value) {
  return (value[0] === "0" ? "1" : "0") + value.slice(1);
}

function setNested(target, dottedPath, value) {
  const parts = dottedPath.split(".");
  const leaf = parts.pop();
  let cursor = target;
  for (const part of parts) cursor = cursor[part];
  cursor[leaf] = value;
}

function createTemporaryClone() {
  const parent = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "catalog-cross-history-test-"),
  );
  temporaryRoots.push(parent);
  const repository = path.join(parent, "repository");
  execFileSync("git", ["clone", "--shared", "--quiet", ROOT, repository], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
    timeout: 15_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  // The complete immutable intake snapshot is the positive historical fixture.
  const commit = PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetCommit;
  execFileSync("git", ["checkout", "--detach", "--quiet", commit], { cwd: repository });
  expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim()).toBe(commit);
  expect(execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: repository, encoding: "utf8" }).trim())
    .toBe(PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetTree);
  return repository;
}

function writeJson(relativeRoot, relativePath, mutate) {
  const absolute = path.join(relativeRoot, ...relativePath.split("/"));
  const value = JSON.parse(fs.readFileSync(absolute, "utf8"));
  mutate(value);
  fs.writeFileSync(absolute, JSON.stringify(value, null, 2) + "\n", "utf8");
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("historical published receipt cross-history attestation and separate current refusal", () => {
  it("refuses the changed current projection under the untouched historical attestation", () => {
    expect(() => checkPublishedReceiptCrossHistory(ROOT)).toThrow(/manifest bytes do not match the frozen projection/);
  });
  it("locks every provenance field and the full attestation canonical hash", () => {
    expect(PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION).toEqual({
      schemaVersion: 1,
      type: "catalog-published-receipt-cross-history-attestation",
      origin: {
        receiptToolingCommit:
          "5f5536b9ff763d2fa9505f03bdea62ee96a58964",
        deploymentSourceCommit:
          "4db542efda611018b0ee0a6d1352daa4e1bd27ff",
        deploymentSourceTree:
          "08fd67d698e9742f05b6f0b06daa1141e3c2d0b2",
        projectionModuleSha256:
          "599f7940cabaaa4e0d643a5bd42ffb7e321c22f835f92c60a424a120c92d967b",
        projectionCanonicalHash:
          "d7acf12eae64198150dcc440a2601dc4a05bcec974909fde4349f6f61f60474b",
        contentProjectionCanonicalHash:
          "84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df",
      },
      intake: {
        targetCommit: "da15f6b832c7a4c56f22af2dcf7e5c40a74a41b8",
        targetTree: "385f9616716ae67f8923bfef733a49157a8541ba",
        contentProjectionCanonicalHash:
          "84b51660e6711457aec7c8291d1b2acc8ab47645f463c4cea1960d1a9544e1df",
        consumerActivation: "none",
      },
    });
    expect(sha256Canonical(PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION))
      .toBe("c0f89f65a5636e6a3e563f3ba89043b7b656238bc0425718c89a5f81680176da");
  });

  it("recomputes the exact frozen and live content projections deterministically", () => {
    const repository = createTemporaryClone();
    const first = checkPublishedReceiptCrossHistory(repository);
    const second = checkPublishedReceiptCrossHistory(repository);

    expect(second).toEqual(first);
    expect(first).toEqual({
      schemaVersion: 1,
      type: "catalog-published-receipt-cross-history-check-result",
      targetCommit: "da15f6b832c7a4c56f22af2dcf7e5c40a74a41b8",
      targetTree: "385f9616716ae67f8923bfef733a49157a8541ba",
      originDeploymentSourceCommit:
        "4db542efda611018b0ee0a6d1352daa4e1bd27ff",
      attestationCanonicalHash:
        "c0f89f65a5636e6a3e563f3ba89043b7b656238bc0425718c89a5f81680176da",
      contentProjectionCanonicalHash: EXPECTED_CONTENT_HASH,
      pageCount: 18,
      claimShardCount: 18,
      appStoreClaimCount: 5,
      pageClaimCount: 1065,
      appVersion: "2.1.7",
      appBuild: "83",
      consumerActivation: "none",
      disposition: PUBLISHED_RECEIPT_CROSS_HISTORY_DISPOSITION,
    });
  });

  const fieldMutations = [
    ["schemaVersion", 2],
    ["type", "catalog-published-receipt-cross-history-attestation-drift"],
    [
      "origin.receiptToolingCommit",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.origin.receiptToolingCommit,
      ),
    ],
    [
      "origin.deploymentSourceCommit",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.origin.deploymentSourceCommit,
      ),
    ],
    [
      "origin.deploymentSourceTree",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.origin.deploymentSourceTree,
      ),
    ],
    [
      "origin.projectionModuleSha256",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.origin.projectionModuleSha256,
      ),
    ],
    [
      "origin.projectionCanonicalHash",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.origin.projectionCanonicalHash,
      ),
    ],
    [
      "origin.contentProjectionCanonicalHash",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.origin
          .contentProjectionCanonicalHash,
      ),
    ],
    [
      "intake.targetCommit",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetCommit,
      ),
    ],
    [
      "intake.targetTree",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetTree,
      ),
    ],
    [
      "intake.contentProjectionCanonicalHash",
      validHexMutation(
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake
          .contentProjectionCanonicalHash,
      ),
    ],
    ["intake.consumerActivation", "receipt-consumer"],
  ];

  it.each(fieldMutations)(
    "fails closed when the locked %s field is mutated",
    (field, value) => {
      const candidate = cloneAttestation();
      setNested(candidate, field, value);
      expect(() => checkPublishedReceiptCrossHistory(ROOT, candidate)).toThrow(
        /published receipt cross-history check:/,
      );
    },
  );

  it.each([
    ["top-level", (candidate) => {
      candidate.unexpected = true;
    }],
    ["origin", (candidate) => {
      candidate.origin.unexpected = true;
    }],
    ["intake", (candidate) => {
      candidate.intake.unexpected = true;
    }],
  ])("rejects an unknown %s key", (_field, mutate) => {
    const candidate = cloneAttestation();
    mutate(candidate);
    expect(() =>
      validatePublishedReceiptCrossHistoryAttestation(candidate)).toThrow(
      /unexpected or missing keys/,
    );
  });

  it("rejects a current page byte drift from the frozen projection", () => {
    const repository = createTemporaryClone();
    fs.appendFileSync(path.join(repository, "site/404.html"), "\n", "utf8");
    expect(() => checkPublishedReceiptCrossHistory(repository)).toThrow(
      /page bytes do not match manifest/,
    );
  });

  it("rejects a current claim-shard byte drift from the frozen projection", () => {
    const repository = createTemporaryClone();
    fs.appendFileSync(
      path.join(
        repository,
        "catalog/evidence/published-claim-shards/404.json",
      ),
      "\n",
      "utf8",
    );
    expect(() => checkPublishedReceiptCrossHistory(repository)).toThrow(
      /claim shard bytes do not match manifest/,
    );
  });

  it("ignores hostile replacement refs and caller-controlled Git environment", () => {
    const repository = createTemporaryClone();
    const pagePath = path.join(repository, "site/404.html");
    const originalPage = fs.readFileSync(pagePath);
    fs.appendFileSync(pagePath, "\nreplacement-ref-drift\n", "utf8");
    execFileSync("/usr/bin/git", ["add", "site/404.html"], {
      cwd: repository,
      stdio: ["ignore", "pipe", "pipe"],
    });
    execFileSync(
      "/usr/bin/git",
      [
        "-c", "user.name=Cross History Fixture",
        "-c", "user.email=fixture@example.invalid",
        "commit", "--quiet", "-m", "hostile replacement fixture",
      ],
      {
        cwd: repository,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const replacementCommit = execFileSync(
      "/usr/bin/git",
      ["rev-parse", "HEAD"],
      { cwd: repository, encoding: "utf8" },
    ).trim();
    fs.writeFileSync(pagePath, originalPage);
    execFileSync(
      "/usr/bin/git",
      [
        "replace",
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetCommit,
        replacementCommit,
      ],
      {
        cwd: repository,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const replacedRead = execFileSync(
      "/usr/bin/git",
      [
        "cat-file",
        "blob",
        PUBLISHED_RECEIPT_CROSS_HISTORY_ATTESTATION.intake.targetCommit
          + ":site/404.html",
      ],
      { cwd: repository, encoding: "utf8" },
    );
    expect(replacedRead).toContain("replacement-ref-drift");

    const priorGitDirectory = process.env.GIT_DIR;
    const priorReplaceSetting = process.env.GIT_NO_REPLACE_OBJECTS;
    process.env.GIT_DIR = path.join(repository, "caller-controlled-git-dir");
    process.env.GIT_NO_REPLACE_OBJECTS = "0";
    try {
      expect(checkPublishedReceiptCrossHistory(repository)
        .contentProjectionCanonicalHash).toBe(EXPECTED_CONTENT_HASH);
    } finally {
      if (priorGitDirectory === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = priorGitDirectory;
      if (priorReplaceSetting === undefined) {
        delete process.env.GIT_NO_REPLACE_OBJECTS;
      } else {
        process.env.GIT_NO_REPLACE_OBJECTS = priorReplaceSetting;
      }
    }
  });

  it("rejects current proof bytes unless placeholders remain exact missing/null", () => {
    const repository = createTemporaryClone();
    writeJson(
      repository,
      "catalog/evidence/published-pages-delivery-proof.json",
      (proof) => {
        proof.capturedAt = "2026-08-20T00:00:00.000Z";
      },
    );
    expect(() => checkPublishedReceiptCrossHistory(repository)).toThrow(
      /must remain the exact missing\/null placeholder/,
    );
  });

  it("rejects a symlink root before reading projection inputs", () => {
    const parent = fs.mkdtempSync(
      path.join(fs.realpathSync(os.tmpdir()), "catalog-cross-history-link-"),
    );
    temporaryRoots.push(parent);
    const linkedRoot = path.join(parent, "repository-link");
    fs.symlinkSync(ROOT, linkedRoot, "dir");
    expect(() => checkPublishedReceiptCrossHistory(linkedRoot)).toThrow(
      /canonical non-symlink directory/,
    );
  });

  it("rejects a symlink in a live projection input path", () => {
    const repository = createTemporaryClone();
    const original = path.join(repository, "site/404.html");
    const backing = path.join(repository, "site/404.backing.html");
    fs.renameSync(original, backing);
    fs.symlinkSync("404.backing.html", original);
    expect(() => checkPublishedReceiptCrossHistory(repository)).toThrow(
      /projection input path contains a symlink/,
    );
  });

  it("rejects a manifest path drift before any derived path can be read", () => {
    const repository = createTemporaryClone();
    writeJson(
      repository,
      "catalog/evidence/published-factual-claims.json",
      (manifest) => {
        manifest.claimShards[0].path = "../../outside.json";
      },
    );
    expect(() => checkPublishedReceiptCrossHistory(repository)).toThrow(
      /manifest bytes do not match the frozen projection/,
    );
  });

  it("offers no CLI path or ref override", () => {
    const result = spawnSync(
      process.execPath,
      [CHECKER_PATH, "--root", "/tmp", "--ref", "HEAD"],
      {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
        timeout: 10_000,
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/accepts no arguments or path\/ref overrides/);
    expect(result.stdout).toBe("");
  });
});
