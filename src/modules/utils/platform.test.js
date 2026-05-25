import { beforeEach, describe, expect, it, vi } from "vitest";
import { Preferences } from "@capacitor/preferences";

import { setDemoPersistenceGuardActive } from "../demoReset.js";
import { db } from "./platform.js";

const preferencesMock = vi.hoisted(() => ({
  get: vi.fn(async () => ({ value: null })),
  set: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
  keys: vi.fn(async () => ({ keys: [] })),
  clear: vi.fn(async () => undefined),
}));

vi.mock("@capacitor/preferences", () => ({
  Preferences: preferencesMock,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock("../logger.js", () => ({
  log: { warn: vi.fn() },
}));

describe("platform db demo persistence guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setDemoPersistenceGuardActive(false);
  });

  it("refuses demo-shaped source-of-truth writes before they reach Preferences", async () => {
    await expect(db.set("financial-config", { isDemoConfig: true, paycheckStandard: 9000 })).resolves.toBe(false);
    await expect(db.set("card-portfolio", [{ id: "demo-card-1", name: "Demo Card" }])).resolves.toBe(false);

    expect(Preferences.set).not.toHaveBeenCalled();
  });

  it("refuses protected writes while the demo session lock is active", async () => {
    setDemoPersistenceGuardActive(true);

    await expect(db.set("unlocked-badges", { score_80: Date.now() })).resolves.toBe(false);
    await expect(db.set("financial-config", { preferredName: "Maya" })).resolves.toBe(false);
    await expect(db.set("ai-consent-accepted", true)).resolves.toBe(true);

    expect(Preferences.set).toHaveBeenCalledTimes(1);
    expect(Preferences.set).toHaveBeenCalledWith({ key: "ai-consent-accepted", value: "true" });
  });
});
