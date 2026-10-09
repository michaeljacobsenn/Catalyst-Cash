/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const persistentMocks = vi.hoisted(() => ({
  calls: [] as Array<{ source: string | null; enabled: boolean; deferCold: boolean }>,
  fallBackToNetwork: vi.fn(() => false),
  markLoaded: vi.fn(),
}));

// The persistent lease has its own suites. Stubbing it keeps these tests on the
// orchestration this hook adds: source order, viewport deferral, and session reuse.
vi.mock("./usePersistentImageSource.js", () => ({
  usePersistentImageSource: (source: string | null, enabled = true, options: { deferCold?: boolean } = {}) => {
    persistentMocks.calls.push({ source, enabled, deferCold: Boolean(options.deferCold) });
    return {
      src: source,
      decodedSessionReady: false,
      fallBackToNetwork: persistentMocks.fallBackToNetwork,
      markLoaded: persistentMocks.markLoaded,
      retryPending: false,
    };
  },
}));

vi.mock("../imageBlobCache.js", () => ({
  isRemoteImageUrl: (url: string | null | undefined) => /^https?:\/\//i.test(String(url || "")),
}));

import {
  __resetLoadedBrandImageSrcsForTests,
  useBrandMarkImageSource,
  type BrandMarkImageSourceOptions,
} from "./useBrandMarkImageSource.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface ObserverHarness {
  callback: IntersectionObserverCallback;
}
let container: HTMLDivElement | null = null;
let root: Root | null = null;
let observers: ObserverHarness[] = [];
let latest: ReturnType<typeof useBrandMarkImageSource> | null = null;

const BASE: BrandMarkImageSourceOptions = {
  hasOfficialIcon: false,
  preferBackendBrandAsset: true,
  bundledSrc: null,
  backendBrandAssetSrc: null,
  normalizedIdentifier: "chase",
  persistableKind: true,
  imageLoading: "eager",
};

function Probe(props: Partial<BrandMarkImageSourceOptions>) {
  const result = useBrandMarkImageSource({ ...BASE, ...props });
  latest = result;
  return <span ref={result.nearViewportRef} />;
}

function render(props: Partial<BrandMarkImageSourceOptions> = {}) {
  act(() => root?.render(<Probe {...props} />));
}

// A distinct key forces a fresh component instance, which is what a second brand
// mark elsewhere on the page actually is: its own near-viewport state.
function renderFreshMark(key: string, props: Partial<BrandMarkImageSourceOptions> = {}) {
  act(() => root?.render(<Probe key={key} {...props} />));
}

