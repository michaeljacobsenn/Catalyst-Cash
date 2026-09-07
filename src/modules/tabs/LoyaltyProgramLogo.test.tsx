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
    fallBackToNetwork: persistentImageMocks.fallBackToNetwork,
    markLoaded: persistentImageMocks.markLoaded,
  }),
}));

import LoyaltyProgramLogo from "./LoyaltyProgramLogo";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  persistentImageMocks.fallBackToNetwork.mockReset();
  persistentImageMocks.fallBackToNetwork.mockReturnValue(false);
  persistentImageMocks.markLoaded.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  root = null;
  container?.remove();
  container = null;
});

function render(logoUrl: string | null = "https://example.test/marriott.png") {
  act(() => {
    root?.render(<LoyaltyProgramLogo logoUrl={logoUrl} name="Marriott Bonvoy" />);
  });
}

describe("LoyaltyProgramLogo", () => {
  it("resolves a bundled logo when a known program has no saved URL", () => {
    act(() => {
      root?.render(<LoyaltyProgramLogo catalogId="world-of-hyatt" logoUrl={null} name="World of Hyatt" />);
    });

    const logo = container?.querySelector('[data-loyalty-program-logo="World of Hyatt"]');
    expect(logo).toBeTruthy();
    expect(logo?.getAttribute("src")).toContain("world-of-hyatt.811ee4a87874.webp");
    expect(logo?.getAttribute("loading")).toBe("lazy");
    expect(container?.querySelector("[data-loyalty-program-logo-fallback]")).toBeNull();
  });

  it("prefers the bundled logo over a path only the marketing site serves", () => {
    // Eight bundled programs advertise `/img/loyalty-logos/<slug>.webp`. The app
    // serves no `img/` directory of its own, so on the native WebView origin
    // that path resolves to nothing — and taking it in preference to an image
    // already inside the bundle turned those rows into monograms.
    act(() => {
      root?.render(<LoyaltyProgramLogo catalogId="aeroplan" logoUrl="/img/loyalty-logos/aeroplan.webp" name="Aeroplan" />);
    });

    const logo = container?.querySelector('[data-loyalty-program-logo="Aeroplan"]');
    expect(logo?.getAttribute("src")).toContain("aeroplan.de2c2ba06d09.webp");
    expect(logo?.getAttribute("src")).not.toBe("/img/loyalty-logos/aeroplan.webp");
  });

  it("still prefers a released remote logo over the bundled one", () => {
    // The remote URL is the released logo and goes through the freshness-checked
    // image cache; only unservable local paths lose to the bundle.
    act(() => {
      root?.render(<LoyaltyProgramLogo catalogId="aeroplan" logoUrl="https://catalystcash.app/img/loyalty-logos/aeroplan.de2c2ba06d09.webp" name="Aeroplan" />);
    });

    expect(container?.querySelector('[data-loyalty-program-logo="Aeroplan"]')?.getAttribute("src"))
      .toBe("https://catalystcash.app/img/loyalty-logos/aeroplan.de2c2ba06d09.webp");
  });

  it("keeps an unservable path when nothing is bundled for the program", () => {
    // No bundled asset exists for a user-entered program, so the local path is
    // still the best available guess and the behaviour is unchanged.
    act(() => {
      root?.render(<LoyaltyProgramLogo catalogId="not-a-bundled-program" logoUrl="/img/loyalty-logos/mystery.webp" name="Mystery Club" />);
    });

    expect(container?.querySelector('[data-loyalty-program-logo="Mystery Club"]')?.getAttribute("src"))
      .toBe("/img/loyalty-logos/mystery.webp");
  });

  it("uses a polished program-specific fallback when recovery is exhausted", () => {
    render();
    act(() => {
      container?.querySelector("img")?.dispatchEvent(new Event("error"));
    });

    const fallback = container?.querySelector("[data-loyalty-program-logo-fallback='Marriott Bonvoy']") as HTMLElement | null;
    expect(fallback).toBeTruthy();
    expect(fallback?.style.backgroundImage).toContain("linear-gradient");
    expect(container?.textContent).toContain("MB");
    expect(container?.querySelector("svg")).toBeTruthy();
  });

  it("keeps the image mounted when the persistent source starts recovery", () => {
    persistentImageMocks.fallBackToNetwork.mockReturnValue(true);
    render();
    act(() => {
      container?.querySelector("img")?.dispatchEvent(new Event("error"));
    });

    expect(persistentImageMocks.fallBackToNetwork).toHaveBeenCalledOnce();
    expect(container?.querySelector("img")).toBeTruthy();
    expect(container?.querySelector("[data-loyalty-program-logo-fallback]")).toBeNull();
  });
});
