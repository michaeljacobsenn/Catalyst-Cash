import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildCatalogRecordWatchPackage,
  readCatalogRecordWatchPackage,
  validateCatalogRecordWatchPackage,
  writeCatalogRecordWatchPackage,
} from "./catalog-record-watch-manifest.mjs";

const GENERATED_AT = "2026-07-28T04:00:00.000Z";
const RECORD_CONTRACT_HASH = "a".repeat(64);
const tempDirectories = [];

function emptyArrayBytes() {
  return Buffer.from("[]\n");
}

function fixturePackage() {
  return buildCatalogRecordWatchPackage({
    manifestId: "catalog-record-watch-test",
    generatedAt: GENERATED_AT,
    recordContractHash: RECORD_CONTRACT_HASH,
    artifacts: [
      {
        name: "receipt-bindings.json",
        kind: "RECORD_BINDINGS",
        bytes: emptyArrayBytes(),
      },
      {
        name: "host-attestations.json",
        kind: "HOST_ATTESTATIONS",
        bytes: emptyArrayBytes(),
      },
      {
        name: "judge-acknowledgements.json",
        kind: "JUDGE_ACKNOWLEDGEMENTS",
        bytes: emptyArrayBytes(),
      },
    ],
  });
}

function makeTempDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-record-watch-test-"));
  tempDirectories.push(directory);
  return directory;
}

afterEach(() => {
  while (tempDirectories.length > 0) {
    fs.rmSync(tempDirectories.pop(), { recursive: true, force: true });
  }
});

describe("catalog record watch manifest", () => {
  it("hashes the exact artifact closure and validates it from a real directory", () => {
    const packageValue = fixturePackage();
    expect(packageValue.manifest).toMatchObject({
      schemaVersion: 1,
      type: "catalog-record-watch-manifest",
      recordContractHash: RECORD_CONTRACT_HASH,
    });
    expect(packageValue.manifest.artifacts.map((artifact) => artifact.name)).toEqual([
      "host-attestations.json",
      "judge-acknowledgements.json",
      "receipt-bindings.json",
    ]);

    const directory = makeTempDirectory();
    writeCatalogRecordWatchPackage({ directory, ...packageValue });
    const loaded = readCatalogRecordWatchPackage({
      directory,
      expectedRecordContractHash: RECORD_CONTRACT_HASH,
    });
    expect(loaded.manifest).toEqual(packageValue.manifest);
    expect(loaded.artifacts.map((artifact) => artifact.bytes.toString("utf8")))
      .toEqual(["[]\n", "[]\n", "[]\n"]);
  });

  it("rejects byte tampering, extra files, and a record-contract mismatch", () => {
    const directory = makeTempDirectory();
    writeCatalogRecordWatchPackage({ directory, ...fixturePackage() });
    fs.appendFileSync(path.join(directory, "receipt-bindings.json"), " ");

    expect(() => readCatalogRecordWatchPackage({ directory }))
      .toThrow(/artifact is not the exact bounded regular file|artifact bytes do not match/);

    const extraDirectory = makeTempDirectory();
    writeCatalogRecordWatchPackage({ directory: extraDirectory, ...fixturePackage() });
    fs.writeFileSync(path.join(extraDirectory, "unexpected.json"), "[]\n");
    expect(() => readCatalogRecordWatchPackage({ directory: extraDirectory }))
      .toThrow("package file closure differs from the manifest");

    const clean = fixturePackage();
    expect(() => validateCatalogRecordWatchPackage({
      ...clean,
      expectedRecordContractHash: "b".repeat(64),
    })).toThrow("record contract hash does not match the current catalog");
  });

  it("rejects symlinks, path escape attempts, and false content addresses", () => {
    const directory = makeTempDirectory();
    writeCatalogRecordWatchPackage({ directory, ...fixturePackage() });
    const outside = path.join(makeTempDirectory(), "outside.json");
    fs.writeFileSync(outside, "[]\n");
    const target = path.join(directory, "receipt-bindings.json");
    fs.unlinkSync(target);
    fs.symlinkSync(outside, target);
    expect(() => readCatalogRecordWatchPackage({ directory }))
      .toThrow("symlinks are prohibited");

    expect(() => buildCatalogRecordWatchPackage({
      manifestId: "catalog-record-watch-escape",
      generatedAt: GENERATED_AT,
      recordContractHash: RECORD_CONTRACT_HASH,
      artifacts: [
        {
          name: "../receipt-bindings.json",
          kind: "RECORD_BINDINGS",
          bytes: emptyArrayBytes(),
        },
        {
          name: "host-attestations.json",
          kind: "HOST_ATTESTATIONS",
          bytes: emptyArrayBytes(),
        },
        {
          name: "judge-acknowledgements.json",
          kind: "JUDGE_ACKNOWLEDGEMENTS",
          bytes: emptyArrayBytes(),
        },
      ],
    })).toThrow("artifact name is unsafe");

    expect(() => buildCatalogRecordWatchPackage({
      manifestId: "catalog-record-watch-false-address",
      generatedAt: GENERATED_AT,
      recordContractHash: RECORD_CONTRACT_HASH,
      artifacts: [
        {
          name: "receipt-bindings.json",
          kind: "RECORD_BINDINGS",
          bytes: emptyArrayBytes(),
        },
        {
          name: "host-attestations.json",
          kind: "HOST_ATTESTATIONS",
          bytes: emptyArrayBytes(),
        },
        {
          name: "judge-acknowledgements.json",
          kind: "JUDGE_ACKNOWLEDGEMENTS",
          bytes: emptyArrayBytes(),
        },
        {
          name: "captures/" + "c".repeat(64) + ".bin",
          kind: "SOURCE_CAPTURE",
          bytes: Buffer.from("captured bytes"),
        },
      ],
    })).toThrow("content-addressed artifact filename does not match its bytes");
  });
});
