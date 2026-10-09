/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const persistentImageMocks = vi.hoisted(() => ({
  fallBackToNetwork: vi.fn(() => false),
  markLoaded: vi.fn(),
}));

vi.mock("../hooks/usePersistentImageSource.js", () => ({
  usePersistentImageSource: (source: string | null) => ({
    src: source,
    isObjectUrl: false,
    fallBackToNetwork: persistentImageMocks.fallBackToNetwork,
    markLoaded: persistentImageMocks.markLoaded,
  }),
}));

import { BrandMark, getBackendBrandAssetImageUrl, getLogoDevImageUrl } from "./BrandMark";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  persistentImageMocks.fallBackToNetwork.mockReset();
  persistentImageMocks.fallBackToNetwork.mockReturnValue(false);
  persistentImageMocks.markLoaded.mockReset();
});

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

describe("BrandMark", () => {
  it("exposes a valid named image role", () => {
    render(<BrandMark identifier="Spotify" kind="merchant" size="md" fallback="Spotify" />);

    const mark = container?.querySelector('[role="img"]');
    expect(mark?.getAttribute("aria-label")).toBe("Spotify");
  });

  it("renders bundled SVGs before runtime logo lookup when no official local vector exists", () => {
    render(<BrandMark identifier="NFLX*SUBSCRIPTION" kind="merchant" size="md" fallback="Netflix" />);

    const mark = container?.querySelector("[data-brand-source='bundled']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-identifier")).toBe("netflix");
    expect(image?.getAttribute("src")).toContain("svg");
  });

  it("uses neutral fallback for unrecognized raw descriptors instead of external lookup", () => {
    render(<BrandMark identifier="ZZZ*1234SUBSCR" kind="merchant" size="sm" fallback="ZZZ*1234SUBSCR" />);

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='category']")).toBeTruthy();
    expect(container?.textContent).toBe("");
    expect(getLogoDevImageUrl("ZZZ*1234SUBSCR", "merchant", 40)).toBeNull();
  });

  it("lets the backend resolve clean future merchant labels without an app-side domain", () => {
    const url = getBackendBrandAssetImageUrl("Future Brand", "merchant", 40);
    expect(url).toContain("/api/brand-assets/merchant/futurebrand");
    expect(url).toContain("label=Future+Brand");
    expect(url).not.toContain("domain=");
  });

  it("does not request merchant logos for peer-transfer descriptors", () => {
    render(<BrandMark identifier="Zelle Money Sent Matthew Albert" kind="merchant" size="md" fallback="Matthew Albert" />);

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='category']")).toBeTruthy();
    expect(getBackendBrandAssetImageUrl("Zelle Money Sent Matthew Albert", "merchant", 40)).toBeNull();
  });

  it("keeps Logo.dev disabled for every BrandMark kind", () => {
    expect(getLogoDevImageUrl("Chipotle", "merchant", 40)).toBeNull();
    expect(getLogoDevImageUrl("Citi", "issuer", 64)).toBeNull();
    expect(getLogoDevImageUrl("BTC-USD", "asset", 40)).toBeNull();
    expect(getLogoDevImageUrl(null, "merchant", 40)).toBeNull();
  });

  it("renders generic bill categories as neutral category glyphs, not initial avatars", () => {
    render(<BrandMark identifier="Internet" kind="merchant" size="md" fallback="Internet" />);

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='category']")).toBeTruthy();
    expect(container?.textContent).toBe("");
  });

  it("renders custom user-named bills as neutral category glyphs", () => {
    render(<BrandMark identifier="Brickell Shampoo" kind="merchant" size="md" fallback="Brickell Shampoo" />);

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='category']")).toBeTruthy();
    expect(container?.textContent).toBe("");
    expect(container?.querySelector("svg path")?.getAttribute("d")).not.toContain("11.017");
  });

  it("lets financial rows force unmatched custom merchants to the neutral bill glyph", () => {
    render(
      <BrandMark
        identifier="Brickell Shampoo"
        kind="merchant"
        size="md"
        fallback="Brickell Shampoo"
        allowBrandGlyphs={false}
        genericFallbackMode="bill"
      />
    );

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='category']")).toBeTruthy();
    expect(container?.textContent).toBe("");
  });

  it.each([
    "Haircut",
    "SIUH Parking Garage",
    "Staten Island Oral Ma",
  ])("renders local or partial merchant %s as a generic category glyph", (label) => {
    render(<BrandMark identifier={label} kind="merchant" size="md" fallback={label} />);

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='category']")).toBeTruthy();
    expect(container?.textContent).toBe("");
  });

  it("normalizes iCloud+ to the official iCloud icon", () => {
    render(<BrandMark identifier="iCloud+" kind="merchant" size="md" fallback="iCloud+" />);

    expect(container?.querySelector("[data-brand-source='official-icon']")?.getAttribute("data-brand-identifier")).toBe("icloud");
    expect(container?.querySelector("svg")).toBeTruthy();
  });

  it("uses backend institution logos before bundled fallback surfaces", () => {
    render(<BrandMark identifier="American Express" kind="institution" size="md" fallback="American Express" />);

    const mark = container?.querySelector("[data-brand-source='backend-brand-asset']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-identifier")).toBe("americanexpress");
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/institution/americanexpress");
    expect(image?.getAttribute("src")).toContain("domain=americanexpress.com");
    expect(image?.getAttribute("src")).not.toContain("svg");
    expect(container?.textContent).toBe("AE");
  });

  it("treats Capital One 360 account names as Capital One backend assets, not Discover", () => {
    render(<BrandMark identifier="360 Checking" kind="institution" size="md" fallback="360 Checking" />);

    const mark = container?.querySelector("[data-brand-source='backend-brand-asset']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-identifier")).toBe("capitalone");
    expect(mark?.getAttribute("data-brand-key")).toBe("capital-one");
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/institution/capitalone");
    expect(image?.getAttribute("src")).toContain("domain=capitalone.com");
    expect(image?.getAttribute("src")).not.toContain("svg");
    expect(container?.textContent).toBe("CO");
  });

  it("routes unbundled institutions through the backend logo proxy before issuer surfaces", () => {
    render(<BrandMark identifier="Citi" kind="institution" size="md" fallback="Citi" />);

    const mark = container?.querySelector("[data-brand-source='backend-brand-asset']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-identifier")).toBe("citi");
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/institution/citi");
    expect(image?.getAttribute("src")).toContain("domain=citi.com");
  });

  it("uses backend issuer logos for issuer surfaces", () => {
    render(<BrandMark identifier="Capital One" kind="issuer" size="md" fallback="Capital One" />);

    const mark = container?.querySelector("[data-brand-source='backend-brand-asset']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-kind")).toBe("issuer");
    expect(mark?.getAttribute("data-brand-identifier")).toBe("capitalone");
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/issuer/capitalone");
    expect(image?.getAttribute("src")).toContain("domain=capitalone.com");
    expect(image?.getAttribute("src")).not.toContain("svg");
  });

  it("uses backend asset logos for verified crypto symbols", () => {
    render(<BrandMark identifier="BTC-USD" kind="asset" size="md" fallback="BTC-USD" />);

    const mark = container?.querySelector("[data-brand-source='backend-brand-asset']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-kind")).toBe("asset");
    expect(mark?.getAttribute("data-brand-identifier")).toBe("btc");
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/asset/btc");
    expect(image?.getAttribute("src")).toContain("domain=bitcoin.org");
  });

  it("falls back to an asset symbol monogram for unsupported crypto symbols", () => {
    render(<BrandMark identifier="DOT-USD" kind="asset" size="md" fallback="DOT-USD" />);

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='monogram']")).toBeTruthy();
    expect(container?.textContent).toBe("DOT");
  });

  it("renders a static light plate for LINK asset logos that need contrast", () => {
    render(<BrandMark identifier="LINK-USD" kind="asset" size="md" fallback="LINK-USD" />);

    const plate = container?.querySelector("[data-brand-light-plate='true']") as HTMLElement | null;
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(plate).toBeTruthy();
    expect(plate?.style.backgroundColor).toBe("rgb(255, 255, 255)");
  });

  it("renders an asset symbol placeholder while backend asset images load", () => {
    render(<BrandMark identifier="ETH-USD" kind="asset" size="md" fallback="ETH-USD" />);

    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-pending-placeholder='asset']")).toBeTruthy();
    expect(container?.querySelector("svg")).toBeNull();
    expect(container?.textContent).toBe("ETH");
  });

  it.each([
    ["Chainlink", "merchant", "chain.link"],
    ["Coinbase", "merchant", "coinbase.com"],
    ["Citi", "institution", "citi.com"],
    ["Apple", "issuer", "apple.com"],
  ] as const)("renders a static light plate for %s backend images that need contrast", (label, kind, domain) => {
    render(<BrandMark identifier={label} kind={kind} size="md" fallback={label} domain={domain} />);

    const plate = container?.querySelector("[data-brand-light-plate='true']") as HTMLElement | null;
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(plate).toBeTruthy();
    expect(plate?.style.backgroundColor).toBe("rgb(255, 255, 255)");
  });

  it("does not render a light plate for backend images without contrast metadata", () => {
    render(<BrandMark identifier="Chase" kind="institution" size="md" fallback="Chase" />);

    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-light-plate='true']")).toBeNull();
  });

  it("prefers backend institution assets when both backend and bundled sources are available", () => {
    render(<BrandMark identifier="Ally" kind="institution" size="md" fallback="Ally" />);

    const image = container?.querySelector("img");
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/institution/ally");
    expect(image?.getAttribute("src")).toContain("domain=ally.com");
    expect(image?.getAttribute("src")).not.toContain("svg");
  });

  it("falls back to bundled institution assets when the backend image fails", () => {
    render(<BrandMark identifier="Ally" kind="institution" size="md" fallback="Ally" />);

    const backendImage = container?.querySelector("img");
    act(() => {
      backendImage?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    const bundledImage = container?.querySelector("img");
    expect(container?.querySelector("[data-brand-source='bundled']")).toBeTruthy();
    expect(bundledImage?.getAttribute("src")).toContain("svg");
  });

  it("renders an issuer-aware institution placeholder while backend institution images load", () => {
    render(<BrandMark identifier="Capital One" kind="institution" size="md" fallback="Capital One" />);

    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-pending-placeholder='institution']")).toBeTruthy();
    expect(container?.textContent).toBe("CO");
  });

  it("renders an issuer-aware placeholder while backend issuer images load", () => {
    render(<BrandMark identifier="Citi" kind="issuer" size="md" fallback="Citi" />);

    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-pending-placeholder='issuer']")).toBeTruthy();
    expect(container?.textContent).toBe("C");
  });

  it("renders a polished issuer-aware fallback after remote recovery is exhausted", () => {
    render(<BrandMark identifier="Capital One" kind="issuer" size="md" fallback="Capital One" />);

    const image = container?.querySelector("img");
    act(() => {
      image?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='financial-fallback']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-financial-fallback='terminal']")).toBeTruthy();
    expect(container?.textContent).toContain("CO");
  });

  it("keeps a failed WebKit decode on the shared recovery path before using terminal fallback", async () => {
    const completeDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "complete");
    const naturalWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "naturalWidth");
    const decodeDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode");
    persistentImageMocks.fallBackToNetwork.mockReturnValue(true);
    Object.defineProperty(HTMLImageElement.prototype, "complete", { configurable: true, get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => 0 });
    Object.defineProperty(HTMLImageElement.prototype, "decode", {
      configurable: true,
      value: () => Promise.reject(new Error("decode failed")),
    });

    try {
      render(<BrandMark identifier="Ally" kind="institution" size="md" fallback="Ally" />);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(persistentImageMocks.fallBackToNetwork).toHaveBeenCalled();
      expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
      expect(container?.querySelector("[data-brand-source='financial-fallback']")).toBeNull();
    } finally {
      if (completeDescriptor) Object.defineProperty(HTMLImageElement.prototype, "complete", completeDescriptor);
      if (naturalWidthDescriptor) Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", naturalWidthDescriptor);
      if (decodeDescriptor) Object.defineProperty(HTMLImageElement.prototype, "decode", decodeDescriptor);
      else delete (HTMLImageElement.prototype as HTMLImageElement & { decode?: unknown }).decode;
    }
  });

  it("applies the requested image fit to remote images", () => {
    render(<BrandMark identifier="Chipotle" kind="merchant" size="md" fallback="Chipotle" imageFit="contain" />);

    const image = container?.querySelector("img") as HTMLImageElement | null;
    expect(image?.style.objectFit).toBe("contain");
  });

  it("clips remote images to the rounded mark frame", () => {
    render(<BrandMark identifier="Chase" kind="institution" size="md" fallback="Chase" imageFit="cover" />);

    const image = container?.querySelector("img") as HTMLImageElement | null;
    expect(image?.style.objectFit).toBe("cover");
    expect(image?.style.borderRadius).toBe("inherit");
    expect(image?.style.transform).toBe("translateZ(0)");
  });

  it("uses contain as the default image fit for institution and issuer marks", () => {
    render(<BrandMark identifier="Chase" kind="institution" size="md" fallback="Chase" />);

    const image = container?.querySelector("img") as HTMLImageElement | null;
    expect(image?.style.objectFit).toBe("contain");
  });

  it("defaults first-visible marks to eager loading and preserves explicit browse-only lazy priority", () => {
    render(<BrandMark identifier="Chipotle" kind="merchant" size="md" fallback="Chipotle" />);
    expect(container?.querySelector("img")?.getAttribute("loading")).toBe("eager");

    act(() => {
      root?.render(
        <BrandMark
          identifier="Chipotle"
          kind="merchant"
          size="md"
          fallback="Chipotle"
          imageLoading="lazy"
        />,
      );
    });
    expect(container?.querySelector("img")?.getAttribute("loading")).toBe("lazy");
  });

  it("does not advance image sources from fake timer expiry", () => {
    vi.useFakeTimers();
    render(<BrandMark identifier="Chipotle" kind="merchant" size="md" fallback="Chipotle" timeoutMs={25} />);

    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("img")?.getAttribute("src")).toContain("/api/brand-assets/merchant/chipotle");
  });

  it("renders a custom pending fallback while remote images load", () => {
    render(
      <BrandMark
        identifier="Chipotle"
        kind="merchant"
        size="md"
        fallback="Chipotle"
        pendingFallback={<span data-custom-pending-fallback="true">Pending</span>}
      />
    );

    expect(container?.querySelector("[data-brand-pending-fallback='custom']")).toBeTruthy();
    expect(container?.querySelector("[data-custom-pending-fallback='true']")).toBeTruthy();
  });

  it("renders a custom terminal fallback when no logo source remains", () => {
    render(
      <BrandMark
        identifier="ZZZ*1234SUBSCR"
        kind="merchant"
        size="md"
        fallback="ZZZ*1234SUBSCR"
        terminalFallback={<span data-custom-terminal-fallback="true">Terminal</span>}
      />
    );

    expect(container?.querySelector("[data-brand-source='terminal-fallback']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-terminal-fallback='custom']")).toBeTruthy();
    expect(container?.querySelector("[data-custom-terminal-fallback='true']")).toBeTruthy();
  });

  it.each([
    ["ChatGPT Pro", "chatgpt"],
    ["Google AI Pro", "googleai"],
    ["Acura Payment", "acura"],
    ["Hevy Pro", "hevy"],
  ])("renders an official local brand icon for %s without a remote token", (label, brandKey) => {
    render(<BrandMark identifier={label} kind="merchant" size="md" fallback={label} />);

    const mark = container?.querySelector("[data-brand-source='official-icon']");
    expect(mark?.getAttribute("data-brand-identifier")).toBe(brandKey);
    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("svg")).toBeTruthy();
  });

  it("keeps an official contrast plate when a surface clears the outer background", () => {
    render(
      <BrandMark
        identifier="Apple Store"
        kind="merchant"
        size="md"
        fallback="Apple Store"
        style={{ background: "transparent" }}
      />
    );

    const mark = container?.querySelector("[data-brand-source='official-icon']") as HTMLElement | null;
    const plate = container?.querySelector("[data-brand-official-plate='true']") as HTMLElement | null;
    expect(mark?.style.backgroundColor).toBe("transparent");
    expect(plate).toBeTruthy();
    expect(plate?.style.backgroundColor).toBe("rgb(255, 255, 255)");
    expect(container?.querySelector("svg")?.style.position).toBe("relative");
  });

  it.each([
    ["Chipotle", "chipotle", "chipotle.com"],
    ["Trader Joe's", "traderjoes", "traderjoes.com"],
    ["Shell", "shell", "shell.com"],
    ["Active & Fit Direct", "activefit", "activeandfitdirect.com"],
    ["Sirius XM", "siriusxm", "siriusxm.com"],
    ["Geico Auto Insurance", "geico", "geico.com"],
    ["Hims", "hims", "hims.com"],
    ["DentalSave Plan", "dentalsave", "dentalsave.com"],
    ["Dad / EZPass", "ezpass", "e-zpassgroup.org"],
    ["G2A Com", "g2a", "g2a.com"],
    ["Active N Fit Dirsan", "activefit", "activeandfitdirect.com"],
    ["ParkMobile Zone 12345", "parkmobile", "parkmobile.us"],
    ["One Medical Membership", "onemedical", "onemedical.com"],
    ["H Mart", "hmart", "hmart.com"],
  ])("uses the backend high-resolution asset route for recognized brands without local vectors: %s", (label, brandKey, domain) => {
    render(<BrandMark identifier={label} kind="merchant" size="md" fallback={label} />);

    const mark = container?.querySelector("[data-brand-source='backend-brand-asset']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-identifier")).toBe(brandKey);
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/merchant/");
    expect(image?.getAttribute("src")).toContain(`domain=${encodeURIComponent(domain)}`);
    expect(image?.getAttribute("src")).toContain("v=v3");
    expect(image?.getAttribute("src")).not.toContain(".svg");
  });

  it("does not render the removed bad bundled Chipotle asset", () => {
    render(<BrandMark identifier="Chipotle" kind="merchant" size="md" fallback="Chipotle" />);

    expect(container?.querySelector("[data-brand-source='bundled']")).toBeNull();
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("img")?.getAttribute("src")).toContain("domain=chipotle.com");
  });

  it("never emits official-site icon URLs for rendered image sources", () => {
    render(<BrandMark identifier="Shell" kind="merchant" size="md" fallback="Shell" domain="https://shell.com/account" />);

    const src = container?.querySelector("img")?.getAttribute("src") || "";
    expect(src).not.toMatch(/^https:\/\/[^/]+\/apple-touch-icon\.png$/);
    expect(src).not.toMatch(/^https:\/\/[^/]+\/favicon\.ico$/);
    expect(src).toContain("/api/brand-assets/merchant/");
  });

  it("keeps remote images invisible until load so browser broken-image glyphs never flash", () => {
    render(<BrandMark identifier="Chipotle" kind="merchant" size="md" fallback="Chipotle" />);

    const pendingImage = container?.querySelector("img") as HTMLImageElement | null;
    expect(pendingImage?.getAttribute("src")).toContain("domain=chipotle.com");
    expect(pendingImage?.style.opacity).toBe("0");
    expect(container?.textContent).toBe("CH");
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();

    Object.defineProperty(pendingImage as HTMLImageElement, "naturalWidth", { configurable: true, value: 128 });
    Object.defineProperty(pendingImage as HTMLImageElement, "naturalHeight", { configurable: true, value: 128 });
    act(() => {
      pendingImage?.dispatchEvent(new Event("load", { bubbles: true }));
    });

    const loadedImage = container?.querySelector("img") as HTMLImageElement | null;
    expect(loadedImage?.style.opacity).toBe("1");
    expect(container?.textContent).toBe("");
  });

  it("marks already-complete remote images loaded when the load event was missed", () => {
    const completeDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "complete");
    const naturalWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "naturalWidth");

    Object.defineProperty(HTMLImageElement.prototype, "complete", { configurable: true, get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => 128 });

    try {
      render(<BrandMark identifier="360 Checking" kind="institution" size="md" fallback="360 Checking" />);

      const image = container?.querySelector("img") as HTMLImageElement | null;
      expect(image?.getAttribute("src")).toContain("/api/brand-assets/institution/capitalone");
      expect(image?.style.opacity).toBe("1");
      expect(container?.querySelector("[data-brand-pending-placeholder='institution']")).toBeNull();
    } finally {
      if (completeDescriptor) Object.defineProperty(HTMLImageElement.prototype, "complete", completeDescriptor);
      if (naturalWidthDescriptor) Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", naturalWidthDescriptor);
    }
  });

  it("marks decoded remote images loaded without depending on the load event", async () => {
    const naturalWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "naturalWidth");
    const decodeDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode");
    let naturalWidth = 0;

    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => naturalWidth });
    Object.defineProperty(HTMLImageElement.prototype, "decode", {
      configurable: true,
      value: () => {
        naturalWidth = 128;
        return Promise.resolve();
      },
    });

    try {
      render(<BrandMark identifier="Ally" kind="institution" size="md" fallback="Ally" />);

      const pendingImage = container?.querySelector("img") as HTMLImageElement | null;
      expect(pendingImage?.style.opacity).toBe("0");

      await act(async () => {
        await Promise.resolve();
      });

      const loadedImage = container?.querySelector("img") as HTMLImageElement | null;
      expect(loadedImage?.getAttribute("src")).toContain("/api/brand-assets/institution/ally");
      expect(loadedImage?.style.opacity).toBe("1");
      expect(container?.querySelector("[data-brand-pending-placeholder='institution']")).toBeNull();
    } finally {
      if (naturalWidthDescriptor) Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", naturalWidthDescriptor);
      if (decodeDescriptor) Object.defineProperty(HTMLImageElement.prototype, "decode", decodeDescriptor);
      else delete (HTMLImageElement.prototype as HTMLImageElement & { decode?: unknown }).decode;
    }
  });

  it("keeps previously loaded brand image URLs visible immediately after remount", () => {
    const props = {
      identifier: "Loaded Cache Test",
      kind: "merchant" as const,
      size: "md" as const,
      fallback: "Loaded Cache Test",
      domain: "cache-test.example.com",
    };
    render(<BrandMark {...props} />);

    const firstImage = container?.querySelector("img") as HTMLImageElement | null;
    expect(firstImage?.style.opacity).toBe("0");
    Object.defineProperty(firstImage as HTMLImageElement, "naturalWidth", { configurable: true, value: 128 });
    act(() => {
      firstImage?.dispatchEvent(new Event("load", { bubbles: true }));
    });
    expect((container?.querySelector("img") as HTMLImageElement | null)?.style.opacity).toBe("1");

    act(() => {
      root?.unmount();
    });
    root = createRoot(container as HTMLDivElement);
    act(() => {
      root?.render(<BrandMark {...props} />);
    });

    const remountedImage = container?.querySelector("img") as HTMLImageElement | null;
    expect(remountedImage?.style.opacity).toBe("1");
  });

  it("falls back from curated backend assets directly to terminal fallback without official-site URLs", () => {
    render(<BrandMark identifier="Active & Fit Direct" kind="merchant" size="md" fallback="Active & Fit Direct" />);

    const firstImage = container?.querySelector("img");
    expect(firstImage?.getAttribute("src")).toContain("/api/brand-assets/merchant/activefit");
    expect(firstImage?.style.opacity).toBe("0");

    act(() => {
      firstImage?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='brand-glyph']")).toBeTruthy();
    expect(container?.textContent).toContain("A&F");
    expect(container?.innerHTML).not.toContain("apple-touch-icon.png");
    expect(container?.innerHTML).not.toContain("favicon.ico");
  });

  it("does not use explicit merchant website domains for browser-side icons", () => {
    render(
      <BrandMark
        identifier="Local Merchant"
        kind="merchant"
        size="md"
        fallback="Local Merchant"
        domain="https://www.example-shop.com/billing"
      />
    );

    const backendImage = container?.querySelector("img");
    expect(backendImage?.getAttribute("src")).toContain("/api/brand-assets/merchant/localmerchant");
    expect(backendImage?.getAttribute("src")).toContain("domain=example-shop.com");

    act(() => {
      backendImage?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    expect(container?.querySelector("img")).toBeNull();
    expect(container?.querySelector("[data-brand-source='monogram']")).toBeTruthy();
    expect(container?.textContent).toBe("LM");
    expect(container?.innerHTML).not.toContain("https://example-shop.com/apple-touch-icon.png");
    expect(container?.innerHTML).not.toContain("https://example-shop.com/favicon.ico");
  });

  it.each([
    ["Planet Fitness", "PF"],
    ["GEICO Auto Insurance", "GE"],
    ["Trader Joe's", "TJ"],
    ["Verizon Mobile", "VZ"],
    ["Chipotle", "CH"],
  ])("falls back to the %s glyph instead of an unknown placeholder when remote images fail", (label, glyph) => {
    render(<BrandMark identifier={label} kind="merchant" size="md" fallback={label} />);

    for (let index = 0; index < 3; index += 1) {
      const image = container?.querySelector("img");
      act(() => {
        image?.dispatchEvent(new Event("error", { bubbles: true }));
      });
    }

    expect(container?.querySelector("[data-brand-source='brand-glyph']")).toBeTruthy();
    expect(container?.textContent).toContain(glyph);
    expect(container?.textContent).not.toContain("?");
  });

  it("keeps merchants with available logo sources on the logo path before terminal fallback", () => {
    render(<BrandMark identifier="Shell" kind="merchant" size="md" fallback="Shell" />);

    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-source='monogram']")).toBeNull();
    expect(container?.querySelector("img")?.getAttribute("src")).toContain("domain=shell.com");
  });

  it("builds backend brand asset URLs instead of browser-side favicon URLs", () => {
    expect(getLogoDevImageUrl("DentalSave Plan", "merchant", 40)).toBeNull();
    const url = getBackendBrandAssetImageUrl("DentalSave Plan", "merchant", 40);
    expect(url).toContain("/api/brand-assets/merchant/dentalsave");
    expect(url).toContain("domain=dentalsave.com");
    expect(url).toContain("v=v3");

    const institutionUrl = getBackendBrandAssetImageUrl("Citi", "institution", 40);
    expect(institutionUrl).toContain("/api/brand-assets/institution/citi");
    expect(institutionUrl).toContain("domain=citi.com");

    const issuerUrl = getBackendBrandAssetImageUrl("Citi", "issuer", 40);
    expect(issuerUrl).toContain("/api/brand-assets/issuer/citi");
    expect(issuerUrl).toContain("domain=citi.com");
  });

  it.each([
    ["Publix", "publix.com"],
    ["Liberty Mutual", "libertymutual.com"],
    ["The Wall Street Journal", "wsj.com"],
    ["MTA", "mta.info"],
    ["USPS", "usps.com"],
  ])("resolves expanded expense brands through the backend asset route: %s", (label, domain) => {
    render(<BrandMark identifier={label} kind="merchant" size="md" fallback={label} />);

    const image = container?.querySelector("img");
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(image?.getAttribute("src")).toContain(`domain=${encodeURIComponent(domain)}`);
  });

  it("uses merchant website domains from transaction data even when the merchant is not curated", () => {
    const url = getBackendBrandAssetImageUrl("Local Merchant", "merchant", 40, "https://www.example-shop.com/billing");
    expect(url).toContain("/api/brand-assets/merchant/localmerchant");
    expect(url).toContain("domain=example-shop.com");
  });
});
