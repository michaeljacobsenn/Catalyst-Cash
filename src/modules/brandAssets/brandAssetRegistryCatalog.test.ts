import { afterEach, describe, expect, it } from "vitest";

import bundledPayload from "../../../catalog/sections/brand-asset-registry.json";
import {
  getBrandAssetRegistry,
  resetBrandAssetRegistryForTests,
} from "./brandAssetRegistryCatalog.js";
import { injectBrandAssetRegistryPayload } from "./brandAssetRegistryOta.js";
import {
  getCanonicalDomain,
  normalizeBrandIdentifier,
} from "./domainRegistry.js";
import { getOfficialBrandIcon } from "./officialBrandIcons.js";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

afterEach(() => {
  resetBrandAssetRegistryForTests();
});

describe("brand asset registry OTA reader", () => {
  it("boots from a frozen path-only bundled snapshot for offline use", () => {
    const snapshot = getBrandAssetRegistry();
    expect(snapshot.dataVersion).toBe(bundledPayload.dataVersion);
    expect(snapshot.domains.merchant.amazon).toBe("amazon.com");
    expect(snapshot.officialIcons.openai.path.length).toBeGreaterThan(100);
    expect(snapshot.officialIcons.openai).not.toHaveProperty("body");
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.officialIcons.openai)).toBe(true);
  });

  it("bundles dark-mode-safe official icons for Box and The Washington Post", () => {
    expect(getOfficialBrandIcon("box")).toMatchObject({
      source: "simple-icons",
      fill: "#0061D5",
      background: "#FFFFFF",
    });
    expect(getOfficialBrandIcon("washingtonpost")).toMatchObject({
      source: "simple-icons",
      fill: "#231F20",
      background: "#FFFFFF",
    });
    expect(getOfficialBrandIcon("box")?.path.length).toBeGreaterThan(500);
    expect(getOfficialBrandIcon("washingtonpost")?.path.length).toBeGreaterThan(500);
  });

  it("atomically replaces domains, aliases, metadata, and icons after validation", () => {
    const before = getBrandAssetRegistry();
    const payload = clone(bundledPayload);
    payload.dataVersion = "test-brand-assets.1";
    payload.domains.merchant.amazon = "example.com";
    payload.domains.merchant.zelle = "zellepay.com";
    payload.institutionAliases["capital one checking"] = "chase";
    payload.officialIcons.apple.fill = "#123456";

    expect(injectBrandAssetRegistryPayload(payload)).toBe(true);
    expect(getBrandAssetRegistry()).not.toBe(before);
    expect(getCanonicalDomain("Amazon Marketplace", "merchant")).toBe("example.com");
    expect(normalizeBrandIdentifier("Capital One Checking", "institution")).toBe("chase");
    expect(getOfficialBrandIcon("apple")?.fill).toBe("#123456");
    expect(getCanonicalDomain("Zelle Money Sent Matthew Albert", "merchant")).toBeNull();
  });

  it("leaves the active snapshot unchanged when a complete-snapshot floor fails", () => {
    const before = getBrandAssetRegistry();
    const payload = clone(bundledPayload);
    payload.officialIcons = Object.fromEntries(
      Object.entries(payload.officialIcons).slice(0, 1),
    ) as typeof payload.officialIcons;

    expect(injectBrandAssetRegistryPayload(payload)).toBe(false);
    expect(getBrandAssetRegistry()).toBe(before);
    expect(getOfficialBrandIcon("openai")?.title).toBe("OpenAI");
  });

  it("rejects SVG markup instead of accepting executable icon bodies", () => {
    const before = getBrandAssetRegistry();
    const payload = clone(bundledPayload);
    payload.officialIcons.apple.path = '<path d="M0 0" />';

    expect(injectBrandAssetRegistryPayload(payload)).toBe(false);
    expect(getBrandAssetRegistry()).toBe(before);
  });

  it("restores the bundled fallback without merging snapshots", () => {
    const payload = clone(bundledPayload);
    payload.dataVersion = "test-brand-assets.2";
    payload.domains.merchant.amazon = "example.com";
    expect(injectBrandAssetRegistryPayload(payload)).toBe(true);

    resetBrandAssetRegistryForTests();

    expect(getBrandAssetRegistry().dataVersion).toBe(bundledPayload.dataVersion);
    expect(getCanonicalDomain("Amazon Marketplace", "merchant")).toBe("amazon.com");
  });
});
