// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { showAchievementCelebration } from "../achievementCelebration.js";
import AchievementUnlockedPopup from "./AchievementUnlockedPopup.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../haptics.js", () => ({ haptic: { success: vi.fn(async () => undefined) } }));

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.useFakeTimers();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<AchievementUnlockedPopup />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("AchievementUnlockedPopup", () => {
  it("shows the unlocked badge and groups simultaneous achievements", async () => {
    await act(async () => showAchievementCelebration(["first_audit", "profile_complete"]));

    expect(document.body.textContent).toContain("Achievement Unlocked");
    expect(document.body.textContent).toContain("First Audit");
    expect(document.body.textContent).toContain("Completed your first financial audit");
    expect(document.body.textContent).toContain("+1 more achievement unlocked");
    expect(document.querySelector('[data-achievement-unlocked="true"]')).not.toBeNull();
  });

  it("dismisses on tap", async () => {
    await act(async () => showAchievementCelebration(["streak_4"]));
    const popup = document.querySelector('[data-achievement-unlocked="true"]') as HTMLElement;
    await act(async () => popup.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => vi.advanceTimersByTime(220));
    expect(document.querySelector('[data-achievement-unlocked="true"]')).toBeNull();
  });
});
