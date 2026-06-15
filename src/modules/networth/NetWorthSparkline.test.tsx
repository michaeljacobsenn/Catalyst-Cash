// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import NetWorthSparkline from "./NetWorthSparkline.js";
import type { NetWorthSnapshot } from "./networthSnapshots.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;

afterEach(() => {
  if (container) {
    container.remove();
    container = null;
  }
});

function renderSparkline(props: { snapshots?: NetWorthSnapshot[]; privacyMode?: boolean } = {}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<NetWorthSparkline snapshots={props.snapshots || []} privacyMode={Boolean(props.privacyMode)} />);
  });
  return container;
}

describe("NetWorthSparkline", () => {
  it("shows an empty state until at least two snapshots exist", () => {
    const node = renderSparkline({
      snapshots: [
        {
          ts: "2026-06-15T10:00:00.000Z",
          date: "2026-06-15",
          netWorth: 10000,
          assets: 12000,
          debts: 2000,
          cash: 2000,
          investments: 10000,
          source: "audit",
        },
      ],
    });

    expect(node.textContent).toContain("Run more audits to see your trend");
    expect(node.querySelector("svg")).toBeNull();
  });

  it("masks numeric labels in privacy mode", () => {
    const snapshots: NetWorthSnapshot[] = [
      {
        ts: "2026-06-14T10:00:00.000Z",
        date: "2026-06-14",
        netWorth: 10000,
        assets: 12000,
        debts: 2000,
        cash: 2000,
        investments: 10000,
        source: "audit",
      },
      {
        ts: "2026-06-15T10:00:00.000Z",
        date: "2026-06-15",
        netWorth: 12500,
        assets: 14500,
        debts: 2000,
        cash: 2500,
        investments: 12000,
        source: "audit",
      },
    ];

    const node = renderSparkline({ snapshots, privacyMode: true });

    expect(node.textContent).toContain("$••••••");
    expect(node.textContent).not.toContain("$12,500.00");
    expect(node.textContent).not.toContain("$2,500.00");
  });
});
