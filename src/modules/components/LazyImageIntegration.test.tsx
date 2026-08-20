/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const imageGateMocks = vi.hoisted(() => ({
  nearViewport: false,
  persistent: vi.fn(),
}));

vi.mock("../hooks/useNearViewport.js", () => ({
  useNearViewport: () => ({
    nearViewport: imageGateMocks.nearViewport,
    ref: vi.fn(),
  }),
}));

vi.mock("../hooks/usePersistentImageSource.js", () => ({
  usePersistentImageSource: (
    source: string | null,
    _enabled = true,
    options: { deferCold?: boolean } = {},
  ) => {
    imageGateMocks.persistent(source, options);
    return {
      src: options.deferCold ? null : source,
      decodedSessionReady: false,
      fallBackToNetwork: vi.fn(() => false),
      markLoaded: vi.fn(),
      retryPending: false,
    };
  },
}));

import type { ResolvedCardArt } from "../cardArt/index.js";
import CardArtImage from "./CardArtImage.js";
import BrandMark from "./BrandMark.js";
import LoyaltyProgramLogo from "../tabs/LoyaltyProgramLogo.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const art: ResolvedCardArt = {
  cardKey: "Deferred Card",
  slug: "deferred-card",
  path: "/img/card-art/deferred-card.webp",
  bundled: false,
  aspect: 1.587,
  orientation: "landscape",
  accent: "#1769AA",
  source: "https://example.test/card",
  sourcedAt: "2026-08-19",
  src: "https://images.example.com/deferred-card.webp",
  fallbackSrc: "/assets/card-art/deferred-card.webp",
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(element: React.ReactNode) {
  act(() => root?.render(element));
}

beforeEach(() => {
  imageGateMocks.nearViewport = false;
  imageGateMocks.persistent.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

describe("lazy image component integration", () => {
  it("keeps cold card-art network work gated while the bundled face remains visible", () => {
    render(<CardArtImage art={art} />);

    expect(imageGateMocks.persistent).toHaveBeenCalledWith(art.src, { deferCold: true });
    expect(container?.querySelector("[data-card-art-preferred='true']")?.getAttribute("src")).toBeNull();
    expect(container?.querySelector("[data-card-art-local-fallback='true']")?.getAttribute("src")).toBe(art.fallbackSrc);
  });

  it("keeps a cold brand request gated behind its accessible fallback", () => {
    render(<BrandMark identifier="Chase" kind="institution" size="md" fallback="Chase" imageLoading="lazy" />);

    expect(imageGateMocks.persistent).toHaveBeenCalledWith(
      expect.stringContaining("/api/brand-assets/institution/chase"),
      { deferCold: true },
    );
    expect(container?.querySelector("img")?.getAttribute("src")).toBeNull();
    expect(container?.querySelector("[role='img']")?.getAttribute("aria-label")).toBe("Chase");
  });

  it("keeps a cold loyalty logo gated and opens the exact source near-viewport", () => {
    const source = "https://images.example.com/loyalty.png";
    render(<LoyaltyProgramLogo logoUrl={source} name="Marriott Bonvoy" />);

    expect(imageGateMocks.persistent).toHaveBeenLastCalledWith(source, { deferCold: true });
    expect(container?.querySelector("[data-loyalty-program-logo-fallback='Marriott Bonvoy']")).toBeTruthy();

    imageGateMocks.nearViewport = true;
    render(<LoyaltyProgramLogo logoUrl={source} name="Marriott Bonvoy" />);

    expect(imageGateMocks.persistent).toHaveBeenLastCalledWith(source, { deferCold: false });
    expect(container?.querySelector("[data-loyalty-program-logo='Marriott Bonvoy']")?.getAttribute("src")).toBe(source);
  });
});
