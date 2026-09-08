import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import { buildLocalIdentitySeeds } from "./freshness-identity-seeds.mjs";
import {
  attributeIssuer,
  identityTokens,
  planDiscoveryBatch,
} from "./freshness-source-discovery.mjs";

const ROOT = path.resolve(".");
const ALLOWLIST = JSON.parse(fs.readFileSync(
  path.resolve("scripts/discovery/official-root-allowlist.json"), "utf8",
));

// The runtime owns execution. When a runtime copy is available the planner is
// checked against the exact validator that will judge its batch; the local
// checks stand on their own when it is not.
const RUNTIME_ROOT = path.resolve(
  process.env.CC_WATCHER_RUNTIME
  || path.join(os.homedir(), ".codex", "automations", "catalyst-cash-catalog-refresh", "source-watcher-v19"),
);
const RUNTIME_DISCOVERY = path.join(RUNTIME_ROOT, "lib/official-index-discovery.mjs");
const runtimeAvailable = fs.existsSync(RUNTIME_DISCOVERY);

function cohort(recordIds) {
  return { surfaceId: "REWARDS_CATALOG", records: recordIds.map((recordId) => ({ recordId })) };
}

function seed(recordId, issuerLabel, overrides = {}) {
  return {
    recordId,
    basis: "LOCAL_IDENTITY_SEED",
    status: "ISSUER_IDENTITY_SEEDED",
    reasonCodes: [],
    issuerLabel,
    variant: "PERSONAL",
    lifecycle: "LISTED",
    ...overrides,
  };
}

describe("discovery planning decides scope from local data only", () => {
  it("prefers a provenance-bound seed over the shape of the record id", () => {
    // "Cash Magnet Card" carries no issuer token at all.
    expect(attributeIssuer("rewards-card:cash-magnet-card", ALLOWLIST).issuerId).toBeNull();
    const attributed = attributeIssuer(
      "rewards-card:cash-magnet-card", ALLOWLIST, seed("rewards-card:cash-magnet-card", "American Express"),
    );
    expect(attributed.issuerId).toBe("american-express");
    expect(attributed.basis).toBe("LOCAL_IDENTITY_SEED");
  });

  it("separates an unseeded record from one whose issuer has no declared index", () => {
    const unnamed = attributeIssuer("rewards-card:brex-card", ALLOWLIST, {
      recordId: "rewards-card:brex-card",
      status: "ISSUER_IDENTITY_NOT_ESTABLISHED",
      reasonCodes: ["ROSTER_ISSUER_UNNAMED"],
    });
    expect(unnamed.issuerId).toBeNull();
    expect(unnamed.reasonCode).toBe("ISSUER_IDENTITY_NOT_ESTABLISHED");
    expect(unnamed.seedReasonCodes).toEqual(["ROSTER_ISSUER_UNNAMED"]);

    const undeclared = attributeIssuer(
      "rewards-card:barclays-view-mastercard", ALLOWLIST,
      seed("rewards-card:barclays-view-mastercard", "Barclays"),
    );
    expect(undeclared.issuerId).toBeNull();
    expect(undeclared.reasonCode).toBe("ISSUER_HAS_NO_DECLARED_OFFICIAL_INDEX");
    expect(undeclared.issuerLabel).toBe("Barclays");
  });

  it("refuses a seed offered for a different record", () => {
    expect(() => attributeIssuer(
      "rewards-card:amazon-visa", ALLOWLIST, seed("rewards-card:cash-magnet-card", "American Express"),
    )).toThrow(/seed identity differs/);
  });

  it("plans a reproducible bounded batch and defers the remainder explicitly", () => {
    const records = [
      "rewards-card:cash-magnet-card",
      "rewards-card:amazon-visa",
      "rewards-card:brex-card",
    ];
    const seeds = [
      seed("rewards-card:cash-magnet-card", "American Express"),
      seed("rewards-card:amazon-visa", "Chase"),
      { recordId: "rewards-card:brex-card", status: "ISSUER_IDENTITY_NOT_ESTABLISHED", reasonCodes: ["ROSTER_ISSUER_UNNAMED"] },
    ];
    const batch = planDiscoveryBatch({ cohort: cohort(records), allowlist: ALLOWLIST, maxIndexRequests: 8, seeds });
    expect(batch.issuers.map((issuer) => issuer.issuerId).sort()).toEqual(["american-express", "chase"]);
    expect(batch.unresolved).toEqual([
      { recordId: "rewards-card:brex-card", reasonCode: "ISSUER_IDENTITY_NOT_ESTABLISHED" },
    ]);
    expect(batch.live).toBe(false);
    expect(batch.suppliesEvidence).toBe(false);
    // The plan is a function of its inputs, not of their order.
    expect(planDiscoveryBatch({
      cohort: cohort([...records].reverse()), allowlist: ALLOWLIST, maxIndexRequests: 8, seeds: [...seeds].reverse(),
    }).batchCanonicalHash).toBe(batch.batchCanonicalHash);
  });

  it("bounds planned roots and rejects a bound outside the request ceiling", () => {
    const batch = planDiscoveryBatch({
      cohort: cohort(["rewards-card:cash-magnet-card", "rewards-card:amazon-visa"]),
      allowlist: ALLOWLIST,
      maxIndexRequests: 2,
      seeds: [seed("rewards-card:cash-magnet-card", "American Express"), seed("rewards-card:amazon-visa", "Chase")],
    });
    expect(batch.plannedIndexRequests).toBe(2);
    expect(batch.unresolved).toEqual([
      { recordId: "rewards-card:amazon-visa", reasonCode: "OUTSIDE_BOUNDED_BATCH" },
    ]);
    expect(() => planDiscoveryBatch({
      cohort: cohort(["rewards-card:amazon-visa"]), allowlist: ALLOWLIST, maxIndexRequests: 41,
    })).toThrow(/maxIndexRequests/);
  });

  it("keeps identity tokens free of words that would match every product", () => {
    expect(identityTokens("rewards-card:chase-sapphire-preferred-credit-card"))
      .toEqual(["chase", "preferred", "sapphire"]);
  });

  it.skipIf(!runtimeAvailable)("emits a batch the runtime validator accepts unchanged", async () => {
    const runtime = await import(pathToFileURL(RUNTIME_DISCOVERY).href);
    const records = ["rewards-card:cash-magnet-card", "rewards-card:brex-card"];
    const seeds = (await buildLocalIdentitySeeds({ root: ROOT, recordIds: records })).seeds;
    const scope = cohort(records);
    const batch = planDiscoveryBatch({ cohort: scope, allowlist: ALLOWLIST, maxIndexRequests: 2, seeds });

    // Both sides compute the same integrity over the same bytes.
    expect(runtime.batchIntegrityHash(batch)).toBe(batch.batchCanonicalHash);
    expect(runtime.validateDiscoveryBatch({ batch, allowlist: ALLOWLIST, cohort: scope })).toBe(batch);

    // And the runtime refuses a batch whose scope was widened after planning.
    const widened = structuredClone(batch);
    widened.issuers[0].indexRoots = ["https://outside.example/"];
    expect(() => runtime.validateDiscoveryBatch({ batch: widened, allowlist: ALLOWLIST, cohort: scope }))
      .toThrow(/integrity hash|declared scope/);
  });
});
