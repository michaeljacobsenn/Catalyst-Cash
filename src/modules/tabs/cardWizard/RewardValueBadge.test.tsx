/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { RewardValueBadge } from "./RewardValueBadge.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function renderBadge(currency: string, cpp: number) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<RewardValueBadge currency={currency} cpp={cpp} />));
  return container.textContent;
}

describe("RewardValueBadge", () => {
  it("names the merchant and no cash value for a restricted reward the person has not valued", () => {
    expect(renderBadge("LLBEAN_BEAN_BUCKS", 0)).toBe("L.L.Bean only · no cash value");
  });

  it("drops the no-cash-value note once the person values the restricted reward, and never shows a cpp badge", () => {
    expect(renderBadge("TMOBILE_REWARDS", 0.5)).toBe("T-Mobile only");
  });

  it("shows a points valuation other than 1¢, and nothing for cash or a 1¢ point", () => {
    expect(renderBadge("CHASE_UR", 1.5)).toBe("1.5¢ / pt");
    act(() => root?.unmount()); root = null; container?.remove();
    expect(renderBadge("CASH", 1.5)).toBe("");
    act(() => root?.unmount()); root = null; container?.remove();
    expect(renderBadge("CHASE_UR", 1)).toBe("");
  });
});
