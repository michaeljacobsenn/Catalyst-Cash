import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  loadCatalogServingReadiness,
  loadStoredPublicCatalogSnapshot,
  proveCatalogSigningKeyPin,
} from "./catalogRuntimeValidity.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../../shared/catalogSigningKeys.js";

let matchingEnv;
let mismatchedEnv;
let pinnedKeys;

async function exportBase64Url(format, key) {
  return Buffer.from(await crypto.subtle.exportKey(format, key)).toString("base64url");
}

beforeAll(async () => {
  const matchingPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const mismatchedPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  matchingEnv = {
    CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL:
      await exportBase64Url("pkcs8", matchingPair.privateKey),
  };
  mismatchedEnv = {
    CATALOG_SIGNING_KEY_ID: ACTIVE_CATALOG_SIGNING_KEY_ID,
    CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL:
      await exportBase64Url("pkcs8", mismatchedPair.privateKey),
  };
  pinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]:
      await exportBase64Url("spki", matchingPair.publicKey),
  };
});

describe("catalog runtime serving validity", () => {
  it("proves the configured private signing key matches the active public pin", async () => {
    await expect(proveCatalogSigningKeyPin(matchingEnv, pinnedKeys)).resolves.toEqual({
      valid: true,
      reason: null,
    });

    const mismatch = await proveCatalogSigningKeyPin(mismatchedEnv, pinnedKeys);
    expect(mismatch).toEqual({
      valid: false,
      reason: "catalog_signing_key_pin_mismatch",
    });
    expect(Object.keys(mismatch).sort()).toEqual(["reason", "valid"]);
    expect(JSON.stringify(mismatch)).not.toContain(
      mismatchedEnv.CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL,
    );
  });

  it("fails closed for malformed, missing, and unpinned signing configuration", async () => {
    await expect(proveCatalogSigningKeyPin({
      ...matchingEnv,
      CATALOG_SIGNING_P256_PRIVATE_KEY_PKCS8_B64URL: "not-a-private-key",
    }, pinnedKeys)).resolves.toEqual({
      valid: false,
      reason: "catalog_signing_key_unusable",
    });
    await expect(proveCatalogSigningKeyPin({
      ...matchingEnv,
      CATALOG_SIGNING_KEY_ID: "unrecognized-key",
    }, pinnedKeys)).resolves.toEqual({
      valid: false,
      reason: "catalog_signing_key_unavailable",
    });
    await expect(proveCatalogSigningKeyPin({}, pinnedKeys)).resolves.toEqual({
      valid: false,
      reason: "catalog_signing_key_unavailable",
    });
  });

  it("loads the public D1 snapshot without creating or mutating schema", async () => {
    const prepare = vi.fn(() => ({
      bind: vi.fn((catalogId) => ({
        first: vi.fn(async () => ({
          payload_json: JSON.stringify({ catalogId, schemaVersion: 2 }),
        })),
      })),
    }));

    await expect(loadStoredPublicCatalogSnapshot({ prepare })).resolves.toEqual({
      catalogId: "public",
      schemaVersion: 2,
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls[0][0]).toContain("SELECT payload_json");
    expect(prepare.mock.calls[0][0]).not.toContain("CREATE TABLE");
  });

  it.each([
    ["missing", null],
    ["malformed", { payload_json: "not-json" }],
    ["array", { payload_json: "[]" }],
  ])("returns no snapshot for a %s D1 row", async (_label, row) => {
    const db = {
      prepare: () => ({
        bind: () => ({ first: async () => row }),
      }),
    };
    await expect(loadStoredPublicCatalogSnapshot(db)).resolves.toBeNull();
  });

  it("requires both a valid current snapshot and a usable pinned signing key", async () => {
    const snapshot = {
      RECORD_CURRENTNESS: { expiresAt: "2026-07-30T12:00:00.000Z" },
    };
    const loadSnapshot = vi.fn(async () => snapshot);
    const inspectSnapshot = vi.fn(async () => ({ valid: true }));
    const proveSigningKey = vi.fn(async () => ({ valid: true }));

    await expect(loadCatalogServingReadiness({ DB: {} }, {
      now: new Date("2026-07-29T12:00:00.000Z"),
      loadStoredPublicCatalogSnapshot: loadSnapshot,
      inspectStoredPublicCatalog: inspectSnapshot,
      proveCatalogSigningKeyPin: proveSigningKey,
      pinnedCatalogPublicKeys: pinnedKeys,
    })).resolves.toEqual({
      catalogServingReady: true,
      reason: null,
      expiresAt: "2026-07-30T12:00:00.000Z",
    });
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    expect(inspectSnapshot).toHaveBeenCalledWith(
      snapshot,
      expect.any(Object),
      new Date("2026-07-29T12:00:00.000Z"),
      pinnedKeys,
    );
    expect(proveSigningKey).toHaveBeenCalledTimes(1);
  });

  it("short-circuits key proof when the stored snapshot is not serveable", async () => {
    const proveSigningKey = vi.fn(async () => ({ valid: true }));
    await expect(loadCatalogServingReadiness({ DB: {} }, {
      loadStoredPublicCatalogSnapshot: async () => ({}),
      inspectStoredPublicCatalog: async () => ({ valid: false }),
      proveCatalogSigningKeyPin: proveSigningKey,
    })).resolves.toEqual({
      catalogServingReady: false,
      reason: "catalog_snapshot_unavailable",
    });
    expect(proveSigningKey).not.toHaveBeenCalled();
  });

  it("fails closed without leaking an exception from D1 or key verification", async () => {
    const result = await loadCatalogServingReadiness({ DB: {} }, {
      loadStoredPublicCatalogSnapshot: async () => {
        throw new Error("private database detail");
      },
    });
    expect(result).toEqual({
      catalogServingReady: false,
      reason: "catalog_serving_check_failed",
    });
    expect(JSON.stringify(result)).not.toContain("private database detail");
  });
});
