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
