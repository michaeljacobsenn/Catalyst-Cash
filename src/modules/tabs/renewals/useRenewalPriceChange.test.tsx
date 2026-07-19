/* @vitest-environment jsdom */

import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useRenewalPriceChange } from "./useRenewalPriceChange.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("useRenewalPriceChange", () => {
  const containers: HTMLDivElement[] = [];
  const roots: ReturnType<typeof createRoot>[] = [];

  afterEach(() => {
    while (roots.length) act(() => roots.pop()?.unmount());
    while (containers.length) containers.pop()?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses the caller's styled confirmation without opening a native confirm", async () => {
    const nativeConfirm = vi.fn(() => true);
    vi.stubGlobal("confirm", nativeConfirm);
    const persistRenewals = vi.fn(async () => undefined);
    let updatePrice: ((renewalId: string, amount: number, effectiveAt: string) => Promise<void>) | null = null;
    function Probe() {
      updatePrice = useRenewalPriceChange(
        [{ id: "renewal-price", name: "Stream Co", amount: 19.99, interval: 1, intervalUnit: "months", startedAt: "2026-01-15" }],
        persistRenewals
      );
      return null;
    }
    const container = document.createElement("div");
    containers.push(container);
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    act(() => root.render(<Probe />));

    await act(async () => updatePrice?.("renewal-price", 22.99, "2026-07-15"));

    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(persistRenewals).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "renewal-price",
        amount: 22.99,
        priceHistory: expect.arrayContaining([
          expect.objectContaining({ amount: 22.99, effectiveAt: "2026-07-15", source: "detected" }),
        ]),
      }),
    ]);
  });
});
