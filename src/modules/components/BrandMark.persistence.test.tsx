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

import {
  __resetSessionImageSourcesForTests,
  __setSessionImageBlobDecoderForTests,
} from "../hooks/usePersistentImageSource.js";
import { BrandMark } from "./BrandMark.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let objectUrlSequence = 0;

async function flushImageWork() {
  await act(async () => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
  });
}
function Pair({ primaryIdentifier }: { primaryIdentifier: string }) {
  return (
    <>
      <BrandMark
        identifier={primaryIdentifier}
        kind="institution"
        size="md"
        fallback={primaryIdentifier}
        imageLoading="eager"
      />
      <BrandMark
        identifier="Citi"
        kind="institution"
        size="md"
        fallback="Citi"
        imageLoading="eager"
      />
    </>
  );
}

beforeEach(() => {
  cacheMocks.read.mockReset().mockResolvedValue(null);
  cacheMocks.fetch.mockReset().mockResolvedValue(new Blob(["image"], { type: "image/png" }));
  cacheMocks.store.mockReset().mockResolvedValue(undefined);
  __setSessionImageBlobDecoderForTests(vi.fn(async () => true));
  objectUrlSequence = 0;
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => `blob:brand-${++objectUrlSequence}`),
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

describe("BrandMark persistent transitions", () => {
  it("shows a decoded warm mark that never emitted a DOM load immediately on reuse", async () => {
    act(() => root?.render(<Pair primaryIdentifier="Chase" />));
    await flushImageWork();

    const initialImages = container?.querySelectorAll<HTMLImageElement>("img");
    expect(initialImages?.[0]?.getAttribute("src")).toBe("blob:brand-1");
    expect(initialImages?.[1]?.getAttribute("src")).toBe("blob:brand-2");
    expect(initialImages?.[1]?.style.opacity).toBe("1");

    act(() => root?.render(<Pair primaryIdentifier="Citi" />));

    const switchedImage = container?.querySelector<HTMLImageElement>("img");
    expect(switchedImage?.getAttribute("src")).toBe("blob:brand-2");
    expect(switchedImage?.style.opacity).toBe("1");
    expect(cacheMocks.fetch).toHaveBeenCalledTimes(2);
  });
});
