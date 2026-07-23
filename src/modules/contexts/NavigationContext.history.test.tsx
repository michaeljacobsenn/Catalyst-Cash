/* @vitest-environment jsdom */

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../logger.js", () => ({
  log: { error: vi.fn() },
}));
vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key: string) => key === "onboarding-complete" ? true : []),
    set: vi.fn(async () => true),
    del: vi.fn(async () => true),
  },
}));
vi.mock("./storageHydration.js", () => ({
  hydrateStorageWithRetry: vi.fn(async (hydrate: () => Promise<void>) => hydrate()),
}));

import { NavigationProvider, useNavigation } from "./NavigationContext.js";
import { clearNavigationViewStateMemoryForTesting } from "./navigationHistoryState.js";

let navigation: ReturnType<typeof useNavigation> | null = null;

function Probe() {
  navigation = useNavigation();
  return null;
}

beforeEach(() => {
  clearNavigationViewStateMemoryForTesting();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  navigation = null;
});

afterEach(() => {
  cleanup();
  navigation = null;
});

describe("NavigationProvider history state", () => {
  it("falls back to Dashboard instead of restoring Results without its exact audit record", async () => {
    window.history.replaceState({
      schemaVersion: 1,
      tab: "results",
      viewingTs: "2026-07-01T12:00:00.000Z",
    }, "", "/");

    render(
      <NavigationProvider>
        <Probe />
      </NavigationProvider>
    );

    await waitFor(() => expect(navigation?.tab).toBe("dashboard"));
    expect(window.history.state).toMatchObject({
      schemaVersion: 1,
      tab: "dashboard",
      viewingTs: null,
    });
  });

  it.each(["settings", "history", "guide", "input"] as const)(
    "closes the %s screen instead of restoring it after a document reload",
    async (transientTab) => {
      window.history.replaceState({
        schemaVersion: 1,
        tab: transientTab,
        viewingTs: null,
      }, "", "/");

      render(
        <NavigationProvider>
          <Probe />
        </NavigationProvider>
      );

      await waitFor(() => expect(navigation?.tab).toBe("dashboard"));
      expect(window.history.state).toMatchObject({
        schemaVersion: 1,
        tab: "dashboard",
        viewingTs: null,
      });
    }
  );

  it("restores a primary tab after a document reload", async () => {
    window.history.replaceState({
      schemaVersion: 1,
      tab: "portfolio",
      viewingTs: null,
    }, "", "/");

    render(
      <NavigationProvider>
        <Probe />
      </NavigationProvider>
    );

    await waitFor(() => expect(navigation?.tab).toBe("portfolio"));
    expect(window.history.state).toMatchObject({
      schemaVersion: 1,
      tab: "portfolio",
      viewingTs: null,
    });
  });

  it("restores an opaque opportunity target from bounded runtime memory on browser Back", async () => {
    render(
      <NavigationProvider>
        <Probe />
      </NavigationProvider>
    );
    await waitFor(() => expect(navigation).not.toBeNull());

    const viewState = {
      portfolioView: "ledger",
      ledgerFilter: { type: "reward-misses", merchantKeys: ["merchant-one"] },
    };
    act(() => navigation?.navTo("portfolio", viewState));
    const opportunityHistoryState = window.history.state as Record<string, unknown>;
    expect(opportunityHistoryState.viewStateKey).toMatch(/^[A-Za-z0-9-]{8,80}$/);
    expect(JSON.stringify(opportunityHistoryState)).not.toContain("merchant-one");

    expect(Array.from({ length: window.sessionStorage.length }, (_, index) => window.sessionStorage.key(index))
      .some((key) => key?.startsWith("catalyst-navigation-state-v1:"))).toBe(false);
    act(() => navigation?.navTo("dashboard"));
    expect(navigation?.tab).toBe("dashboard");

    window.history.replaceState(opportunityHistoryState, "", "/");
    act(() => window.dispatchEvent(new PopStateEvent("popstate", { state: opportunityHistoryState })));

    await waitFor(() => expect(navigation?.tab).toBe("portfolio"));
    expect(navigation?.navState).toEqual(viewState);
  });

  it("restores an overlay's original source and base across same-runtime Back chains", async () => {
    render(
      <NavigationProvider>
        <Probe />
      </NavigationProvider>
    );
    await waitFor(() => expect(navigation).not.toBeNull());

    act(() => navigation?.navTo("history"));
    const historyEntry = window.history.state as Record<string, unknown>;
    expect(navigation).toMatchObject({
      tab: "history",
      overlaySourceTab: "dashboard",
      overlayBaseTab: "dashboard",
    });

    act(() => navigation?.navTo("settings"));
    expect(navigation).toMatchObject({
      tab: "settings",
      overlaySourceTab: "history",
      overlayBaseTab: "dashboard",
    });

    window.history.replaceState(historyEntry, "", "/");
    act(() => window.dispatchEvent(new PopStateEvent("popstate", { state: historyEntry })));

    await waitFor(() => expect(navigation).toMatchObject({
      tab: "history",
      overlaySourceTab: "dashboard",
      overlayBaseTab: "dashboard",
    }));
  });

  it("restores the Results back target across same-runtime Back navigation", async () => {
    render(
      <NavigationProvider>
        <Probe />
      </NavigationProvider>
    );
    await waitFor(() => expect(navigation).not.toBeNull());

    act(() => navigation?.setResultsBackTarget("dashboard"));
    await waitFor(() => expect(navigation?.resultsBackTarget).toBe("dashboard"));
    act(() => navigation?.navTo("results"));
    const resultsEntry = window.history.state as Record<string, unknown>;
    expect(resultsEntry.overlaySourceTab).toBe("dashboard");

    act(() => navigation?.navTo("portfolio"));
    window.history.replaceState(resultsEntry, "", "/");
    act(() => window.dispatchEvent(new PopStateEvent("popstate", { state: resultsEntry })));

    await waitFor(() => expect(navigation).toMatchObject({
      tab: "results",
      resultsBackTarget: "dashboard",
      overlaySourceTab: "dashboard",
    }));
  });
});
