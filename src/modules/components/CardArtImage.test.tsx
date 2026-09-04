/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const persistentSourceMocks = vi.hoisted(() => ({
  fallBackToNetwork: vi.fn(),
  markLoaded: vi.fn(),
}));

vi.mock("../hooks/usePersistentImageSource.js", () => ({
  usePersistentImageSource: (source: string | null) => ({
    src: source,
    fallBackToNetwork: persistentSourceMocks.fallBackToNetwork,
    markLoaded: persistentSourceMocks.markLoaded,
    retryPending: false,
  }),
}));

import CardArtImage from "./CardArtImage.js";
import type { ResolvedCardArt } from "../cardArt/index.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const art: ResolvedCardArt = {
  cardKey: "Discover it Cash Back",
  slug: "discover-it-cash-back",
  path: "/img/card-art/discover-it-cash-back.hash.webp",
  bundled: false,
  aspect: 1.587,
  orientation: "landscape",
  accent: "#1769AA",
  source: "https://www.discover.com/company/newsroom/media-downloads/",
  sourcedAt: "2026-07-16",
  src: "https://catalystcash.app/img/card-art/discover-it-cash-back.hash.webp",
  fallbackSrc: "/assets/card-art/discover-it-cash-back.hash.webp",
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function render(onError = vi.fn()) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(<CardArtImage art={art} onError={onError} />);
  });
  return onError;
}

beforeEach(() => {
  persistentSourceMocks.fallBackToNetwork.mockReset();
  persistentSourceMocks.fallBackToNetwork.mockReturnValue(false);
  persistentSourceMocks.markLoaded.mockReset();
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

describe("CardArtImage layered fallback", () => {
  it("renders the exact bundled face beneath the authoritative OTA source", () => {
    render();

    expect(container?.querySelector<HTMLImageElement>("[data-card-art-local-fallback='true']")?.getAttribute("src")).toBe(art.fallbackSrc);
    expect(container?.querySelector<HTMLImageElement>("[data-card-art-preferred='true']")?.getAttribute("src")).toBe(art.src);
    expect(container?.querySelector<HTMLImageElement>("[data-card-art-preferred='true']")?.getAttribute("loading")).toBe("lazy");
  });

  it("keeps the bundled face when OTA recovery is exhausted", () => {
    const onError = render();

    act(() => {
      container?.querySelector<HTMLImageElement>("[data-card-art-preferred='true']")?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    expect(container?.querySelector("[data-card-art-image='true']")).toBeTruthy();
    expect(container?.querySelector("[data-card-art-local-fallback='true']")).toBeTruthy();
    expect(container?.querySelector("[data-card-art-preferred='true']")).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports failure only when both the OTA source and bundled face fail", () => {
    const onError = render();

    act(() => {
      container?.querySelector<HTMLImageElement>("[data-card-art-local-fallback='true']")?.dispatchEvent(new Event("error", { bubbles: true }));
      container?.querySelector<HTMLImageElement>("[data-card-art-preferred='true']")?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    expect(container?.querySelector("[data-card-art-image='true']")).toBeNull();
    expect(onError).toHaveBeenCalledOnce();
  });
});
