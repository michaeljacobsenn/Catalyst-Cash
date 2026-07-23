/* @vitest-environment jsdom */

import React from "react";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrustCenterSection } from "./TrustCenterSection";

const telemetryMock = vi.hoisted(() => ({
  getTelemetryAnalyticsConsentState: vi.fn(),
  retryTelemetryAnalyticsCleanup: vi.fn(),
  setTelemetryAnalyticsEnabled: vi.fn<(enabled: boolean) => Promise<boolean>>(),
}));

const remindersMock = vi.hoisted(() => ({
  getWinbackRemindersEnabled: vi.fn(async () => true),
  setWinbackRemindersEnabled: vi.fn(async (enabled: boolean) => enabled),
}));

type ConsentState = {
  enabled: boolean;
  readable: boolean;
  cleanupComplete: boolean;
  sessionBlocked: boolean;
  persistedEnabled: boolean | null;
};

vi.mock("../funnelAnalytics.js", () => telemetryMock);
vi.mock("../winbackNotifications.js", () => remindersMock);

function renderTrustCenter() {
  return render(
    <TrustCenterSection
      activeMenu="trust"
      secretStorageStatus={null}
      appleLinkedId={null}
      householdId={null}
      recoveryVaultId={null}
      linkedRecoveryVaultId={null}
      continuityRecoveryVaultId={null}
      recoveryVaultContinuityEnabled={false}
      recoveryVaultContinuityHasStoredPassphrase={false}
      trustedContinuityRecoveryVaultId={null}
      recoveryVaultTrustedContinuityEnabled={false}
      recoveryVaultLastSyncTs={null}
      lastPortableBackupTS={null}
      lastPortableBackupKind={null}
    />
  );
}

