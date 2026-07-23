import { useCallback, useEffect, useState } from "react";

import { T } from "../constants.js";
import {
  getTelemetryAnalyticsConsentState,
  retryTelemetryAnalyticsCleanup,
  setTelemetryAnalyticsEnabled,
} from "../funnelAnalytics.js";

export default function AnalyticsSharingControl() {
  const [shareUsageAnalytics, setShareUsageAnalytics] = useState(false);
  const [analyticsToggleReady, setAnalyticsToggleReady] = useState(false);
  const [analyticsPreferenceError, setAnalyticsPreferenceError] = useState<string | null>(null);
  const [analyticsCleanupIncomplete, setAnalyticsCleanupIncomplete] = useState(false);
  const [analyticsDisableRetryRequired, setAnalyticsDisableRetryRequired] = useState(false);

  const applyAnalyticsConsentState = useCallback((
    consentState: Awaited<ReturnType<typeof getTelemetryAnalyticsConsentState>>
  ) => {
    const disableRetryRequired =
      consentState.readable &&
      consentState.sessionBlocked &&
      consentState.persistedEnabled === true &&
      !consentState.enabled;
    setShareUsageAnalytics(consentState.enabled);
    setAnalyticsCleanupIncomplete(consentState.readable && !consentState.cleanupComplete);
    setAnalyticsDisableRetryRequired(disableRetryRequired);
    setAnalyticsPreferenceError(!consentState.readable
      ? "Analytics preference could not be read. Sharing remains off for this session."
      : disableRetryRequired
        ? "Sharing is off for this session, but the saved preference is still on. Retry turning it off before restarting the app."
        : !consentState.cleanupComplete
          ? "Sharing is off, but local analytics cleanup is incomplete. Retry cleanup before enabling it again."
          : null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getTelemetryAnalyticsConsentState()
      .then((consentState) => {
        if (cancelled) return;
        applyAnalyticsConsentState(consentState);
        setAnalyticsToggleReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setShareUsageAnalytics(false);
        setAnalyticsCleanupIncomplete(false);
        setAnalyticsDisableRetryRequired(false);
        setAnalyticsPreferenceError("Analytics preference could not be read. Sharing remains off for this session.");
        setAnalyticsToggleReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [applyAnalyticsConsentState]);

  const handleAnalyticsToggle = async () => {
    if (!analyticsToggleReady || analyticsDisableRetryRequired) return;
    const previousEnabled = shareUsageAnalytics;
    const nextEnabled = !shareUsageAnalytics;
    setAnalyticsToggleReady(false);
    setAnalyticsPreferenceError(null);
    setShareUsageAnalytics(nextEnabled);
    try {
      const persistedEnabled = await setTelemetryAnalyticsEnabled(nextEnabled);
      setShareUsageAnalytics(persistedEnabled);
      const consentState = await getTelemetryAnalyticsConsentState();
      applyAnalyticsConsentState(consentState);
    } catch {
      setShareUsageAnalytics(nextEnabled ? previousEnabled : false);
      setAnalyticsDisableRetryRequired(!nextEnabled && previousEnabled);
      setAnalyticsPreferenceError(nextEnabled
        ? "Could not enable analytics sharing. Sharing remains off. Try again."
        : "Sharing is off for this session, but the saved preference is still on. Retry turning it off before restarting the app."
      );
    } finally {
      setAnalyticsToggleReady(true);
    }
  };

  const handleAnalyticsDisableRetry = async () => {
    if (!analyticsToggleReady || !analyticsDisableRetryRequired) return;
    setAnalyticsToggleReady(false);
    setAnalyticsPreferenceError(null);
    try {
      await setTelemetryAnalyticsEnabled(false);
      const consentState = await getTelemetryAnalyticsConsentState();
      applyAnalyticsConsentState(consentState);
    } catch {
      setShareUsageAnalytics(false);
      setAnalyticsDisableRetryRequired(true);
      setAnalyticsPreferenceError(
        "Sharing remains off for this session, but the saved preference is still on. Retry turning it off before restarting the app."
      );
    } finally {
      setAnalyticsToggleReady(true);
    }
  };

  const handleAnalyticsCleanupRetry = async () => {
    setAnalyticsToggleReady(false);
    setAnalyticsPreferenceError(null);
    try {
      await retryTelemetryAnalyticsCleanup();
      setAnalyticsCleanupIncomplete(false);
    } catch {
      setAnalyticsCleanupIncomplete(true);
      setAnalyticsPreferenceError("Local analytics cleanup is still incomplete. Sharing remains off; try again.");
    } finally {
      setAnalyticsToggleReady(true);
    }
  };

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 14,
        padding: "12px 13px",
        borderTop: `1px solid ${T.accent.primary}22`,
        borderBottom: `1px solid ${T.border.subtle}`,
        marginBottom: 14,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: T.text.primary, letterSpacing: "0.05em", textTransform: "uppercase", marginBottom: 5 }}>
          Share Pseudonymous Usage Analytics
        </div>
        <div id="analytics-sharing-description" style={{ fontSize: 12, color: T.text.secondary, lineHeight: 1.55 }}>
          Feature-use counts tied to a random app identifier. Never your balances, accounts, merchants, or names. Turning this off stops new analytics, clears queued analytics, and replaces the random identifier if you opt in again.
        </div>
        {analyticsPreferenceError ? (
          <div
            id="analytics-sharing-error"
            role="alert"
            style={{ marginTop: 6, fontSize: 12, color: T.status.red, lineHeight: 1.45 }}
          >
            {analyticsPreferenceError}
            {analyticsCleanupIncomplete ? (
              <button
                type="button"
                onClick={() => void handleAnalyticsCleanupRetry()}
                disabled={!analyticsToggleReady}
                style={{
                  display: "block",
                  minHeight: 44,
                  marginTop: 6,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: `1px solid ${T.status.red}44`,
                  background: "transparent",
                  color: T.text.primary,
                  fontWeight: 800,
                  cursor: analyticsToggleReady ? "pointer" : "default",
                }}
              >
                Retry Cleanup
              </button>
            ) : null}
            {analyticsDisableRetryRequired ? (
              <button
                type="button"
                onClick={() => void handleAnalyticsDisableRetry()}
                disabled={!analyticsToggleReady}
                style={{
                  display: "block",
                  minHeight: 44,
                  marginTop: 6,
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: `1px solid ${T.status.red}44`,
                  background: "transparent",
                  color: T.text.primary,
                  fontWeight: 800,
                  cursor: analyticsToggleReady ? "pointer" : "default",
                }}
              >
                Retry Turning Off
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={shareUsageAnalytics}
        aria-label="Share pseudonymous usage analytics"
        aria-describedby={analyticsPreferenceError ? "analytics-sharing-description analytics-sharing-error" : "analytics-sharing-description"}
        disabled={!analyticsToggleReady || analyticsDisableRetryRequired}
        onClick={handleAnalyticsToggle}
        style={{
          width: 52,
          height: 44,
          minHeight: 44,
          borderRadius: 999,
          border: "none",
          background: "transparent",
          padding: "8px 2px",
          cursor: analyticsToggleReady && !analyticsDisableRetryRequired ? "pointer" : "default",
          opacity: analyticsToggleReady && !analyticsDisableRetryRequired ? 1 : 0.6,
          transition: "background .16s ease, opacity .16s ease",
          flexShrink: 0,
        }}
      >
        <span
          aria-hidden="true"
          style={{
            display: "block",
            width: 48,
            height: 28,
            borderRadius: 999,
            background: shareUsageAnalytics ? T.accent.primary : T.border.strong,
            padding: 3,
            boxSizing: "border-box",
          }}
        >
          <span
            style={{
              display: "block",
              width: 22,
              height: 22,
              borderRadius: "50%",
              background: T.text.inverse,
              transform: shareUsageAnalytics ? "translateX(20px)" : "translateX(0)",
              transition: "transform .16s ease",
            }}
          />
        </span>
      </button>
    </div>
  );
}
