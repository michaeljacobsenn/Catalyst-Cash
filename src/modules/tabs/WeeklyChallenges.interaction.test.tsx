/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import WeeklyChallenges, { type WeeklyChallengesProps } from "./WeeklyChallenges.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function renderWeeklyFocus(demoState: NonNullable<WeeklyChallengesProps["demoState"]>) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<WeeklyChallenges demoState={demoState} />);
    await Promise.resolve();
  });
}

function buttonNamed(label: string) {
  return Array.from(container?.querySelectorAll("button") || [])
    .find((button) => button.getAttribute("aria-label") === label) as HTMLButtonElement | undefined;
}

async function click(button: HTMLButtonElement | undefined) {
  expect(button).toBeTruthy();
  await act(async () => {
    button?.click();
    await Promise.resolve();
  });
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe("WeeklyChallenges interactions", () => {
  it("lets a user undo a completion without inflating stats or streaks", async () => {
    await renderWeeklyFocus({
      challenge: {
        id: "no_sub",
        emoji: "📵",
        title: "Review one subscription",
        desc: "Cancel or pause a subscription you have not used in 30 days.",
        difficulty: "easy",
        points: 30,
        week: "2026-W29",
        completed: false,
      },
      stats: {
        totalCompleted: 4,
        streak: 4,
        totalPoints: 120,
        lastWeek: "2026-W28",
      },
    });

    expect(container?.textContent).toContain("4 completed · 4-week streak");
    await click(buttonNamed("Mark Weekly Focus Complete"));
    expect(container?.textContent).toContain("5 completed · 5-week streak");

    await click(buttonNamed("Mark Weekly Focus Incomplete"));
    expect(container?.textContent).toContain("4 completed · 4-week streak");
    expect(buttonNamed("Mark Weekly Focus Complete")).toBeTruthy();
  });
});