describe("TrustCenterSection analytics consent", () => {
  beforeEach(() => {
    telemetryMock.getTelemetryAnalyticsConsentState.mockReset();
    telemetryMock.retryTelemetryAnalyticsCleanup.mockReset().mockResolvedValue(true);
    telemetryMock.setTelemetryAnalyticsEnabled.mockReset();
    remindersMock.getWinbackRemindersEnabled.mockClear();
    remindersMock.setWinbackRemindersEnabled.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders sharing off and disabled until a confirmed preference read completes", async () => {
    let resolvePreference: ((state: ConsentState) => void) | undefined;
    telemetryMock.getTelemetryAnalyticsConsentState.mockReturnValue(new Promise((resolve) => {
      resolvePreference = resolve;
    }));
    renderTrustCenter();

    const analyticsSwitch = screen.getByRole("switch", { name: "Share pseudonymous usage analytics" });
    expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
    expect(analyticsSwitch).toBeDisabled();

    await act(async () => {
      resolvePreference?.({
        enabled: true,
        readable: true,
        cleanupComplete: true,
        sessionBlocked: false,
        persistedEnabled: true,
      });
    });

    await waitFor(() => {
      expect(analyticsSwitch).toHaveAttribute("aria-checked", "true");
      expect(analyticsSwitch).toBeEnabled();
    });
  });

  it("keeps sharing off and explains the safe state when the preference read fails", async () => {
    telemetryMock.getTelemetryAnalyticsConsentState.mockRejectedValue(new Error("storage unavailable"));
    renderTrustCenter();

    const analyticsSwitch = screen.getByRole("switch", { name: "Share pseudonymous usage analytics" });
    await waitFor(() => expect(analyticsSwitch).toBeEnabled());
    expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("alert")).toHaveTextContent("Sharing remains off");
  });

  it("keeps a failed opt-out closed and provides an explicit retry-disable path", async () => {
    telemetryMock.getTelemetryAnalyticsConsentState
      .mockResolvedValueOnce({
        enabled: true,
        readable: true,
        cleanupComplete: true,
        sessionBlocked: false,
        persistedEnabled: true,
      })
      .mockResolvedValueOnce({
        enabled: false,
        readable: true,
        cleanupComplete: true,
        sessionBlocked: true,
        persistedEnabled: false,
      });
    telemetryMock.setTelemetryAnalyticsEnabled
      .mockRejectedValueOnce(new Error("write failed"))
      .mockResolvedValueOnce(false);
    renderTrustCenter();

    const analyticsSwitch = screen.getByRole("switch", { name: "Share pseudonymous usage analytics" });
    await waitFor(() => expect(analyticsSwitch).toBeEnabled());
    fireEvent.click(analyticsSwitch);

    await waitFor(() => {
      expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
      expect(analyticsSwitch).toBeDisabled();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("saved preference is still on");

    fireEvent.click(screen.getByRole("button", { name: "Retry Turning Off" }));
    await waitFor(() => expect(telemetryMock.setTelemetryAnalyticsEnabled).toHaveBeenCalledTimes(2));
    expect(telemetryMock.setTelemetryAnalyticsEnabled.mock.calls).toEqual([[false], [false]]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry Turning Off" })).toBeNull());
    expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
    expect(analyticsSwitch).toBeEnabled();
  });

  it("recovers a durable-on, session-blocked state without treating the off switch as an opt-in", async () => {
    telemetryMock.getTelemetryAnalyticsConsentState
      .mockResolvedValueOnce({
        enabled: false,
        readable: true,
        cleanupComplete: true,
        sessionBlocked: true,
        persistedEnabled: true,
      })
      .mockResolvedValueOnce({
        enabled: false,
        readable: true,
        cleanupComplete: true,
        sessionBlocked: true,
        persistedEnabled: false,
      });
    telemetryMock.setTelemetryAnalyticsEnabled.mockResolvedValue(false);
    renderTrustCenter();

    const analyticsSwitch = screen.getByRole("switch", { name: "Share pseudonymous usage analytics" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry Turning Off" })).toBeEnabled());
    expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
    expect(analyticsSwitch).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Retry Turning Off" }));
    await waitFor(() => expect(telemetryMock.setTelemetryAnalyticsEnabled).toHaveBeenCalledWith(false));
    expect(telemetryMock.setTelemetryAnalyticsEnabled).not.toHaveBeenCalledWith(true);
  });

  it("shows the persisted value after a successful preference change", async () => {
    telemetryMock.getTelemetryAnalyticsConsentState
      .mockResolvedValueOnce({
        enabled: true,
        readable: true,
        cleanupComplete: true,
        sessionBlocked: false,
        persistedEnabled: true,
      })
      .mockResolvedValueOnce({
        enabled: false,
        readable: true,
        cleanupComplete: true,
        sessionBlocked: true,
        persistedEnabled: false,
      });
    telemetryMock.setTelemetryAnalyticsEnabled.mockResolvedValue(false);
    renderTrustCenter();

    const analyticsSwitch = screen.getByRole("switch", { name: "Share pseudonymous usage analytics" });
    await waitFor(() => expect(analyticsSwitch).toBeEnabled());
    fireEvent.click(analyticsSwitch);

    await waitFor(() => {
      expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
      expect(analyticsSwitch).toBeEnabled();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("surfaces incomplete local cleanup and retries it without enabling sharing", async () => {
    telemetryMock.getTelemetryAnalyticsConsentState.mockResolvedValue({
      enabled: false,
      readable: true,
      cleanupComplete: false,
      sessionBlocked: false,
      persistedEnabled: false,
    });
    renderTrustCenter();

    const analyticsSwitch = screen.getByRole("switch", { name: "Share pseudonymous usage analytics" });
    await waitFor(() => expect(analyticsSwitch).toBeEnabled());
    expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByRole("button", { name: "Retry Cleanup" }));

    await waitFor(() => expect(telemetryMock.retryTelemetryAnalyticsCleanup).toHaveBeenCalledTimes(1));
    expect(analyticsSwitch).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("button", { name: "Retry Cleanup" })).toBeNull();
    expect(analyticsSwitch).toHaveStyle({ minHeight: "44px" });
  });
});
