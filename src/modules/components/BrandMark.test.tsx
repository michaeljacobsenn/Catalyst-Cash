/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { BrandMark, getBackendBrandAssetImageUrl, getLogoDevImageUrl } from "./BrandMark";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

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

  it("normalizes iCloud+ to the official iCloud icon", () => {
    render(<BrandMark identifier="iCloud+" kind="merchant" size="md" fallback="iCloud+" />);

    expect(container?.querySelector("[data-brand-source='official-icon']")?.getAttribute("data-brand-identifier")).toBe("icloud");
    expect(container?.querySelector("svg")).toBeTruthy();
  });

  it("renders institution aliases as issuer-color surfaces without wordmarks", () => {
    render(<BrandMark identifier="American Express" kind="institution" size="md" fallback="American Express" />);

    expect(container?.querySelector("[data-brand-source='issuer-surface']")?.getAttribute("data-brand-identifier")).toBe("americanexpress");
    expect(container?.querySelector("img")).toBeNull();
    expect(container?.textContent).toBe("");
  });

  it("treats Capital One 360 account names as Capital One issuer surfaces, not Discover", () => {
    render(<BrandMark identifier="360 Checking" kind="institution" size="md" fallback="360 Checking" />);

    const mark = container?.querySelector("[data-brand-source='issuer-surface']");
    expect(mark?.getAttribute("data-brand-identifier")).toBe("capitalone");
    expect(mark?.getAttribute("data-brand-key")).toBe("capital-one");
    expect(container?.querySelector("img")).toBeNull();
    expect(container?.textContent).toBe("");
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

  it.each([
    ["Active & Fit Direct", "activefit", "activeandfitdirect.com"],
    ["Sirius XM", "siriusxm", "siriusxm.com"],
    ["Geico Auto Insurance", "geico", "geico.com"],
    ["Hims", "hims", "hims.com"],
    ["DentalSave Plan", "dentalsave", "dentalsave.com"],
    ["Dad / EZPass", "ezpass", "e-zpassgroup.org"],
  ])("uses the backend high-resolution asset route for recognized brands without local vectors: %s", (label, brandKey, domain) => {
    render(<BrandMark identifier={label} kind="merchant" size="md" fallback={label} />);

    const mark = container?.querySelector("[data-brand-source='backend-brand-asset']");
    const image = container?.querySelector("img");
    expect(mark?.getAttribute("data-brand-identifier")).toBe(brandKey);
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/merchant/");
    expect(image?.getAttribute("src")).toContain(`domain=${encodeURIComponent(domain)}`);
  });

  it("falls back to a brand-owned site icon before rendering initials when the backend image fails", () => {
    render(<BrandMark identifier="Active & Fit Direct" kind="merchant" size="md" fallback="Active & Fit Direct" />);

    const firstImage = container?.querySelector("img");
    expect(firstImage?.getAttribute("src")).toContain("/api/brand-assets/merchant/activefit");

    act(() => {
      firstImage?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    const fallbackImage = container?.querySelector("img");
    expect(container?.querySelector("[data-brand-source='official-site-icon']")).toBeTruthy();
    expect(fallbackImage?.getAttribute("src")).toBe("https://activeandfitdirect.com/apple-touch-icon.png");

    act(() => {
      fallbackImage?.dispatchEvent(new Event("error", { bubbles: true }));
    });
    const faviconImage = container?.querySelector("img");
    expect(faviconImage?.getAttribute("src")).toBe("https://activeandfitdirect.com/favicon.ico");

    act(() => {
      faviconImage?.dispatchEvent(new Event("error", { bubbles: true }));
    });
    expect(container?.querySelector("[data-brand-source='brand-glyph']")).toBeTruthy();
    expect(container?.textContent).toContain("A&F");
  });

  it("builds backend brand asset URLs instead of browser-side favicon URLs", () => {
    const url = getBackendBrandAssetImageUrl("DentalSave Plan", "merchant", 40);
    expect(url).toContain("/api/brand-assets/merchant/dentalsave");
    expect(url).toContain("domain=dentalsave.com");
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
