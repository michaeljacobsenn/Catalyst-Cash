import { describe, expect, it } from "vitest";

import {
  parseSemanticRegistrySyncArgs,
  reconcileSemanticRegistry,
  reconcileSurfaceContractSemanticSignals,
} from "./sync-catalog-semantic-registry.mjs";

function contract(surfaces = [{ id: "SURFACE_A", signals: [] }]) {
  return {
    contractVersion: "2026-07-26.23",
    surfaces: surfaces.map((surface) => ({
      ...surface,
      signalRoles: surface.signalRoles || Object.fromEntries(
        surface.signals.map((signal) => [signal, { role: "DERIVED" }]),
      ),
    })),
  };
}

function owned({ path, binding, kind = "table", locator, surface = "SURFACE_A", reviewedAt = "2026-07-25" }) {
  return {
    path,
    binding,
    kind,
    ...(locator ? { locator } : {}),
    scope: "auto",
    disposition: "owned",
    surface,
    coverageRole: "DERIVED",
    reason: `This semantic fact is governed by ${surface} and its release controls.`,
    reviewedAt,
  };
}

describe("semantic registry synchronization", () => {
  it("preserves stable and manual entries, migrates stable locators, adds explicitly owned candidates, and removes stale auto entries", () => {
    const stable = owned({ path: "src/stable.js", binding: "STABLE" });
    const migrated = owned({
      path: "src/migrated.js",
      binding: "NESTED_CLAIM_OLD",
      kind: "claim",
      locator: "\"proof-required\"",
    });
    const stale = owned({ path: "src/stale.js", binding: "STALE" });
    const manual = {
      path: "src/manual.js",
      binding: "MANUAL_CLAIM",
      kind: "claim",
      locator: "manual proof",
      scope: "manual",
      disposition: "owned",
      surface: "SURFACE_A",
      reason: "This manual fact remains intentionally hand-located and governed.",
      reviewedAt: "2026-07-25",
    };
    const result = reconcileSemanticRegistry({
      registry: { schemaVersion: 5, entries: [stable, migrated, stale, manual] },
      candidates: [
        { path: "src/stable.js", binding: "STABLE", kind: "table" },
        { path: "src/migrated.js", binding: "NESTED_CLAIM_NEW", kind: "claim", locator: "\"proof-required\"" },
        { path: "src/new.js", binding: "NEW_TABLE", kind: "table" },
      ],
      contract: contract(),
      asOf: "2026-07-27",
      ownershipRules: [{
        path: "src/new.js",
        binding: "NEW_TABLE",
        surface: "SURFACE_A",
        coverageRole: "DERIVED",
      }],
    });

    expect(result.summary).toEqual({
      added: 1,
      migrated: 1,
      updated: 0,
      preserved: 1,
      removed: 1,
      manual: 1,
    });
    expect(result.registry.entries).toContain(stable);
    expect(result.registry.entries).toContain(manual);
    expect(result.registry.entries.some((entry) => entry.binding === "STALE")).toBe(false);
    expect(result.registry.entries.find((entry) => entry.binding === "NESTED_CLAIM_NEW")).toMatchObject({
      surface: "SURFACE_A",
      locator: "\"proof-required\"",
      reviewedAt: "2026-07-27",
    });
  });

  it("lets an exact contract signal deliberately re-home an owned semantic fact", () => {
    const result = reconcileSemanticRegistry({
      registry: {
        schemaVersion: 5,
        entries: [owned({ path: "src/fact.js", binding: "FACT", surface: "OLD_SURFACE" })],
      },
      candidates: [{ path: "src/fact.js", binding: "FACT", kind: "table" }],
      contract: contract([{
        id: "NEW_SURFACE",
        signals: ["table:src/fact.js#FACT"],
      }]),
      asOf: "2026-07-27",
      ownershipRules: [],
    });
    expect(result.summary.updated).toBe(1);
    expect(result.registry.entries[0]).toMatchObject({
      surface: "NEW_SURFACE",
      reviewedAt: "2026-07-27",
    });
  });

  it("fails closed when a new candidate has no prior, contract owner, or explicit ownership rule", () => {
    expect(() => reconcileSemanticRegistry({
      registry: { schemaVersion: 5, entries: [] },
      candidates: [{ path: "src/unknown.js", binding: "UNKNOWN", kind: "table" }],
      contract: contract(),
      asOf: "2026-07-27",
      ownershipRules: [],
    })).toThrow(/UNOWNED_NEW_SEMANTIC_CANDIDATE/);
  });

  it("requires renewed reviewer and approver ownership when an exemption drifts", () => {
    const exemption = {
      path: "src/protocol.js",
      binding: "NESTED_CLAIM_OLD",
      kind: "claim",
      locator: "\"protocol-only\"",
      scope: "auto",
      disposition: "exempt",
      reason: "This protocol-only marker is not an externally maintained catalog fact.",
      reviewedAt: "2026-07-25",
      approvedAt: "2026-07-25",
      expiresAt: "2026-08-24",
      owner: "catalog-control",
      reviewedBy: "catalog-control-reviewer",
      approvedBy: "catalog-control-approver",
      exemptionClass: "protocol-schema",
    };
    expect(() => reconcileSemanticRegistry({
      registry: { schemaVersion: 5, entries: [exemption] },
      candidates: [{
        path: "src/protocol.js",
        binding: "NESTED_CLAIM_NEW",
        kind: "claim",
        locator: "\"protocol-only\"",
      }],
      contract: contract(),
      asOf: "2026-07-27",
      ownershipRules: [],
    })).toThrow(/renewed reviewer and approver ownership/);
  });

  it("rejects stale or ambiguous ownership rules instead of silently classifying breadth", () => {
    expect(() => reconcileSemanticRegistry({
      registry: { schemaVersion: 5, entries: [] },
      candidates: [{ path: "src/new.js", binding: "NEW_TABLE", kind: "table" }],
      contract: contract(),
      asOf: "2026-07-27",
      ownershipRules: [{ path: "src/missing.js", binding: "MISSING", surface: "SURFACE_A" }],
    })).toThrow(/match exactly one current candidate/);
  });

  it("projects semantic ownership into stable per-surface sentinels with an explicit contract version", () => {
    const current = contract([
      {
        id: "SURFACE_A",
        signals: [
          "claim:src/old.js#OLD",
          "module:src/modules/rewardsEvidenceReceipt.js",
          "payload:FACTS",
        ],
      },
      {
        id: "SURFACE_B",
        signals: ["table:src/other.js#OTHER"],
      },
    ]);
    const registry = {
      schemaVersion: 5,
      entries: [
        owned({ path: "src/a.js", binding: "A", surface: "SURFACE_A" }),
        owned({ path: "src/b.js", binding: "B", surface: "SURFACE_B" }),
      ],
    };

    expect(() => reconcileSurfaceContractSemanticSignals({
      contract: current,
      registry,
    })).toThrow(/requires --contract-version/);

    const result = reconcileSurfaceContractSemanticSignals({
      contract: current,
      registry,
      contractVersion: "2026-07-27.1",
    });
    expect(result.changed).toBe(true);
    expect(result.contract.contractVersion).toBe("2026-07-27.1");
    expect(result.contract.surfaces).toEqual([
      {
        id: "SURFACE_A",
        signals: ["payload:FACTS", "semantic-registry:SURFACE_A"],
        signalRoles: {
          "payload:FACTS": { role: "DERIVED" },
          "semantic-registry:SURFACE_A": { role: "DERIVED" },
        },
      },
      {
        id: "SURFACE_B",
        signals: ["semantic-registry:SURFACE_B"],
        signalRoles: {
          "semantic-registry:SURFACE_B": { role: "DERIVED" },
        },
      },
    ]);
    expect(result.summary).toEqual({
      removedIndividualSignals: 2,
      removedDeprecatedSignals: 1,
      removedStaleSurfaceSentinels: 0,
      addedSurfaceSentinels: 2,
      ownedSemanticSurfaceCount: 2,
    });

    const stable = reconcileSurfaceContractSemanticSignals({
      contract: result.contract,
      registry,
    });
    expect(stable.changed).toBe(false);
    expect(stable.contract).toEqual(result.contract);
  });

  it("fails closed when semantic ownership references a missing contract surface", () => {
    expect(() => reconcileSurfaceContractSemanticSignals({
      contract: contract(),
      registry: {
        schemaVersion: 5,
        entries: [owned({ path: "src/missing.js", binding: "MISSING", surface: "MISSING" })],
      },
      contractVersion: "2026-07-27.1",
    })).toThrow(/unknown contract surface MISSING/);
  });

  it("parses check, write, print, contract-version, and review-date controls strictly", () => {
    expect(parseSemanticRegistrySyncArgs([
      "--write",
      "--as-of",
      "2026-07-27",
      "--contract-version",
      "2026-07-27.1",
    ])).toEqual({
      mode: "write",
      asOf: "2026-07-27",
      contractVersion: "2026-07-27.1",
    });
    expect(parseSemanticRegistrySyncArgs(["--print"])).toMatchObject({
      mode: "print",
      contractVersion: null,
    });
    expect(() => parseSemanticRegistrySyncArgs(["--check", "--write"])).toThrow(/mutually exclusive/);
    expect(() => parseSemanticRegistrySyncArgs(["--as-of", "July 27"])).toThrow(/ISO date/);
    expect(() => parseSemanticRegistrySyncArgs(["--contract-version"])).toThrow(/requires a value/);
    expect(() => parseSemanticRegistrySyncArgs(["--unknown"])).toThrow(/Unknown argument/);
  });
});
