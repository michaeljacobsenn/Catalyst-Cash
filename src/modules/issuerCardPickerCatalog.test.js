import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { INSTITUTIONS } from "./constants.js";
import {
  DEFAULT_CATALOG,
  DEFAULT_POPULAR,
  getIssuerCards,
  loadCardCatalog,
} from "./issuerCards.js";
import {
  getIssuerCardPicker,
  resetIssuerCardPickerForTests,
} from "./issuerCardPickerCatalog.js";
import { injectIssuerCardPickerPayload } from "./issuerCardPickerOta.js";

function cloneSnapshot(value) {
  return JSON.parse(JSON.stringify(value));
}

afterEach(() => {
  resetIssuerCardPickerForTests();
  vi.unstubAllGlobals();
});

describe("issuer-card picker OTA catalog", () => {
  it("uses the immutable bundled snapshot as the offline fallback", () => {
    const snapshot = getIssuerCardPicker();

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.institutions)).toBe(true);
    expect(Object.isFrozen(snapshot.issuers.Chase.personal)).toBe(true);
    expect(INSTITUTIONS).toBe(snapshot.institutions);
    expect(DEFAULT_CATALOG.issuers).toBe(snapshot.issuers);
    expect(DEFAULT_POPULAR).toBe(snapshot.popular);
  });

  it("atomically replaces every live picker export after complete validation", () => {
    const before = getIssuerCardPicker();
    const payload = cloneSnapshot(before);
    const slateIndex = payload.issuers.Chase.personal.indexOf("Slate");
    payload.dataVersion = "2026-07-13.2";
    payload.issuers.Chase.personal[slateIndex] = "Slate OTA";
    const persistedVaultCards = [
      { id: "vault-card-1", institution: "Chase", name: "Slate" },
    ];
    const persistedBefore = cloneSnapshot(persistedVaultCards);

    expect(injectIssuerCardPickerPayload(payload)).toBe(true);

    const active = getIssuerCardPicker();
    expect(active).not.toBe(before);
    expect(INSTITUTIONS).toBe(active.institutions);
    expect(DEFAULT_CATALOG.issuers).toBe(active.issuers);
    expect(DEFAULT_POPULAR).toBe(active.popular);
    expect(getIssuerCards("Chase", DEFAULT_CATALOG).map((card) => card.name)).toContain("Slate OTA");
    expect(getIssuerCards("Chase", DEFAULT_CATALOG).map((card) => card.name)).not.toContain("Slate");
    expect(persistedVaultCards).toEqual(persistedBefore);
  });

  it("rejects truncated snapshots without changing the active picker", () => {
    const before = getIssuerCardPicker();
    const payload = cloneSnapshot(before);
    payload.issuers = Object.fromEntries(Object.entries(payload.issuers).slice(0, 2));

    expect(injectIssuerCardPickerPayload(payload)).toBe(false);
    expect(getIssuerCardPicker()).toBe(before);
    expect(DEFAULT_CATALOG.issuers).toBe(before.issuers);
  });

  it("keeps discontinued tombstones and DCU picker-only", () => {
    const snapshot = getIssuerCardPicker();

    expect(snapshot.issuers.Other.discontinued).toEqual([
      "X1 Card",
      "BlockFi Rewards Visa Signature Card",
    ]);
    expect(snapshot.institutions).toContain("Digital Federal Credit Union (DCU)");
    expect(snapshot.issuers["Digital Federal Credit Union (DCU)"]).toBeUndefined();
  });

  it("loads only the signed runtime snapshot and never uses the retired unsigned cache path", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await expect(loadCardCatalog()).resolves.toEqual({
      catalog: DEFAULT_CATALOG,
      updatedAt: null,
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const source = readFileSync(new URL("./issuerCards.js", import.meta.url), "utf8");
    expect(source).not.toMatch(/VITE_(?:CARDS|PROXY)_URL/);
    expect(source).not.toContain("mergeCatalog");
    expect(source).not.toMatch(/issuer-cards-(?:cache|updated)/);
  });
});
