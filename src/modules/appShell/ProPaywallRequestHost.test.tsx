/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const paywallMock = vi.hoisted(() => ({
  closeHandlers: [] as Array<() => void>,
}));

vi.mock("../dashboard/DashboardProPaywall.js", () => ({
  default: ({ onClose, source }: { onClose: () => void; source?: string }) => {
    paywallMock.closeHandlers.push(onClose);
    return <div role="dialog">Paywall {source}</div>;
  },
}));

import { requestProPaywall } from "../paywallRequest.js";
import ProPaywallRequestHost from "./ProPaywallRequestHost.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(async () => {
  paywallMock.closeHandlers = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<ProPaywallRequestHost />);
    await Promise.resolve();
  });
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

describe("ProPaywallRequestHost", () => {
  it("keeps a newer cross-page launch open when an older close callback arrives late", () => {
    act(() => expect(requestProPaywall("audit")).toBe(true));
    expect(container?.textContent).toContain("Paywall audit");
    const staleClose = paywallMock.closeHandlers.at(-1);

    act(() => expect(requestProPaywall("budget")).toBe(true));
    expect(container?.textContent).toContain("Paywall budget");

    act(() => staleClose?.());
    expect(container?.textContent).toContain("Paywall budget");
  });

  it("accepts repeated launches across mounted tab sources without getting stuck", () => {
    const sources = ["audit", "budget", "dashboard", "portfolio", "renewals"] as const;
    for (let index = 0; index < 25; index += 1) {
      const source = sources[index % sources.length];
      act(() => expect(requestProPaywall(source)).toBe(true));
      expect(container?.textContent).toContain(`Paywall ${source}`);
    }
  });
});
