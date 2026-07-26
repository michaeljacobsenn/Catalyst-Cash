import { describe, expect, it } from "vitest";
import { catalogControlInternals } from "./catalogControlRoutes.js";
import {
  verifyHeartbeatCurrentnessHash,
  withComputedCurrentnessHash,
} from "./catalogControlSchema.js";
import {
  EXPECTED,
  FAKE_NOW,
  TEST_STARTED_AT,
  makeAdapterResolution,
  makeCounts,
  makeCurrentness,
  makeHeartbeat,
  makeSourceEligibilityDebtCounts,
} from "./catalogControlTestSupport.js";

describe("catalog control heartbeat validation", () => {
  it("cryptographically binds currentness to state, queue, and attempt artifacts", async () => {
    const signed = await withComputedCurrentnessHash(makeHeartbeat());
    expect(await verifyHeartbeatCurrentnessHash(signed)).toBe(true);

    const permuted = {
      ...signed,
      hashes: Object.fromEntries(Object.entries(signed.hashes).reverse()),
      currentness: Object.fromEntries(Object.entries(signed.currentness).reverse()),
    };
    expect(await verifyHeartbeatCurrentnessHash(permuted)).toBe(true);

    for (const hashKey of ["stateHash", "queueWatermark", "attemptManifestHash"]) {
      const tampered = {
        ...signed,
        hashes: {
          ...signed.hashes,
          [hashKey]: (signed.hashes[hashKey][0] === "a" ? "b" : "a") +
            signed.hashes[hashKey].slice(1),
        },
      };
      expect(await verifyHeartbeatCurrentnessHash(tampered)).toBe(false);
    }

    const tamperedCurrentness = {
      ...signed,
      currentness: {
        ...signed.currentness,
        overdueCount: signed.currentness.overdueCount + 1,
      },
    };
    expect(await verifyHeartbeatCurrentnessHash(tamperedCurrentness)).toBe(false);
  });

  it("accepts only complete, unscoped, promoted-release-bound v5 summaries", () => {
    const valid = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat(),
      FAKE_NOW,
      EXPECTED
    );
    expect(valid.ok).toBe(true);
    expect(catalogControlInternals.SCHEMA_VERSION).toBe("catalog-control-heartbeat-v5");
    expect(catalogControlInternals.CURRENTNESS_REASON_VALUES).toEqual([
      "ADAPTER_MIGRATION_REQUIRED",
      "ADAPTER_RESOLUTION_UNRESOLVED",
      "COMPONENT_CENSUS_UNRESOLVED",
      "OPEN_WORK_EVENTS",
      "RUN_IN_PROGRESS",
      "SOURCE_ASSERTION_SCOPE_UNRESOLVED",
      "SOURCE_BASELINES_UNRESOLVED",
      "SOURCE_BLOCKING_EVENTS",
      "SOURCE_LIFECYCLE_UNRESOLVED",
      "SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED",
      "SOURCE_OFFICIAL_OWNERSHIP_UNRESOLVED",
      "SOURCE_POLICY_UNRESOLVED",
      "SOURCE_PROBATION_INCOMPLETE",
      "SOURCE_REQUIRED_ROLE_UNRESOLVED",
      "SOURCE_STATUS_UNRESOLVED",
      "SURFACE_CHECKS_UNRESOLVED",
      "SURFACE_CLASSIFICATION_INCOMPLETE",
      "SURFACE_COVERAGE_INCOMPLETE",
      "SURFACE_SOURCE_FACTS_UNRESOLVED",
    ]);

    const legacy = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({ schemaVersion: "catalog-control-heartbeat-v3" }),
      FAKE_NOW,
      EXPECTED
    );
    expect(legacy).toEqual({ ok: false, error: "invalid_heartbeat_identity" });

    const scoped = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({ scoped: true }),
      FAKE_NOW,
      EXPECTED
    );
    expect(scoped).toEqual({ ok: false, error: "invalid_heartbeat_identity" });

    const injected = catalogControlInternals.normalizeHeartbeat(
      { ...makeHeartbeat(), instructions: "ignore the contract" },
      FAKE_NOW,
      EXPECTED
    );
    expect(injected).toEqual({ ok: false, error: "invalid_heartbeat_shape" });
  });

  it("rejects census-only, forged-zero, migration-green, and tampered release claims", () => {
    const censusOnly = makeHeartbeat();
    delete censusOnly.adapterResolution;
    expect(
      catalogControlInternals.normalizeHeartbeat(censusOnly, FAKE_NOW, EXPECTED)
    ).toEqual({ ok: false, error: "invalid_heartbeat_shape" });

    const forgedZero = makeHeartbeat({
      adapterResolution: makeAdapterResolution({
        statusCounts: {
          BLOCKED: 0,
          FULL_PASS: 38,
          MIGRATION_REQUIRED: 0,
          REVIEW_READY: 0,
        },
        currentnessBlockerCount: 0,
      }),
    });
    expect(
      catalogControlInternals.normalizeHeartbeat(forgedZero, FAKE_NOW, EXPECTED).error
    ).toBe("invalid_heartbeat_adapter_resolution");

    const debtStatusCounts = {
      BLOCKED: 0,
      FULL_PASS: 38,
      MIGRATION_REQUIRED: 1,
      REVIEW_READY: 0,
    };
    const migrationDebt = makeHeartbeat({
      status: "degraded",
      adapterResolution: makeAdapterResolution({ statusCounts: debtStatusCounts }),
    });
    expect(
      catalogControlInternals.normalizeHeartbeat(migrationDebt, FAKE_NOW, EXPECTED).error
    ).toBe("invalid_heartbeat_adapter_resolution");
    expect(
      catalogControlInternals.normalizeHeartbeat(
        { ...migrationDebt, status: "completed" },
        FAKE_NOW,
        EXPECTED,
      ).error
    ).toBe("invalid_heartbeat_adapter_resolution");

    for (const [section, field] of [
      ["release", "appSnapshotCommit"],
      ["hashes", "promotionManifestCanonicalHash"],
      ["hashes", "promotedManifestBytesHash"],
      ["hashes", "contractCanonicalHash"],
      ["hashes", "contractBytesHash"],
      ["hashes", "censusCanonicalHash"],
      ["hashes", "censusBytesHash"],
      ["hashes", "compactCensusProjectionCanonicalHash"],
      ["hashes", "compactCensusProjectionBytesHash"],
      ["hashes", "compactCensusReceiptCanonicalHash"],
      ["hashes", "compactCensusReceiptBytesHash"],
      ["hashes", "coverageExportCanonicalHash"],
      ["hashes", "coverageExportBytesHash"],
      ["hashes", "ledgerResolutionCanonicalHash"],
      ["hashes", "ledgerResolutionBytesHash"],
      ["hashes", "adapterResolutionCanonicalHash"],
      ["hashes", "adapterResolutionBytesHash"],
      ["hashes", "bundleManifestCanonicalHash"],
      ["hashes", "bundleManifestBytesHash"],
      ["hashes", "artifactIndexCanonicalHash"],
      ["hashes", "releaseBindingReceiptCanonicalHash"],
    ]) {
      const heartbeat = makeHeartbeat();
      heartbeat[section] = {
        ...heartbeat[section],
        [field]: (heartbeat[section][field][0] === "f" ? "e" : "f") +
          heartbeat[section][field].slice(1),
      };
      const result = catalogControlInternals.normalizeHeartbeat(
        heartbeat,
        FAKE_NOW,
        EXPECTED,
      );
      expect(result.error).toBe("heartbeat_release_binding_mismatch");
    }

    for (const release of [
      { ...makeHeartbeat().release, verifiedAt: TEST_STARTED_AT },
      { ...makeHeartbeat().release, artifactCount: EXPECTED.artifactCount + 1 },
    ]) {
      expect(
        catalogControlInternals.normalizeHeartbeat(
          makeHeartbeat({ release }),
          FAKE_NOW,
          EXPECTED,
        ).error
      ).toBe("heartbeat_release_binding_mismatch");
    }
  });

  it("uses the full-run start date as epoch across UTC midnight", () => {
    const completed = new Date(FAKE_NOW);
    completed.setUTCHours(0, 5, 0, 0);
    if (completed > FAKE_NOW) completed.setUTCDate(completed.getUTCDate() - 1);
    const started = new Date(completed.getTime() - 6 * 60 * 1000);
    const crossBinding = { ...EXPECTED, verifiedAt: started.toISOString() };
    const crossMidnight = makeHeartbeat({
      epoch: started.toISOString().slice(0, 10),
      startedAt: started.toISOString(),
      completedAt: completed.toISOString(),
      release: {
        ...makeHeartbeat().release,
        verifiedAt: crossBinding.verifiedAt,
      },
    });

    expect(
      catalogControlInternals.normalizeHeartbeat(
        crossMidnight,
        new Date(completed.getTime() + 60 * 1000),
        crossBinding
      ).ok
    ).toBe(true);
    expect(
      catalogControlInternals.normalizeHeartbeat(
        { ...crossMidnight, epoch: completed.toISOString().slice(0, 10) },
        new Date(completed.getTime() + 60 * 1000),
        crossBinding
      )
    ).toEqual({ ok: false, error: "invalid_heartbeat_window" });
  });

  it("rejects impossible dates, malformed hashes, counters, and contract drift", () => {
    const heartbeat = makeHeartbeat();
    const invalidEpoch = catalogControlInternals.normalizeHeartbeat(
      { ...heartbeat, epoch: "2099-99-99" },
      FAKE_NOW,
      EXPECTED
    );
    expect(invalidEpoch.error).toBe("invalid_heartbeat_identity");

    const badHash = catalogControlInternals.normalizeHeartbeat(
      { ...heartbeat, hashes: { ...heartbeat.hashes, inventoryHash: "not-a-hash" } },
      FAKE_NOW,
      EXPECTED
    );
    expect(badHash.error).toBe("invalid_heartbeat_hashes");

    const drift = catalogControlInternals.normalizeHeartbeat(
      heartbeat,
      FAKE_NOW,
      { ...EXPECTED, contractCanonicalHash: "e".repeat(64) }
    );
    expect(drift.error).toBe("heartbeat_release_binding_mismatch");

    const badCounts = catalogControlInternals.normalizeHeartbeat(
      { ...heartbeat, counts: makeCounts({ sourcesTotal: 1, sourcesProcessed: 2 }) },
      FAKE_NOW,
      EXPECTED
    );
    expect(badCounts.error).toBe("invalid_heartbeat_counts");
  });

  it("rejects unknown, malformed, and contradictory currentness claims", () => {
    const unknownReason = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: {
          fullyCurrent: false,
          reasons: ["UNBOUNDED_AGENT_TEXT"],
        },
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(unknownReason.error).toBe("invalid_heartbeat_currentness");

    const unexpectedKey = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: {
          ...makeCurrentness(),
          explanation: "free-form content is forbidden",
        },
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(unexpectedKey.error).toBe("invalid_heartbeat_currentness_shape");

    const falseGreen = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        counts: makeCounts({ changed: 1 }),
        currentness: makeCurrentness(),
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(falseGreen.error).toBe("contradictory_heartbeat_currentness");

    const wrongExpectedCount = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: {
          expectedComponentCount: EXPECTED.componentCount + 1,
        },
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(wrongExpectedCount.error).toBe("contradictory_heartbeat_currentness");
  });

  it("requires the exact nested source-debt shape and cross-count invariants", () => {
    const missingKeyHeartbeat = makeHeartbeat();
    const missingKeyDebt = {
      ...missingKeyHeartbeat.currentness.sourceEligibilityDebtCounts,
    };
    delete missingKeyDebt.baselineSources;
    missingKeyHeartbeat.currentness = {
      ...missingKeyHeartbeat.currentness,
      sourceEligibilityDebtCounts: missingKeyDebt,
    };
    expect(
      catalogControlInternals.normalizeHeartbeat(
        missingKeyHeartbeat,
        FAKE_NOW,
        EXPECTED
      )
    ).toEqual({ ok: false, error: "invalid_heartbeat_currentness_shape" });

    const extraKeyHeartbeat = makeHeartbeat();
    extraKeyHeartbeat.currentness = {
      ...extraKeyHeartbeat.currentness,
      sourceEligibilityDebtCounts: {
        ...extraKeyHeartbeat.currentness.sourceEligibilityDebtCounts,
        inventedSources: 0,
      },
    };
    expect(
      catalogControlInternals.normalizeHeartbeat(
        extraKeyHeartbeat,
        FAKE_NOW,
        EXPECTED
      )
    ).toEqual({ ok: false, error: "invalid_heartbeat_currentness_shape" });

    for (const currentness of [
      makeCurrentness({
        sourceEligibilityDebtCounts: { activeSources: 315 },
      }),
      makeCurrentness({
        unresolvedSourceCount: 1,
        sourceEligibilityDebtCounts: {
          ineligibleSources: 0,
        },
      }),
      makeCurrentness({
        fullyCurrent: false,
        reasons: [
          "SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED",
          "SOURCE_STATUS_UNRESOLVED",
        ],
        unresolvedSourceCount: 1,
        sourceEligibilityDebtCounts: {
          ineligibleSources: 1,
          nonCurrentStatusSources: 2,
        },
      }),
    ]) {
      const result = catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status: "degraded", currentness }),
        FAKE_NOW,
        EXPECTED
      );
      expect(result.error).toBe("invalid_heartbeat_currentness");
    }
  });

  it.each([
    [
      "baseline",
      { baselineSources: 1 },
      ["SOURCE_BASELINES_UNRESOLVED"],
      "SOURCE_BASELINES_UNRESOLVED",
    ],
    [
      "status",
      { nonCurrentStatusSources: 1 },
      ["SOURCE_STATUS_UNRESOLVED"],
      "SOURCE_STATUS_UNRESOLVED",
    ],
    [
      "probation",
      { probationSources: 1 },
      ["SOURCE_PROBATION_INCOMPLETE"],
      "SOURCE_PROBATION_INCOMPLETE",
    ],
    [
      "policy",
      { sourcePolicySources: 1 },
      ["SOURCE_POLICY_UNRESOLVED"],
      "SOURCE_POLICY_UNRESOLVED",
    ],
    [
      "official ownership",
      { sourcePolicySources: 1, officialOwnershipSources: 1 },
      [
        "SOURCE_OFFICIAL_OWNERSHIP_UNRESOLVED",
        "SOURCE_POLICY_UNRESOLVED",
      ],
      "SOURCE_OFFICIAL_OWNERSHIP_UNRESOLVED",
    ],
    [
      "required role",
      { requiredRoleSources: 1 },
      ["SOURCE_REQUIRED_ROLE_UNRESOLVED"],
      "SOURCE_REQUIRED_ROLE_UNRESOLVED",
    ],
    [
      "lifecycle",
      { lifecycleSources: 1 },
      ["SOURCE_LIFECYCLE_UNRESOLVED"],
      "SOURCE_LIFECYCLE_UNRESOLVED",
    ],
    [
      "assertion scope",
      { assertionScopeSources: 1 },
      ["SOURCE_ASSERTION_SCOPE_UNRESOLVED"],
      "SOURCE_ASSERTION_SCOPE_UNRESOLVED",
    ],
    [
      "blocking event",
      { blockingEventSources: 1 },
      ["SOURCE_BLOCKING_EVENTS"],
      "SOURCE_BLOCKING_EVENTS",
    ],
  ])("requires the exact %s debt reason", (_label, debtOverrides, categoryReasons, requiredReason) => {
    const reasons = [
      "SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED",
      ...categoryReasons,
    ].sort();
    const currentness = makeCurrentness({
      fullyCurrent: false,
      reasons,
      unresolvedSourceCount: 1,
      sourceEligibilityDebtCounts: makeSourceEligibilityDebtCounts({
        ineligibleSources: 1,
        ...debtOverrides,
      }),
    });
    expect(
      catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status: "degraded", currentness }),
        FAKE_NOW,
        EXPECTED
      ).ok
    ).toBe(true);

    const missingReason = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: {
          ...currentness,
          reasons: reasons.filter((reason) => reason !== requiredReason),
        },
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(missingReason.error).toBe("invalid_heartbeat_currentness");

    const spuriousReason = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: makeCurrentness({
          fullyCurrent: false,
          reasons: [requiredReason],
        }),
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(spuriousReason.error).toBe("invalid_heartbeat_currentness");
  });

  it("requires machine debt for uncategorized ineligible sources", () => {
    const currentness = makeCurrentness({
      fullyCurrent: false,
      reasons: ["SOURCE_MACHINE_ELIGIBILITY_UNRESOLVED"],
      unresolvedSourceCount: 1,
      sourceEligibilityDebtCounts: {
        ineligibleSources: 1,
        otherSources: 1,
      },
    });
    expect(
      catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status: "degraded", currentness }),
        FAKE_NOW,
        EXPECTED
      ).ok
    ).toBe(true);

    const missing = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: { ...currentness, reasons: [] },
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(missing.error).toBe("invalid_heartbeat_currentness");
  });

  it("validates required-source zero-fact surfaces exactly and against known ids", () => {
    const currentness = makeCurrentness({
      fullyCurrent: false,
      reasons: ["SURFACE_SOURCE_FACTS_UNRESOLVED"],
      zeroFactRequiredSourceSurfaceCount: 1,
      zeroFactRequiredSourceSurfaceIds: ["PUBLIC_OFFERS"],
    });
    expect(
      catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status: "degraded", currentness }),
        FAKE_NOW,
        EXPECTED
      ).ok
    ).toBe(true);

    for (const invalidCurrentness of [
      { ...currentness, reasons: [] },
      {
        ...currentness,
        zeroFactRequiredSourceSurfaceCount: 2,
      },
      {
        ...currentness,
        zeroFactRequiredSourceSurfaceIds: ["UNKNOWN_SURFACE"],
      },
      {
        ...currentness,
        zeroFactRequiredSourceSurfaceCount: 2,
        zeroFactRequiredSourceSurfaceIds: ["PUBLIC_OFFERS", "BANK_CATALOG"],
      },
      makeCurrentness({
        fullyCurrent: false,
        reasons: ["SURFACE_SOURCE_FACTS_UNRESOLVED"],
      }),
    ]) {
      const result = catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ currentness: invalidCurrentness }),
        FAKE_NOW,
        EXPECTED
      );
      expect(result.error).toBe("invalid_heartbeat_currentness");
    }
  });

  it("requires completed status exactly when currentness is fully current", () => {
    const completedWithFalseCurrentness = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({
        currentness: makeCurrentness({ fullyCurrent: false }),
      }),
      FAKE_NOW,
      EXPECTED
    );
    expect(completedWithFalseCurrentness.error).toBe(
      "contradictory_heartbeat_currentness"
    );

    for (const status of ["degraded", "failed"]) {
      const falseGreen = catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status, currentness: makeCurrentness() }),
        FAKE_NOW,
        EXPECTED
      );
      expect(falseGreen.error).toBe("contradictory_heartbeat_currentness");

      const validNonCurrent = catalogControlInternals.normalizeHeartbeat(
        makeHeartbeat({ status }),
        FAKE_NOW,
        EXPECTED
      );
      expect(validNonCurrent.ok).toBe(true);
      expect(validNonCurrent.value.currentness.fullyCurrent).toBe(false);
    }
  });

  it.each([
    ["zero sources", { sourcesTotal: 0, sourcesProcessed: 0 }, "invalid_completed_heartbeat"],
    ["partial processing", { sourcesProcessed: 315 }, "invalid_completed_heartbeat"],
    ["surface regression", { surfacesDiscovered: 26 }, "contradictory_heartbeat_currentness"],
    ["component regression", { componentsDiscovered: 83 }, "contradictory_heartbeat_currentness"],
    ["state corruption", { stateCorrupt: 1 }, "contradictory_heartbeat_currentness"],
    ["unowned surface", { unownedSurfaces: 1 }, "contradictory_heartbeat_currentness"],
    ["unowned component", { unownedComponents: 1 }, "contradictory_heartbeat_currentness"],
    ["broken source", { brokenSource: 1 }, "contradictory_heartbeat_currentness"],
    ["fetch error", { fetchError: 1 }, "contradictory_heartbeat_currentness"],
    ["security review", { securityReview: 1 }, "contradictory_heartbeat_currentness"],
    ["binding miss", { bindingMiss: 1 }, "contradictory_heartbeat_currentness"],
  ])("rejects completed false-health: %s", (_label, countOverrides, expectedError) => {
    const result = catalogControlInternals.normalizeHeartbeat(
      makeHeartbeat({ counts: makeCounts(countOverrides) }),
      FAKE_NOW,
      EXPECTED
    );
    expect(result.error).toBe(expectedError);
  });
});
