import { afterEach, describe, expect, it, vi } from "vitest";

async function loadHapticsModule({ native, pluginAvailable = false }) {
  vi.resetModules();
  const Haptics = {
    impact: vi.fn(async () => undefined),
    notification: vi.fn(async () => undefined),
    selectionChanged: vi.fn(async () => undefined),
    selectionStart: vi.fn(async () => undefined),
    selectionEnd: vi.fn(async () => undefined),
  };

  vi.doMock("@capacitor/core", () => ({
    Capacitor: {
      isNativePlatform: () => native,
      isPluginAvailable: () => pluginAvailable,
    },
  }));
  vi.doMock("@capacitor/haptics", () => ({
    Haptics,
    ImpactStyle: {
      Light: "LIGHT",
      Medium: "MEDIUM",
      Heavy: "HEAVY",
    },
    NotificationType: {
      Success: "SUCCESS",
      Warning: "WARNING",
      Error: "ERROR",
    },
  }));

  const mod = await import("./haptics.js");
  return { mod, Haptics };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("haptics platform gating", () => {
  it("becomes a no-op on web without touching the native haptics plugin", async () => {
    const { mod, Haptics } = await loadHapticsModule({ native: false, pluginAvailable: false });

    await mod.haptic.light();
    await mod.haptic.success();

    expect(Haptics.impact).not.toHaveBeenCalled();
    expect(Haptics.notification).not.toHaveBeenCalled();
  });

  it("keeps legacy lightweight UI haptics quiet", async () => {
    const { mod, Haptics } = await loadHapticsModule({ native: true, pluginAvailable: true });

    await mod.haptic.light();
    await mod.haptic.medium();
    await mod.haptic.selection();

    expect(Haptics.impact).not.toHaveBeenCalled();
    expect(Haptics.selectionChanged).not.toHaveBeenCalled();
    expect(Haptics.selectionStart).not.toHaveBeenCalled();
  });

  it("allows explicit tab primary haptics", async () => {
    const { mod, Haptics } = await loadHapticsModule({ native: true, pluginAvailable: true });

    await mod.haptic.tabPrimaryAction();

    expect(Haptics.impact).toHaveBeenCalledTimes(1);
    expect(Haptics.impact).toHaveBeenCalledWith({ style: "LIGHT" });
  });

  it("throttles duplicate semantic native impacts so gestures cannot stack haptic calls", async () => {
    const { mod, Haptics } = await loadHapticsModule({ native: true, pluginAvailable: true });

    await mod.haptic.tabPrimaryAction();
    await mod.haptic.tabPrimaryAction();

    expect(Haptics.impact).toHaveBeenCalledTimes(1);
  });
});
