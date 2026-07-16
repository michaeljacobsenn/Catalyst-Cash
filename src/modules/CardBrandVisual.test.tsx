/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card } from "../types/index.js";

const imageCacheMocks = vi.hoisted(() => ({
  load: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("./imageBlobCache.js", () => ({
  imageBlobCache: imageCacheMocks,
  isRemoteImageUrl: (url: string | null | undefined) => /^https?:\/\//i.test(String(url || "")),
}));

import CardBrandVisual from "./CardBrandVisual.js";
import { IMAGE_RETRY_DELAYS_MS } from "./hooks/usePersistentImageSource.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  imageCacheMocks.load.mockReset();
  imageCacheMocks.refresh.mockReset();
  imageCacheMocks.load.mockReturnValue(new Promise(() => {}));
  imageCacheMocks.refresh.mockRejectedValue(new Error("unavailable"));
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:issuer") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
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

const savorOneCard: Pick<Card, "institution" | "issuer" | "last4" | "mask" | "name"> = {
  institution: "Capital One",
  issuer: "Capital One",
  name: "SavorOne",
  last4: "1184",
  mask: "•••• 1184",
};

const syntheticFallbackCard: Pick<Card, "institution" | "issuer" | "last4" | "mask" | "name"> = {
  institution: "Capital One",
  issuer: "Capital One",
  name: "Internal Test Card",
  last4: "1184",
  mask: "•••• 1184",
};

describe("CardBrandVisual", () => {
  it("renders at the 40x40 Vault tile size", () => {
    render(<CardBrandVisual card={savorOneCard} />);

    const visual = container?.querySelector("[data-card-brand-visual='true']") as HTMLElement | null;
    expect(visual?.style.width).toBe("40px");
    expect(visual?.style.height).toBe("40px");
    expect(visual?.style.minWidth).toBe("40px");
    expect(visual?.style.minHeight).toBe("40px");
  });

  it("uses a RewardCardVisual gradient while the issuer logo is pending", () => {
    render(<CardBrandVisual card={syntheticFallbackCard} />);

    expect(container?.querySelector("[data-brand-source='backend-brand-asset']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-pending-fallback='custom']")).toBeTruthy();
    expect(container?.querySelector("[data-card-brand-fallback='reward-card']")).toBeTruthy();
    expect(container?.textContent).toContain("1184");
  });

  it("uses a RewardCardVisual gradient after all issuer logo sources fail", async () => {
    vi.useFakeTimers();
    render(<CardBrandVisual card={syntheticFallbackCard} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      container?.querySelector("img")?.dispatchEvent(new Event("error", { bubbles: true }));
    });
    for (const delayMs of IMAGE_RETRY_DELAYS_MS) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(delayMs);
        await Promise.resolve();
      });
    }
    act(() => {
      container?.querySelector("img")?.dispatchEvent(new Event("error", { bubbles: true }));
    });

    expect(container?.querySelector("[data-brand-source='terminal-fallback']")).toBeTruthy();
    expect(container?.querySelector("[data-brand-terminal-fallback='custom']")).toBeTruthy();
    expect(container?.querySelector("[data-card-brand-fallback='reward-card']")).toBeTruthy();
  });

  it("passes contain fit, eager loading, and zero extra padding to BrandMark", () => {
    render(<CardBrandVisual card={syntheticFallbackCard} />);

    const image = container?.querySelector("img") as HTMLImageElement | null;
    expect(image?.style.objectFit).toBe("contain");
    expect(image?.style.padding).toBe("0px");
    expect(image?.getAttribute("loading")).toBe("eager");
  });

  it("keeps last-four context in the accessible label without drawing over the logo", () => {
    render(<CardBrandVisual card={savorOneCard} />);

    const visual = container?.querySelector("[data-card-brand-visual='true']");
    expect(visual?.getAttribute("aria-label")).toContain("ending in 1184");
    expect(container?.querySelector("[data-card-last4='true']")).toBeNull();
  });

  it("does not include last-four context when a card has no last-four data", () => {
    render(<CardBrandVisual card={{ institution: "Chase", issuer: "Chase", name: "Freedom" }} />);

    const visual = container?.querySelector("[data-card-brand-visual='true']");
    expect(visual?.getAttribute("aria-label")).toBe("Chase card");
    expect(container?.querySelector("[data-card-last4='true']")).toBeNull();
  });
});
