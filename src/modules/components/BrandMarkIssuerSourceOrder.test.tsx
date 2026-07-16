/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrandAssetKind } from "../brandAssets/index.js";

vi.mock("../hooks/usePersistentImageSource.js", () => ({
  usePersistentImageSource: (source: string | null) => ({ src: source, isObjectUrl: false, fallBackToNetwork: () => false, markLoaded: () => {} }),
}));

vi.mock("../brandAssets/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../brandAssets/index.js")>();
  return {
    ...actual,
    getBundledBrandAsset: (identifier: string | null | undefined, kind: BrandAssetKind = "merchant") => {
      const key = actual.normalizeBrandIdentifier(identifier, kind);
      if (kind === "issuer" && key === "chase") return "/mock-chase-issuer.svg";
      return actual.getBundledBrandAsset(identifier, kind);
    },
  };
});

import { BrandMark } from "./BrandMark";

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

describe("BrandMark issuer source order", () => {
  it("prefers backend issuer assets when both backend and bundled sources are available", () => {
    render(<BrandMark identifier="Chase" kind="issuer" size="md" fallback="Chase" />);

    const image = container?.querySelector("img");
    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(image?.getAttribute("src")).toContain("/api/brand-assets/issuer/chase");
    expect(image?.getAttribute("src")).toContain("domain=chase.com");
    expect(image?.getAttribute("src")).not.toContain("mock-chase-issuer.svg");
  });

  it("falls back to bundled issuer assets when the backend image fails", () => {
    render(<BrandMark identifier="Chase" kind="issuer" size="md" fallback="Chase" />);

    const backendImage = container?.querySelector("img");
    act(() => {
      backendImage?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    const bundledImage = container?.querySelector("img");
    expect(container?.querySelector("[data-brand-source='bundled']")).toBeTruthy();
    expect(bundledImage?.getAttribute("src")).toBe("/mock-chase-issuer.svg");
  });
});
