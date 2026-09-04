/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cacheMocks = vi.hoisted(() => ({
  read: vi.fn(),
  fetch: vi.fn(),
  store: vi.fn(),
}));

vi.mock("../imageBlobCache.js", () => ({
  imageBlobCache: cacheMocks,
  isRemoteImageUrl: (url: string | null | undefined) => /^https?:\/\//i.test(String(url || "")),
}));

import type { ResolvedCardArt } from "../cardArt/index.js";
import {
  __resetSessionImageSourcesForTests,
  __setSessionImageBlobDecoderForTests,
} from "../hooks/usePersistentImageSource.js";
import CardArtImage from "./CardArtImage.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const artA: ResolvedCardArt = {
  cardKey: "Warm A",
  slug: "warm-a",
  path: "/img/card-art/warm-a.webp",
  bundled: false,
  aspect: 1.587,
  orientation: "landscape",
  accent: "#1769AA",
  source: "https://example.test/a",
  sourcedAt: "2026-08-19",
  src: "https://images.example.com/warm-a.webp",
  fallbackSrc: "/assets/card-art/warm-a.webp",
};

const artB: ResolvedCardArt = {
  ...artA,
  cardKey: "Warm B",
  slug: "warm-b",
  path: "/img/card-art/warm-b.webp",
  src: "https://images.example.com/warm-b.webp",
  fallbackSrc: "/assets/card-art/warm-b.webp",
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let objectUrlSequence = 0;

async function flushImageWork() {
  await act(async () => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  });
}

function Pair({ primaryArt }: { primaryArt: ResolvedCardArt }) {
  return (
    <>
      <CardArtImage art={primaryArt} />
      <CardArtImage art={artB} />
    </>
  );
}

beforeEach(() => {
  cacheMocks.read.mockReset().mockResolvedValue(null);
  cacheMocks.fetch.mockReset().mockImplementation(async () => (
    new Blob(["image"], { type: "image/webp" })
  ));
  cacheMocks.store.mockReset().mockResolvedValue(undefined);
  __setSessionImageBlobDecoderForTests(vi.fn(async () => true));
  objectUrlSequence = 0;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `blob:card-art-${++objectUrlSequence}`),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  __resetSessionImageSourcesForTests();
  container?.remove();
  container = null;
});

describe("CardArtImage persistent transitions", () => {
  it("switches to a decoded warm card face that never emitted a DOM load without a hidden frame", async () => {
    act(() => root?.render(<Pair primaryArt={artA} />));
    await flushImageWork();

    const initialImages = container?.querySelectorAll<HTMLImageElement>("[data-card-art-preferred='true']");
    expect(initialImages?.[0]?.getAttribute("src")).toBe("blob:card-art-1");
    expect(initialImages?.[1]?.getAttribute("src")).toBe("blob:card-art-2");
    expect(initialImages?.[1]?.style.opacity).toBe("1");
    act(() => {
      initialImages?.[0]?.dispatchEvent(new Event("load", { bubbles: true }));
    });

    act(() => root?.render(<Pair primaryArt={artB} />));

    const switchedImage = container?.querySelector<HTMLImageElement>("[data-card-art-preferred='true']");
    expect(switchedImage?.getAttribute("src")).toBe("blob:card-art-2");
    expect(switchedImage?.style.opacity).toBe("1");
    expect(container?.querySelector("[data-card-art-image='true']")).toBeTruthy();
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(2);
  });
});
