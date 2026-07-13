/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import GoalSnapshotStripContent from "./GoalSnapshotStripContent.js";
import { buildGoalSnapshot } from "./goalSnapshotModel.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

describe("GoalSnapshotStrip", () => {
  it("summarizes manual and linked goal progress", () => {
    const summary = buildGoalSnapshot(
      [
        { name: "Emergency", targetAmount: 5000, currentAmount: 1500 },
        { name: "Travel", mode: "linked", targetAmount: 3000, linkedAccountId: "savings" },
        { name: "Untargeted", currentAmount: 20 },
      ],
      [{ id: "savings", name: "Savings", accountType: "savings", balance: 900 }] as never[]
    );

    expect(summary).toEqual({
      goalCount: 2,
      currentAmount: 2400,
      targetAmount: 8000,
      progressPct: 30,
    });
  });

  it("renders one compact current-target strip and hides when no targets exist", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <GoalSnapshotStripContent
          goals={[{ name: "Emergency", targetAmount: 5000, currentAmount: 1250 }]}
          bankAccounts={[]}
        />
      );
    });

    expect(container.querySelector("[data-portfolio-goal-snapshot='true']")).toBeTruthy();
    expect(container.textContent).toContain("Goals (1)");
    expect(container.textContent).toContain("$1.3k / $5.0k");
    expect(container.querySelector("[aria-label='Savings goals $1.3k of $5.0k']")).toBeTruthy();

    act(() => {
      root?.render(
        <GoalSnapshotStripContent
          goals={[{ name: "Long range", targetAmount: 25_000_000, currentAmount: 1_250_000 }]}
          bankAccounts={[]}
        />
      );
    });
    expect(container.textContent).toContain("Goals (1)");
    expect(container.textContent).toContain("$1.3m / $25m");
    expect(container.querySelector("[data-fit-text='portfolio-goal-value']")).toBeTruthy();

    act(() => {
      root?.render(<GoalSnapshotStripContent goals={[{ name: "Someday" }]} bankAccounts={[]} />);
    });
    expect(container.textContent).toBe("");
  });
});