beforeEach(() => {
  observers = [];
  latest = null;
  persistentMocks.calls = [];
  persistentMocks.fallBackToNetwork.mockClear().mockReturnValue(false);
  persistentMocks.markLoaded.mockClear();
  __resetLoadedBrandImageSrcsForTests();
  class MockIntersectionObserver {
    readonly root = null;
    readonly rootMargin = "";
    readonly thresholds = [0];
    readonly disconnect = vi.fn();
    readonly observe = vi.fn();
    readonly takeRecords = vi.fn(() => []);
    readonly unobserve = vi.fn();
    constructor(callback: IntersectionObserverCallback) {
      observers.push({ callback });
    }
  }
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function scrollIntoView() {
  act(() => {
    for (const observer of observers) {
      observer.callback([{ isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
  });
}

const REMOTE = "https://cdn.example.test/chase.png";
const OTHER_REMOTE = "https://cdn.example.test/amex.png";
const BUNDLED = "/assets/chase.svg";

describe("brand mark source resolution", () => {
  it("prefers the backend asset for institution and issuer marks", () => {
    render({ bundledSrc: BUNDLED, backendBrandAssetSrc: REMOTE });
    expect(latest?.src).toBe(REMOTE);
  });

  it("prefers the bundled asset when the backend asset is not preferred", () => {
    render({ preferBackendBrandAsset: false, bundledSrc: BUNDLED, backendBrandAssetSrc: REMOTE });
    expect(latest?.src).toBe(BUNDLED);
  });

  it("resolves nothing when an official vector icon is present", () => {
    render({ hasOfficialIcon: true, bundledSrc: BUNDLED, backendBrandAssetSrc: REMOTE });
    expect(latest?.src).toBeNull();
    expect(latest?.renderedSrc).toBeNull();
  });

  it("falls back to the bundled asset after the backend asset fails", () => {
    render({ bundledSrc: BUNDLED, backendBrandAssetSrc: REMOTE });
    expect(latest?.src).toBe(REMOTE);
    act(() => latest?.handleImageError());
    expect(latest?.src).toBe(BUNDLED);
  });

  it("resolves nothing once every candidate source has failed", () => {
    render({ preferBackendBrandAsset: false, bundledSrc: BUNDLED, backendBrandAssetSrc: null });
    expect(latest?.src).toBe(BUNDLED);
    act(() => latest?.handleImageError());
    expect(latest?.src).toBeNull();
  });

  it("clears failure state when the brand identity changes", () => {
    render({ bundledSrc: BUNDLED, backendBrandAssetSrc: REMOTE });
    act(() => latest?.handleImageError());
    expect(latest?.src).toBe(BUNDLED);
    render({ bundledSrc: BUNDLED, backendBrandAssetSrc: REMOTE, normalizedIdentifier: "amex" });
    expect(latest?.src).toBe(REMOTE);
  });
});

describe("near-viewport deferral", () => {
  it("renders an eager remote source immediately", () => {
    render({ backendBrandAssetSrc: REMOTE, imageLoading: "eager" });
    expect(latest?.renderedSrc).toBe(REMOTE);
    expect(persistentMocks.calls.at(-1)).toMatchObject({ deferCold: false });
  });

  it("defers a cold lazy remote source until it approaches the viewport", () => {
    render({ backendBrandAssetSrc: REMOTE, imageLoading: "lazy" });
    expect(latest?.renderedSrc).toBeNull();
    expect(persistentMocks.calls.at(-1)).toMatchObject({ deferCold: true });

    scrollIntoView();
    expect(latest?.renderedSrc).toBe(REMOTE);
    expect(persistentMocks.calls.at(-1)).toMatchObject({ deferCold: false });
  });

  it("never defers a lazy bundled source, which is not remote", () => {
    render({ preferBackendBrandAsset: false, bundledSrc: BUNDLED, imageLoading: "lazy" });
    expect(latest?.renderedSrc).toBe(BUNDLED);
  });

  it("renders a lazy source immediately once it has loaded this session", () => {
    render({ backendBrandAssetSrc: REMOTE, imageLoading: "lazy" });
    scrollIntoView();
    act(() => latest?.handleImageLoad());
    expect(latest?.imageLoaded).toBe(true);

    // A different, still off-screen mark stays deferred: nothing has loaded it yet.
    renderFreshMark("cold", { backendBrandAssetSrc: OTHER_REMOTE, imageLoading: "lazy", normalizedIdentifier: "amex" });
    expect(latest?.renderedSrc).toBeNull();

    // A fresh off-screen mark for the already-loaded source must not flash a placeholder.
    renderFreshMark("warm", { backendBrandAssetSrc: REMOTE, imageLoading: "lazy", normalizedIdentifier: "chase" });
    expect(latest?.renderedSrc).toBe(REMOTE);
    expect(latest?.imageLoaded).toBe(true);
  });
});

describe("persistent lease and load reporting", () => {
  it("leases a persistent session image only for a persistable remote source", () => {
    render({ backendBrandAssetSrc: REMOTE, persistableKind: true });
    expect(persistentMocks.calls.at(-1)).toMatchObject({ source: REMOTE, enabled: true });

    persistentMocks.calls = [];
    render({ backendBrandAssetSrc: REMOTE, persistableKind: false, normalizedIdentifier: "merchant" });
    expect(persistentMocks.calls.at(-1)).toMatchObject({ source: REMOTE, enabled: false });
  });

  it("does not lease a persistent image for a bundled source", () => {
    render({ preferBackendBrandAsset: false, bundledSrc: BUNDLED });
    expect(persistentMocks.calls.at(-1)).toMatchObject({ source: BUNDLED, enabled: false });
  });

  it("lets the persistent lease absorb an error before marking the source failed", () => {
    persistentMocks.fallBackToNetwork.mockReturnValue(true);
    render({ bundledSrc: BUNDLED, backendBrandAssetSrc: REMOTE });
    act(() => latest?.handleImageError());
    expect(latest?.src).toBe(REMOTE);
  });

  it("reports a successful load to the persistent lease", () => {
    render({ backendBrandAssetSrc: REMOTE });
    act(() => latest?.handleImageLoad());
    expect(persistentMocks.markLoaded).toHaveBeenCalled();
    expect(latest?.imageLoaded).toBe(true);
  });

  it("exposes an image ref for decode confirmation", () => {
    render({ backendBrandAssetSrc: REMOTE });
    expect(latest?.imageRef).toBeTruthy();
    expect(latest?.imageRef.current).toBeNull();
  });
});
