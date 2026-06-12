/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import TrustSummarySheet, { TRUST_SUMMARY_CLAIMS } from "./TrustSummarySheet.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(element);
  });
}

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.querySelectorAll("[role='dialog']").forEach((node) => node.remove());
});

describe("TrustSummarySheet", () => {
  it("opens the reusable trust summary from the paywall row", async () => {
    await render(<TrustSummarySheet surface="paywall" />);

    expect(container?.textContent).toContain("Why trust Catalyst?");
    const button = container?.querySelector("[data-trust-summary-entry='paywall']") as HTMLButtonElement | null;
    expect(button).toBeTruthy();

    await act(async () => {
      button?.click();
    });

    expect(document.body.textContent).toContain("How Catalyst handles trust");
    for (const claim of TRUST_SUMMARY_CLAIMS) {
      expect(document.body.textContent).toContain(claim.title);
    }
  });

  it("keeps every trust claim mapped to implementation files", () => {
    for (const claim of TRUST_SUMMARY_CLAIMS) {
      expect(claim.implementation).toMatch(/src\/|worker\/|shared\//);
    }
  });
});
