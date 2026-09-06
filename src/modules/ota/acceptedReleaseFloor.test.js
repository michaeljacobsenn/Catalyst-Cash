import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACCEPTED_RELEASE_FLOOR_KEY,
  FLOOR_DECISION,
  compareToAcceptedFloor,
  isCandidateBelowAcceptedFloor,
  readAcceptedReleaseFloor,
  recordAcceptedRelease,
  releaseOrderingIdentity,
} from "./acceptedReleaseFloor.js";

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

function envelope({ reviewedAt = "2026-07-12", version = "2026-07-12.1", releaseId = "rel-3" } = {}) {
  return {
    reviewedAt,
    version,
    RECORD_CURRENTNESS: { releaseId },
  };
}

let storage;

beforeEach(() => {
  storage = memoryStorage();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ordering comes from signed fields only", () => {
  it("reads reviewedAt, version and releaseId from the envelope", () => {
    // The signature covers the whole envelope minus the signature block, so
    // every one of these is signed. Nothing here reads an unsigned sibling or a
    // locally derived timestamp.
    expect(releaseOrderingIdentity(envelope())).toEqual({
      reviewedAt: Date.parse("2026-07-12"),
      version: "2026-07-12.1",
      releaseId: "rel-3",
    });
  });

  it("accepts the dotted date form the catalog actually uses", () => {
    expect(releaseOrderingIdentity(envelope({ reviewedAt: "2026.07.12" }))?.reviewedAt)
      .toBe(Date.parse("2026-07-12"));
  });

  it("returns nothing for an envelope with no usable ordering field", () => {
    expect(releaseOrderingIdentity(envelope({ reviewedAt: "" }))).toBeNull();
    expect(releaseOrderingIdentity(envelope({ reviewedAt: "not-a-date" }))).toBeNull();
    expect(releaseOrderingIdentity(null)).toBeNull();
  });

  it("ignores a version or releaseId that is not a safe token", () => {
    const identity = releaseOrderingIdentity(envelope({ version: "a".repeat(200), releaseId: "has spaces" }));
    expect(identity.version).toBeNull();
    expect(identity.releaseId).toBeNull();
  });
});

describe("a signed release older than the accepted one is still a rollback", () => {
  const floor = { reviewedAt: Date.parse("2026-07-12"), version: "2026-07-12.1", releaseId: "rel-3" };

  it("refuses a correctly signed earlier release", () => {
    // The case the built-in comparison misses entirely: release 2 is newer than
    // the bundle and older than what this client accepted.
    const older = releaseOrderingIdentity(envelope({ reviewedAt: "2026-07-05", version: "2026-07-05.1", releaseId: "rel-2" }));
    expect(compareToAcceptedFloor(older, floor)).toBe(FLOOR_DECISION.OLDER_THAN_ACCEPTED);
  });

  it("accepts a genuinely newer release", () => {
    const newer = releaseOrderingIdentity(envelope({ reviewedAt: "2026-07-19", version: "2026-07-19.1", releaseId: "rel-4" }));
    expect(compareToAcceptedFloor(newer, floor)).toBe(FLOOR_DECISION.NEWER);
  });

  it("treats the identical release as unchanged rather than as a rollback", () => {
    // An unchanged poll must not tear down valid state.
    expect(compareToAcceptedFloor({ ...floor }, floor)).toBe(FLOOR_DECISION.SAME_RELEASE);
  });

  it("refuses two same-instant releases it cannot order", () => {
    // Same reviewedAt, different version. Signed data does not say which came
    // first, and guessing is how a rollback gets through.
    const sibling = { reviewedAt: floor.reviewedAt, version: "2026-07-12.2", releaseId: "rel-9" };
    expect(compareToAcceptedFloor(sibling, floor)).toBe(FLOOR_DECISION.UNORDERABLE);
  });

  it("refuses a same-version envelope carrying a different releaseId", () => {
    const impostor = { reviewedAt: floor.reviewedAt, version: floor.version, releaseId: "rel-other" };
    expect(compareToAcceptedFloor(impostor, floor)).toBe(FLOOR_DECISION.UNORDERABLE);
  });

  it("refuses an unorderable candidate outright", () => {
    expect(compareToAcceptedFloor(null, floor)).toBe(FLOOR_DECISION.UNORDERABLE);
  });

  it("falls back to the built-in comparison when no floor exists yet", () => {
    expect(compareToAcceptedFloor({ reviewedAt: 1 }, null)).toBe(FLOOR_DECISION.NO_FLOOR);
  });
});

describe("the floor is durable and moves only forward", () => {
  it("records a fully accepted release", () => {
    expect(recordAcceptedRelease(envelope(), storage).recorded).toBe(true);
    expect(readAcceptedReleaseFloor(storage)).toEqual({
      reviewedAt: Date.parse("2026-07-12"),
      version: "2026-07-12.1",
      releaseId: "rel-3",
    });
  });

  it("refuses a write that would lower it", () => {
    recordAcceptedRelease(envelope(), storage);
    const outcome = recordAcceptedRelease(envelope({ reviewedAt: "2026-06-01", version: "2026-06-01.1" }), storage);
    expect(outcome).toEqual({ recorded: false, reason: "WOULD_LOWER_THE_FLOOR" });
    expect(readAcceptedReleaseFloor(storage).reviewedAt).toBe(Date.parse("2026-07-12"));
  });

  it("refuses to record an envelope it cannot order", () => {
    expect(recordAcceptedRelease(envelope({ reviewedAt: "" }), storage).reason).toBe("NO_SIGNED_ORDERING_FIELDS");
    expect(readAcceptedReleaseFloor(storage)).toBeNull();
  });

  it("reports a storage failure rather than silently losing the floor", () => {
    const failing = { ...memoryStorage(), setItem: () => { throw new Error("quota"); } };
    expect(recordAcceptedRelease(envelope(), failing)).toEqual({ recorded: false, reason: "STORAGE_UNAVAILABLE" });
  });

  it("ignores a corrupt record instead of repairing it into a floor", () => {
    // Damaged bytes cannot order anything, and inventing a floor from them
    // would be worse than falling back to the built-in comparison.
    for (const value of ["{ truncated", JSON.stringify({ reviewedAt: "nonsense" }), JSON.stringify(null)]) {
      const corrupt = memoryStorage({ [ACCEPTED_RELEASE_FLOOR_KEY]: value });
      expect(readAcceptedReleaseFloor(corrupt)).toBeNull();
    }
  });

  it("survives storage being absent entirely", () => {
    expect(readAcceptedReleaseFloor(undefined)).toBeNull();
  });
});

describe("the acceptance decision", () => {
  it("refuses a rollback and allows a newer release", () => {
    recordAcceptedRelease(envelope(), storage);
    expect(isCandidateBelowAcceptedFloor(envelope({ reviewedAt: "2026-07-05" }), storage)).toEqual({
      refuse: true,
      decision: FLOOR_DECISION.OLDER_THAN_ACCEPTED,
    });
    expect(isCandidateBelowAcceptedFloor(envelope({ reviewedAt: "2026-08-01" }), storage).refuse).toBe(false);
  });

  it("does not refuse before any release has been accepted", () => {
    expect(isCandidateBelowAcceptedFloor(envelope(), storage)).toEqual({
      refuse: false,
      decision: FLOOR_DECISION.NO_FLOOR,
    });
  });
});
