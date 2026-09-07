/* @vitest-environment jsdom */

import { webcrypto } from "node:crypto";
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The pill is a real consumer of the runtime event and re-reads catalog
// metadata on every one, so counting those reads is how a mounted component
// says it heard the transition. Everything else in the module stays real:
// ota.js reaches rewardsCatalog.js on the acceptance path.
const metadataReads = vi.hoisted(() => vi.fn());
vi.mock("./rewardsCatalog.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./rewardsCatalog.js")>();
  return {
    ...actual,
    getRewardsCatalogMetadata: (...args: unknown[]) => {
      metadataReads();
      return (actual.getRewardsCatalogMetadata as (...rest: unknown[]) => unknown)(...args);
    },
  };
});

import { signCatalogEnvelope } from "../../shared/catalogEnvelopeSignature.js";
import { ACTIVE_CATALOG_SIGNING_KEY_ID } from "../../shared/catalogSigningKeys.js";
import { __resetAppliedReleaseDigestForTests, syncOTAData } from "./ota.js";
import { __resetSessionFloorForTests } from "./ota/acceptedReleaseFloor.js";
import { __resetSectionLedgerForTests, sectionAction } from "./ota/sectionRollback.js";
import { REWARDS_RUNTIME_UPDATED_EVENT } from "./rewardsRuntime.js";
import { getActiveCardArtManifest, resetCardArtToBundled } from "./cardArt/index.js";
import { resetBrandAssetRegistryForTests } from "./brandAssets/brandAssetRegistryCatalog.js";
import CatalogFreshnessPill from "./rewards/CatalogFreshnessPill.js";
import bundledBrandAssetRegistry from "../../catalog/sections/brand-asset-registry.json" with { type: "json" };

const TEST_SUBTLE = webcrypto.subtle;
const store = new Map<string, string>();

globalThis.localStorage = {
  getItem: (key: string) => (store.has(key) ? store.get(key) || null : null),
  setItem: (key: string, value: string) => { store.set(key, String(value)); },
  removeItem: (key: string) => { store.delete(key); },
  clear: () => store.clear(),
} as unknown as Storage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let privateKeyPkcs8: string;
let pinnedKeys: Record<string, string>;
let root: Root | null = null;
let container: HTMLDivElement | null = null;
const events: CustomEvent[] = [];
const capture = (event: Event) => { events.push(event as CustomEvent); };

beforeAll(async () => {
  const pair = await TEST_SUBTLE.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  privateKeyPkcs8 = Buffer.from(await TEST_SUBTLE.exportKey("pkcs8", pair.privateKey)).toString("base64url");
  pinnedKeys = {
    [ACTIVE_CATALOG_SIGNING_KEY_ID]: Buffer.from(await TEST_SUBTLE.exportKey("spki", pair.publicKey)).toString("base64url"),
  };
});

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

function cardArt(accent: string, hash: string) {
  return {
    "Test Card": {
      slug: "test-card",
      path: `/img/card-art/test-card.${hash}.webp`,
      retinaPath: `/img/card-art/test-card.${hash}@2x.webp`,
      bundled: false,
      aspect: 1.586,
      orientation: "landscape",
      accent,
      source: "https://example.com/test-card",
      sourcedAt: daysAgo(30),
    },
  };
}

function brandAssets(domain: string) {
  const registry = structuredClone(bundledBrandAssetRegistry) as { domains: { merchant: Record<string, string> } };
  registry.domains.merchant.teststore = domain;
  return registry;
}

async function release(day: number, sections: Record<string, unknown>) {
  const date = daysAgo(day);
  return signCatalogEnvelope({
    schemaVersion: 2,
    version: `${date}.1`,
    generatedAt: `${date}T00:00:00.000Z`,
    reviewedAt: `${date}T00:00:00.000Z`,
    ...sections,
  }, { privateKeyPkcs8, keyId: ACTIVE_CATALOG_SIGNING_KEY_ID, subtle: TEST_SUBTLE });
}

function jsonResponse(value: unknown, ok = true) {
  const body = JSON.stringify(value);
  return { ok, status: ok ? 200 : 500, text: async () => body, json: async () => value };
}

/** Drive the real sync wrapper against a stubbed catalog endpoint. */
async function sync(envelope: unknown, overrides: Record<string, unknown> = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => (String(url).endsWith("/data/catalog.json")
    ? jsonResponse(envelope)
    : jsonResponse(null, false))));
  await act(async () => {
    await syncOTAData({ pinnedKeys, subtle: TEST_SUBTLE, ...overrides });
  });
}

