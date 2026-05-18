/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { cleanPaymentMethodLabel, PaymentMethodMeta } from "./PaymentMethodMeta";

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

describe("PaymentMethodMeta", () => {
  it("normalizes leading and bank-account separators in one place", () => {
    expect(cleanPaymentMethodLabel("· 360 Checking")).toBe("360 Checking");
    expect(cleanPaymentMethodLabel("Ally · Savings Account")).toBe("Ally Savings Account");
    expect(cleanPaymentMethodLabel("Cards · Delta SkyMiles Gold Business")).toBe("Delta SkyMiles Gold Business");
  });

  it("renders bank labels without orphan separators", () => {
    render(<PaymentMethodMeta label="· 360 Checking" />);

    expect(container?.textContent).toBe("360 Checking");
    expect(container?.querySelector("[data-payment-kind='bank']")).toBeTruthy();
  });
});
