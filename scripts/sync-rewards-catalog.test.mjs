import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  REWARDS_EVIDENCE_RECEIPT,
  REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION,
} from "../src/modules/rewardsEvidenceReceipt.js";
import { SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION } from "../src/modules/rewardsEvidenceRuntime.js";

import {
  loadBundledRewardsPayload,
  renderRewardsCatalog,
  validateBundledRewardsPayload,
  writeRewardsCatalogAtomically,
} from "./sync-rewards-catalog.mjs";

afterEach(() => {
  vi.doUnmock("../src/modules/rewardsEvidenceReceipt.js");
  vi.resetModules();
});

function fixturePayload() {
  return {
    REWARDS_CATALOG: Object.fromEntries(
      Array.from({ length: 300 }, (_unused, index) => [
        "Card " + index,
        { currency: "CASH", "catch-all": 1 },
      ]),
    ),
    REWARDS_EVIDENCE: {
      schemaVersion: REWARDS_EVIDENCE_RECEIPT_SCHEMA_VERSION,
      algorithmVersion: SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION,
      generatedAt: "2026-07-27T10:15:00.844Z",
      freshnessSlaDays: 1,
      surfaceContractHash: "a".repeat(64),
      rows: { "Card 0": {} },
    },
    VALUATIONS: Object.fromEntries(
      Array.from({ length: 20 }, (_unused, index) => ["CURRENCY_" + index, index + 1]),
    ),
    VALUATIONS_METADATA: {},
  };
}

describe("rewards catalog synchronization", () => {
  it("replaces all four governed rewards surfaces without changing unrelated clocks", () => {
    const payload = fixturePayload();
    const catalog = {
      version: "2026-07-27.1",
      generatedAt: "2026-07-27T08:05:52.000Z",
      UNRELATED: { preserved: true },
      REWARDS_CATALOG: { stale: {} },
      VALUATIONS: { STALE: 1 },
      VALUATIONS_METADATA: { STALE: {} },
    };
    const rendered = renderRewardsCatalog(catalog, payload);
    expect(rendered).toMatchObject({
      version: catalog.version,
      generatedAt: catalog.generatedAt,
      UNRELATED: catalog.UNRELATED,
      REWARDS_CATALOG: payload.REWARDS_CATALOG,
      REWARDS_EVIDENCE: payload.REWARDS_EVIDENCE,
      VALUATIONS: payload.VALUATIONS,
      VALUATIONS_METADATA: payload.VALUATIONS_METADATA,
    });
  });

  it("rejects implausibly small payloads before a destructive mirror rewrite", () => {
    expect(() => validateBundledRewardsPayload({
      REWARDS_CATALOG: {},
      VALUATIONS: {},
      VALUATIONS_METADATA: {},
    })).toThrow(/fewer than 300 rows/);
  });

  it("rejects a generated receipt algorithm the consumer runtime does not support", async () => {
    vi.resetModules();
    vi.doMock("../src/modules/rewardsEvidenceReceipt.js", async () => {
      const actual = await vi.importActual("../src/modules/rewardsEvidenceReceipt.js");
      return {
        ...actual,
        REWARDS_EVIDENCE_RECEIPT: {
          ...actual.REWARDS_EVIDENCE_RECEIPT,
          algorithmVersion: "rewards-semantic-evidence-future",
        },
      };
    });
    const { validateBundledRewardsPayload: validateWithFutureReceipt } = await import("./sync-rewards-catalog.mjs");
    const payload = fixturePayload();
    payload.REWARDS_EVIDENCE.algorithmVersion = "rewards-semantic-evidence-future";
    expect(() => validateWithFutureReceipt(payload))
      .toThrow(/evidence receipt is missing or invalid/);
  });

  it("applies the runtime identity rules: v5 only for the pinned receipt, never its observations relabelled", () => {
    const pinned = fixturePayload();
    pinned.REWARDS_EVIDENCE = structuredClone(REWARDS_EVIDENCE_RECEIPT);
    expect(REWARDS_EVIDENCE_RECEIPT.algorithmVersion).toBe("rewards-semantic-evidence-v5");
    expect(() => validateBundledRewardsPayload(pinned)).not.toThrow();
    const edited = fixturePayload();
    edited.REWARDS_EVIDENCE = structuredClone(REWARDS_EVIDENCE_RECEIPT);
    edited.REWARDS_EVIDENCE.generatedAt = "2026-09-12T11:28:09.004Z";
    expect(() => validateBundledRewardsPayload(edited)).toThrow(/fails the evaluator identity rules/);
    const relabelled = fixturePayload();
    relabelled.REWARDS_EVIDENCE = { ...structuredClone(REWARDS_EVIDENCE_RECEIPT), algorithmVersion: SUPPORTED_REWARDS_EVIDENCE_ALGORITHM_VERSION,
      generatedAt: "2026-09-24T00:00:00.000Z" };
    expect(() => validateBundledRewardsPayload(relabelled)).toThrow(/fails the evaluator identity rules/);
  });

  it("loads the real app-bundle rewards source through a no-write build", async () => {
    const payload = await loadBundledRewardsPayload();
    expect(Object.keys(payload.REWARDS_CATALOG).length).toBeGreaterThanOrEqual(300);
    expect(Object.keys(payload.VALUATIONS).length).toBeGreaterThanOrEqual(20);
    expect(payload.REWARDS_EVIDENCE).toEqual(REWARDS_EVIDENCE_RECEIPT);
    expect(Object.keys(payload.REWARDS_EVIDENCE.rows)).toHaveLength(Object.keys(REWARDS_EVIDENCE_RECEIPT.rows).length);
    expect(payload.REWARDS_CATALOG["Rakuten Cash Back Visa"]).toMatchObject({
      evidenceStatus: "EVIDENCE_DEBT",
      historicalSource: expect.stringContaining("help.ebates.com"),
    });
    expect(payload.REWARDS_CATALOG["Rakuten Cash Back Visa"]).not.toHaveProperty("discontinuedAt");
  });

  it("refuses to write through a symlinked catalog target", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "catalog-rewards-sync-test-"));
    const realPath = path.join(directory, "real.json");
    const linkPath = path.join(directory, "catalog.json");
    try {
      fs.writeFileSync(realPath, "{}\n");
      fs.symlinkSync(realPath, linkPath);
      expect(() => writeRewardsCatalogAtomically(linkPath, "{\"changed\":true}\n"))
        .toThrow(/regular non-symlink file/);
      expect(fs.readFileSync(realPath, "utf8")).toBe("{}\n");
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
