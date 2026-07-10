/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { refreshMock } = vi.hoisted(() => ({ refreshMock: vi.fn() }));
vi.mock("../subscription/revenueCatCustomerInfo.js", () => ({ refreshRevenueCatCustomerInfo: refreshMock }));

import TrialPlanStatus from "./TrialPlanStatus.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
  refreshMock.mockReset();
});

async function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<TrialPlanStatus />));
  await act(async () => Promise.resolve());
  return root;
}

describe("Settings trial status", () => {
  it("quietly shows days remaining for an active promotional entitlement", async () => {
    refreshMock.mockResolvedValue({ entitlements: {
      active: { "Catalyst Cash Pro": { productIdentifier: "rc_promo_pro_custom", expirationDate: new Date(Date.now() + 2.2 * 86400000).toISOString() } },
      all: {},
    } });
    const root = await render();
    expect(document.body.textContent).toContain("Pro trial · 3 days remaining");
    act(() => root.unmount());
  });

  it("renders no countdown for paid Pro", async () => {
    refreshMock.mockResolvedValue({ entitlements: {
      active: { "Catalyst Cash Pro": { productIdentifier: "com.catalystcash.pro.yearly", expirationDate: "2027-01-01T00:00:00.000Z" } },
      all: {},
    } });
    const root = await render();
    expect(document.querySelector("[aria-label='Pro trial status']")).toBeNull();
    act(() => root.unmount());
  });
});