/** Card art that applies once and cannot be put back. */
function cardArtThatCannotRestore() {
  const real = sectionAction("CARD_ART");
  let calls = 0;
  return {
    CARD_ART: {
      inject: async (payload: unknown) => {
        calls += 1;
        if (calls > 1) throw new Error("restore injector faulted");
        return real.inject(payload);
      },
      reset: async () => { throw new Error("restore reset faulted"); },
    },
  };
}

const cardArtStillBroken = () => ({
  CARD_ART: {
    inject: async () => { throw new Error("still faulted"); },
    reset: async () => { throw new Error("still faulted"); },
  },
});

function brandRegistryThatFaultsOnce() {
  const real = sectionAction("BRAND_ASSET_REGISTRY");
  let calls = 0;
  return {
    BRAND_ASSET_REGISTRY: {
      inject: async (payload: unknown) => {
        calls += 1;
        if (calls === 1) throw new Error("faulted after prevalidation");
        return real.inject(payload);
      },
      reset: real.reset,
    },
  };
}

beforeEach(() => {
  store.clear();
  events.length = 0;
  metadataReads.mockClear();
  __resetSessionFloorForTests();
  __resetAppliedReleaseDigestForTests();
  __resetSectionLedgerForTests();
  resetCardArtToBundled();
  resetBrandAssetRegistryForTests();
  window.addEventListener(REWARDS_RUNTIME_UPDATED_EVENT, capture);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(<CatalogFreshnessPill cards={[]} />); });
});

afterEach(() => {
  window.removeEventListener(REWARDS_RUNTIME_UPDATED_EVENT, capture);
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
  resetCardArtToBundled();
  resetBrandAssetRegistryForTests();
  __resetSectionLedgerForTests();
  store.clear();
});

describe("the runtime notification reports a recovery, and stays quiet otherwise", () => {
  it("tells consumers when a same-digest poll recovers a stranded section", async () => {
    const first = await release(30, { CARD_ART: cardArt("#aaaaaa", "aaaaaaaaaaaa"), BRAND_ASSET_REGISTRY: brandAssets("accepted.example.com") });
    await sync(first, { cache: true });
    expect(events.at(-1)?.detail.catalogHotApplied).toBe(true);

    // Strand card art: applied, then a later section fails and the restore fails.
    const stranding = await release(20, { CARD_ART: cardArt("#bbbbbb", "bbbbbbbbbbbb"), BRAND_ASSET_REGISTRY: brandAssets("candidate-b.example.com") });
    await sync(stranding, { cache: true, sectionActions: { ...cardArtThatCannotRestore(), ...brandRegistryThatFaultsOnce() } });

    // A later release that carries no card art at all, while it stays broken.
    const carriesNoCardArt = await release(10, { BRAND_ASSET_REGISTRY: brandAssets("candidate-c.example.com") });
    await sync(carriesNoCardArt, { cache: true, sectionActions: cardArtStillBroken() });
    expect(events.at(-1)?.detail.unresolvedSections).toEqual(["CARD_ART"]);

    const before = events.length;
    const readsBefore = metadataReads.mock.calls.length;

    // The same release again, with a working injector. Nothing is applied, so
    // hotApplied alone would have left this silent while runtime data changed.
    await sync(carriesNoCardArt, { cache: true });

    expect(events.length).toBe(before + 1);
    expect(events.at(-1)?.detail).toMatchObject({
      source: "ota-sync",
      catalogHotApplied: false,
      recoveredSections: ["CARD_ART"],
      unresolvedSections: [],
    });
    expect(getActiveCardArtManifest()["Test Card"].accent).toBe("#aaaaaa");
    // The mounted consumer heard it and re-read catalog metadata.
    expect(metadataReads.mock.calls.length).toBeGreaterThan(readsBefore);
  });

  it("says nothing at all for a healthy unchanged poll", async () => {
    const only = await release(30, { CARD_ART: cardArt("#aaaaaa", "aaaaaaaaaaaa") });
    await sync(only, { cache: true });
    expect(events).toHaveLength(1);

    const before = metadataReads.mock.calls.length;
    await sync(only, { cache: true });
    await sync(only, { cache: true });

    // Nothing applied and nothing recovered: no event, and no consumer work.
    expect(events).toHaveLength(1);
    expect(metadataReads.mock.calls.length).toBe(before);
  });
});
