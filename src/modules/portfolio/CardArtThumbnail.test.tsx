/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../components/CardArtImage.js", () => ({
  default: ({ onError }: { onError?: () => void }) => (
    <button type="button" data-card-art-image-mock="true" onClick={onError}>image</button>
  ),
}));

import CardArtThumbnail from "./CardArtThumbnail";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

const art = {
  path: "/img/card-art/capital-one-savorone.webp",
  src: "https://catalystcash.app/img/card-art/capital-one-savorone.webp",
  srcSet: null,
  aspect: 1.588,
  accent: "#A71930",
  orientation: "landscape" as const,
};

const card = {
  id: "savorone",
  name: "SavorOne",
  issuer: "Capital One",
  institution: "Capital One",
};

function render(nextArt = art) {
  if (!container) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root?.render(<CardArtThumbnail art={nextArt as never} card={card as never} />);
  });
}

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  root = null;
  container?.remove();
  container = null;
});

describe("CardArtThumbnail", () => {
  it("uses a polished landscape issuer card when remote art exhausts recovery", () => {
    render();
    act(() => {
      (container?.querySelector("[data-card-art-image-mock]") as HTMLButtonElement | null)?.click();
    });

    const fallback = container?.querySelector("[data-card-art-fallback='SavorOne']") as HTMLElement | null;
    expect(fallback).toBeTruthy();
    expect(fallback?.style.width).toBe("44px");
    expect(fallback?.style.height).toBe("28px");
    expect(fallback?.style.backgroundImage).toContain("linear-gradient");
    expect(container?.textContent).toContain("CO");
  });

  it("tries the image path again when the resolved card art changes", () => {
    render();
    act(() => {
      (container?.querySelector("[data-card-art-image-mock]") as HTMLButtonElement | null)?.click();
    });
    expect(container?.querySelector("[data-card-art-fallback]")).toBeTruthy();

    render({ ...art, path: "/img/card-art/capital-one-savorone-v2.webp" });
    expect(container?.querySelector("[data-card-art-image-mock]")).toBeTruthy();
    expect(container?.querySelector("[data-card-art-fallback]")).toBeNull();
  });
});
