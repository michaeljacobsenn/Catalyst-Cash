/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getRewardsCatalogMetadataMock, trackFreshnessBadgeTappedMock } = vi.hoisted(() => ({
  getRewardsCatalogMetadataMock: vi.fn(),
  trackFreshnessBadgeTappedMock: vi.fn(),
}));

vi.mock("../rewardsCatalog.js", () => ({
  getRewardsCatalogMetadata: getRewardsCatalogMetadataMock,
}));

vi.mock("../funnelAnalytics.js", () => ({
  trackFreshnessBadgeTapped: trackFreshnessBadgeTappedMock,
}));

import CatalogFreshnessPill, {
  formatFreshnessDate,
  getCatalogEntryFreshnessLabel,
} from "./CatalogFreshnessPill.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function metadata(overrides: Record<string, unknown>) {
  return {
    builtInVersion: "2026.06.11",
    version: "2026.06.11",
    source: "built-in",
    syncedAt: null,
    reviewedAt: "2026-06-11",
    ageDays: 0,
    status: "fresh",
    isStale: false,
    evidenceAuthoritative: false,
    label: "Fresh catalog",
    rotatingGaps: [],
    currentQuarter: "2026-Q2",
    detail: "Rewards rules are within the current review window.",
    ...overrides,
  };
}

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

beforeEach(() => {
  getRewardsCatalogMetadataMock.mockReset();
  trackFreshnessBadgeTappedMock.mockReset();
});

describe("CatalogFreshnessPill", () => {
  it("renders a healthy verified-rate badge with the catalog review date", async () => {
    getRewardsCatalogMetadataMock.mockReturnValue(metadata({
      status: "fresh",
      reviewedAt: "2026-06-11T12:00:00.000Z",
      evidenceAuthoritative: true,
    }));

    await render(<CatalogFreshnessPill />);

    expect(container?.textContent).toContain("Rates verified 06-11-2026");

    const button = container?.querySelector("button") as HTMLButtonElement | null;
    expect(button?.style.borderRadius).toBe("0px");
    expect(button?.style.background).toBe("transparent");
    expect(button?.style.borderTopStyle).toBe("none");
    await act(async () => {
      button?.click();
    });

    expect(document.body.textContent).toContain("Your rewards data is current");
    expect(document.body.textContent).toContain("Evidence date");
    expect(document.body.textContent).toContain("Q2 2026");
    expect(document.body.textContent).toContain("Automatic use");
    expect(document.body.textContent).toContain("Evidence debt");
    expect(document.body.textContent).toContain("Issuer terms");
    expect(document.body.textContent).not.toContain("Version");
    expect(trackFreshnessBadgeTappedMock).toHaveBeenCalledWith({
      healthy: true,
      status: "fresh",
      surface: "rewards_catalog",
      variant: "default",
    });
  });

  it("does not present transport-fresh metadata as verified evidence", async () => {
    getRewardsCatalogMetadataMock.mockReturnValue(metadata({
      status: "fresh",
      reviewedAt: "2026-06-11T12:00:00.000Z",
      evidenceAuthoritative: false,
    }));

    await render(<CatalogFreshnessPill />);

    expect(container?.textContent).toBe("");
    expect(container?.textContent).not.toContain("Rates verified");
    expect(container?.textContent).not.toContain("current");
  });

  it("does not track freshness sheet opens for demo cards", async () => {
    getRewardsCatalogMetadataMock.mockReturnValue(metadata({
      status: "fresh",
      reviewedAt: "2026-06-11",
      evidenceAuthoritative: true,
    }));

    await render(<CatalogFreshnessPill cards={[{ id: "demo-everyday-card-1" } as never]} />);

    const button = container?.querySelector("button") as HTMLButtonElement | null;
    await act(async () => {
      button?.click();
    });

    expect(document.body.textContent).toContain("Automatic use");
    expect(document.body.textContent).toContain("Evidence debt");
    expect(trackFreshnessBadgeTappedMock).not.toHaveBeenCalled();
  });

  it("keeps warning treatment for stale catalogs", async () => {
    getRewardsCatalogMetadataMock.mockReturnValue(metadata({
      status: "stale",
      isStale: true,
      label: "Catalog stale",
      reviewedAt: "2026-02-01",
      detail: "Refresh rewards rules before relying on a large purchase recommendation.",
    }));

    await render(<CatalogFreshnessPill />);

    expect(container?.textContent).toContain("Catalog stale");
    expect(container?.textContent).not.toContain("Rates verified");
  });

  it("renders nothing when no freshness date exists", async () => {
    getRewardsCatalogMetadataMock.mockReturnValue(metadata({
      status: "unknown",
      isStale: false,
      label: "Built-in catalog",
      reviewedAt: null,
      syncedAt: null,
      detail: "Using bundled rewards rules until the live catalog refreshes.",
    }));

    await render(<CatalogFreshnessPill />);

    expect(container?.textContent).toBe("");
  });

  it("formats ISO date values consistently", () => {
    expect(formatFreshnessDate("2026-06-11T12:33:33.000Z")).toBe("06-11-2026");
    expect(formatFreshnessDate("2026-05-27")).toBe("05-27-2026");
  });

  it("does not fabricate entry-level dates", () => {
    expect(getCatalogEntryFreshnessLabel({ verifiedAt: "not-a-date" }, null)).toBeNull();
    expect(getCatalogEntryFreshnessLabel({}, null)).toBeNull();
    expect(getCatalogEntryFreshnessLabel({}, "2026-06-11")).toBe("Catalog reference 06-11-2026");
    expect(getCatalogEntryFreshnessLabel({ verifiedAt: "2026-06-01" }, null)).toBeNull();
    expect(getCatalogEntryFreshnessLabel({
      evidenceStatus: "VERIFIED",
      recordEvidenceBound: true,
      verifiedAt: "2026-06-01",
    }, "2026-06-11")).toBe("Verified 06-01-2026");
  });
});
