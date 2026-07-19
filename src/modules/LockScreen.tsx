import { Capacitor } from "@capacitor/core";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  APP_LOCK_ATTEMPT_STATE_KEY,
  APP_LOCK_MAX_FREE_ATTEMPTS,
  EMPTY_APP_LOCK_ATTEMPT_STATE,
  parseAppLockAttemptState,
  recordFailedAppLockAttempt,
} from "./appLockAttempts.js";
import { beginBiometricInteraction, canAttemptDeviceAuthentication, endBiometricInteraction, withBiometricPromptTimeout } from "./biometricSession.js";
import { T } from "./constants.js";
import { useSecurity } from "./contexts/SecurityContext.js";
import { haptic } from "./haptics.js";
import { AlertCircle, CheckCircle2, Lock, ShieldCheck } from "./icons";
import { log } from "./logger.js";
import { readNativeSecureItemsStrict, setSecureItem } from "./secureStore.js";
import { FaceId } from "./utils.js";

export async function isBiometricAvailable() {
  if (Capacitor.getPlatform() === "web") return false;
  try {
    const result = await FaceId.isAvailable();
    return canAttemptDeviceAuthentication(result);
  } catch {
    return false;
  }
}

export async function authenticateBiometric() {
  if (Capacitor.getPlatform() === "web") return true;
  try {
    await FaceId.authenticate({ reason: "Unlock Catalyst Cash" });
    return true;
  } catch {
    return false;
  }
}

const LOCK_SCREEN_BIOMETRIC_TIMEOUT_MS = 30000;
const MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 8;

function FaceIdGlyph({ size = 24, color = "currentColor" }: { size?: number; color?: string }) {
  const strokeWidth = Math.max(1.5, size * 0.07);
  const corner = Math.max(5, size * 0.22);
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      style={{ display: "block" }}
    >
      <path d={`M15 ${6 + corner}V10a4 4 0 0 1 4-4h${corner}`} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d={`M${33 - corner} 6h${corner}a4 4 0 0 1 4 4v${corner}`} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d={`M37 ${33 - corner}v${corner}a4 4 0 0 1-4 4h-${corner}`} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d={`M${15 + corner} 42H19a4 4 0 0 1-4-4v-${corner}`} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M18 21v-3" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M30 21v-3" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M24 18v10c0 2.4-1.2 3.8-3.6 4.2" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M17.5 34.5c3.8 3.1 9.2 3.1 13 0" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
    </svg>
  );
}

export default function LockScreen() {
  const { appPasscode, useFaceId, setIsLocked, biometricPreflightResolved, acknowledgeBiometricPreflight } = useSecurity();
  const onUnlock = () => setIsLocked(false);

  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState("locked"); // locked | authenticating | bypassing | unlocked | error
  const [errorMsg, setErrorMsg] = useState("");
  // When Face ID will be auto-attempted (native + enabled, and not already tried
  // by the launch preflight), keep the passcode pad hidden so it's only the
  // fallback after Face ID fails — never shown alongside the Face ID prompt.
  const willAutoAttemptFaceId =
    Capacitor.getPlatform() !== "web" && useFaceId && !biometricPreflightResolved;
  const [showPinPad, setShowPinPad] = useState(!willAutoAttemptFaceId);
  const [pinEntry, setPinEntry] = useState("");
  const [pinAttempts, setPinAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState(0);
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
  const [attemptStateReady, setAttemptStateReady] = useState(Capacitor.getPlatform() === "web");
  const [attemptStateUnavailable, setAttemptStateUnavailable] = useState(false);
  const expectedPinLength = Math.min(MAX_PIN_LENGTH, Math.max(MIN_PIN_LENGTH, String(appPasscode || "").length || MIN_PIN_LENGTH));

  useEffect(() => {
    if (!lockoutUntil) return;
    const tick = setInterval(() => {
      const rem = Math.ceil((lockoutUntil - Date.now()) / 1000);
      if (rem <= 0) {
        setLockoutRemaining(0);
        setLockoutUntil(0);
        clearInterval(tick);
      } else setLockoutRemaining(rem);
    }, 500);
    return () => clearInterval(tick);
  }, [lockoutUntil]);

  const isLockedOut = lockoutUntil > Date.now();
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasAutoTriggeredRef = useRef(false);

  const showError = (msg: string) => {
    setStatus("error");
    setErrorMsg(msg);
    setFailed(true);
    haptic.authFailure();
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => {
      setStatus("locked");
      setFailed(false);
      setErrorMsg("");
    }, 1500);
  };

  useEffect(() => {
    if (Capacitor.getPlatform() === "web") return;
    let cancelled = false;
    void readNativeSecureItemsStrict([APP_LOCK_ATTEMPT_STATE_KEY])
      .then((items) => {
        if (cancelled) return;
        const persisted = parseAppLockAttemptState(items[APP_LOCK_ATTEMPT_STATE_KEY]);
        setPinAttempts(persisted.failedAttempts);
        setLockoutUntil(persisted.lockoutUntil);
        setLockoutRemaining(Math.max(0, Math.ceil((persisted.lockoutUntil - Date.now()) / 1000)));
        setAttemptStateReady(true);
      })
      .catch((error) => {
        if (cancelled) return;
        void log.error("security", "App Lock attempt state could not be verified", error);
        setAttemptStateUnavailable(true);
        setErrorMsg("Secure lockout state unavailable. Restart the app.");
        setFailed(true);
      });
    return () => { cancelled = true; };
  }, []);

  const tryDeviceAuth = async () => {
    if (isLockedOut || status === "authenticating" || status === "unlocked") return;
    if (Capacitor.getPlatform() === "web") {
      onUnlock();
      return;
    }
    setStatus("authenticating");
    beginBiometricInteraction();
    try {
      const availability = await FaceId.isAvailable();
      if (!canAttemptDeviceAuthentication(availability)) {
        setShowPinPad(true);
        setStatus("locked");
        setErrorMsg("Face ID unavailable. Use PIN.");
        setFailed(true);
        if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
        errorTimerRef.current = setTimeout(() => {
          setFailed(false);
          setErrorMsg("");
        }, 2000);
        return;
      }
      await withBiometricPromptTimeout(
        () => FaceId.authenticate({ reason: "Unlock Catalyst Cash" }),
        {
          timeoutMs: LOCK_SCREEN_BIOMETRIC_TIMEOUT_MS,
          timeoutMessage: "Face ID did not finish",
        }
      );
      void setSecureItem(APP_LOCK_ATTEMPT_STATE_KEY, EMPTY_APP_LOCK_ATTEMPT_STATE);
      setStatus("unlocked");
      haptic.authSuccess();
      setTimeout(onUnlock, 300);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      void log.warn("security", "Biometric authentication failed", { message });
      setShowPinPad(true);
      showError(message.includes("did not finish") ? "Face ID did not finish. Use PIN." : "Face ID unavailable. Use PIN.");
    } finally {
      endBiometricInteraction();
    }
  };

  const handleNumPress = async (num: number | "delete") => {
    if (!attemptStateReady || attemptStateUnavailable || isLockedOut || status === "authenticating" || status === "unlocked") return;
    if (num === "delete") {
      setPinEntry(p => p.slice(0, -1));
    } else if (typeof num === "number" && pinEntry.length < expectedPinLength) {
      const nextPin = pinEntry + num;
      setPinEntry(nextPin);
      if (nextPin.length === expectedPinLength) {
        setStatus("authenticating");
        const recordedAttempt = recordFailedAppLockAttempt({
          version: 1,
          failedAttempts: pinAttempts,
          lockoutUntil,
        });
        const recorded = await setSecureItem(APP_LOCK_ATTEMPT_STATE_KEY, recordedAttempt);
        if (!recorded) {
          setAttemptStateUnavailable(true);
          showError("Secure lockout state unavailable. Restart the app.");
          return;
        }
        if (nextPin === appPasscode) {
          const cleared = await setSecureItem(APP_LOCK_ATTEMPT_STATE_KEY, EMPTY_APP_LOCK_ATTEMPT_STATE);
          if (!cleared) {
            setAttemptStateUnavailable(true);
            showError("Secure lockout state unavailable. Restart the app.");
            return;
          }
          setPinAttempts(0);
          setStatus("unlocked");
          haptic.authSuccess();
          setTimeout(onUnlock, 400);
        } else {
          setPinAttempts(recordedAttempt.failedAttempts);
          setLockoutUntil(recordedAttempt.lockoutUntil);
          if (recordedAttempt.lockoutUntil > Date.now()) {
            const seconds = Math.max(1, Math.ceil((recordedAttempt.lockoutUntil - Date.now()) / 1000));
            setLockoutRemaining(seconds);
            showError(`Too many attempts. Locked ${seconds}s.`);
          } else {
            setStatus("locked");
            showError(`Incorrect PIN (${APP_LOCK_MAX_FREE_ATTEMPTS - recordedAttempt.failedAttempts} left)`);
          }
          setTimeout(() => setPinEntry(""), 400);
        }
      }
    }
  };

  useEffect(() => {
    if (Capacitor.getPlatform() !== "web" && useFaceId) {
      if (hasAutoTriggeredRef.current) return;
      hasAutoTriggeredRef.current = true;
      // The launch preflight already attempted Face ID during the loading screen
      // and fell through to the pad — show it directly instead of re-prompting.
      if (biometricPreflightResolved) {
        setShowPinPad(true);
        acknowledgeBiometricPreflight();
        return;
      }
      const timer = setTimeout(() => {
        void tryDeviceAuth();
      }, 600);
      return () => clearTimeout(timer);
    } else if (!useFaceId) {
      setShowPinPad(true);
    }
  }, [useFaceId]);

  const busy = status === "authenticating" || status === "bypassing" || status === "unlocked";

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!showPinPad || isLockedOut || busy) return;
      if (e.key >= "0" && e.key <= "9") {
        void handleNumPress(parseInt(e.key, 10));
      } else if (e.key === "Backspace" || e.key === "Delete") {
        void handleNumPress("delete");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showPinPad, isLockedOut, busy, pinEntry, pinAttempts, expectedPinLength]);

  const prefersLight =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: light)").matches;
  const palette = prefersLight
    ? {
        base: "#f6f8fc",
        veil: "rgba(246, 248, 252, 0.82)",
        card: "transparent",
        cardStrong: "transparent",
        border: "transparent",
        text: "#121826",
        secondary: "#657184",
        muted: "#8b96a8",
        key: "transparent",
        keySoft: "transparent",
        keyBorder: "transparent",
        shadow: "none",
        keyShadow: "none",
      }
    : {
        base: "#050911",
        veil: "rgba(7, 13, 20, 0.82)",
        card: "transparent",
        cardStrong: "transparent",
        border: "transparent",
        text: "#F8FAFC",
        secondary: "#B3BED0",
        muted: "#7F8A9E",
        key: "transparent",
        keySoft: "transparent",
        keyBorder: "transparent",
        shadow: "none",
        keyShadow: "none",
      };
  const statusTone =
    status === "unlocked"
      ? T.status.green
      : failed || isLockedOut
        ? T.status.red
        : status === "authenticating"
          ? T.accent.primary
          : T.accent.emerald;
  const statusTitle =
    !attemptStateReady
      ? "Verifying secure lockout"
      : attemptStateUnavailable
        ? "Secure check required"
        : isLockedOut
      ? `Locked for ${lockoutRemaining}s`
      : status === "unlocked"
          ? "Workspace unlocked"
          : failed
            ? errorMsg || "Try again"
            : "Enter your passcode";
  const statusSubtitle =
    !attemptStateReady
      ? "Checking the protected attempt counter before accepting a passcode."
      : attemptStateUnavailable
        ? "Catalyst will not accept passcodes while secure storage is unavailable."
        : isLockedOut
      ? "Too many attempts. Your local workspace is paused briefly."
      : status === "unlocked"
          ? "Opening your private finance workspace."
          : failed
            ? "Use Face ID again or enter your passcode."
            : "Your data stays on this iPhone behind your app lock.";
  const digitButtonStyle: CSSProperties = {
    width: 70,
    height: 58,
    borderRadius: 14,
    border: "1px solid transparent",
    background: palette.key,
    color: palette.text,
    fontSize: 25,
    fontWeight: 780,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
    boxShadow: palette.keyShadow,
  };
  const quietButtonStyle: CSSProperties = {
    width: 70,
    height: 58,
    borderRadius: 14,
    border: "1px solid transparent",
    background: palette.keySoft,
    color: palette.secondary,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
    boxShadow: "none",
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="App lock screen"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 99999,
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "calc(env(safe-area-inset-top, 0px) + 16px) 20px calc(env(safe-area-inset-bottom, 0px) + 20px)",
        color: palette.text,
        background: palette.base,
      }}
    >
      <style>{`
	@keyframes ccPinDotPop { 0% { transform: scale(.55); } 65% { transform: scale(1.22); } 100% { transform: scale(1); } }
@keyframes ccPinShake { 0%, 100% { transform: translateX(0); } 22%, 66% { transform: translateX(-7px); } 44%, 88% { transform: translateX(7px); } }
      `}</style>

      <div
        aria-hidden="true"
        style={{ display: "none" }}
      />
      <div
        aria-hidden="true"
        style={{ display: "none" }}
      />

      <section
        className={failed ? "cc-lock-card-failed" : undefined}
        style={{
          position: "relative",
          width: "min(100%, 382px)",
          maxHeight: "100%",
          overflowY: "auto",
          WebkitOverflowScrolling: "touch",
          borderRadius: 0,
          border: "none",
          background: palette.card,
          boxShadow: "none",
          backdropFilter: "none",
          WebkitBackdropFilter: "none",
          padding: "24px 22px 24px",
        }}
      >
        <div
          aria-hidden="true"
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 4,
            height: 3,
            width: "100%",
            borderRadius: 999,
            marginBottom: 24,
            overflow: "hidden",
          }}
        >
          <span style={{ background: T.accent.primary }} />
          <span style={{ background: T.accent.emerald }} />
        </div>
        <div style={{ display: "grid", justifyItems: "center", gap: 10, marginBottom: 24, textAlign: "center" }}>
          <div
            style={{
              display: "grid",
              placeItems: "center",
              width: 72,
              height: 72,
              borderRadius: 20,
              background: `${T.accent.primary}0f`,
              border: `1px solid ${T.accent.primary}28`,
              boxShadow: "none",
            }}
          >
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: 16,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: `${T.accent.emerald}0f`,
                border: `1px solid ${T.accent.emerald}24`,
              }}
            >
              {status === "unlocked" ? (
                <ShieldCheck size={26} color={T.status.green} strokeWidth={1.8} />
              ) : failed || isLockedOut ? (
                <AlertCircle size={25} color={T.status.red} strokeWidth={1.9} />
              ) : (
                <ShieldCheck size={27} color={T.accent.emerald} strokeWidth={1.85} />
              )}
            </div>
          </div>
          <div style={{ fontSize: 10.5, fontFamily: T.font.mono, fontWeight: 850, color: palette.muted, letterSpacing: "0.08em", textTransform: "uppercase" }}>
            Catalyst Cash
          </div>
          <div style={{ fontSize: 25, fontWeight: 900, color: palette.text, letterSpacing: 0, lineHeight: 1.05 }}>
            Private workspace
          </div>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
              minHeight: 30,
              padding: "0 12px",
              borderRadius: 999,
              fontSize: 11.5,
              fontWeight: 800,
              color: statusTone,
              background: `${statusTone}12`,
              border: `1px solid ${statusTone}34`,
              boxShadow: "none",
            }}
          >
            {status === "unlocked" ? <CheckCircle2 size={14} /> : <Lock size={13} />}
            {status === "authenticating" ? "Verifying with Face ID" : status === "unlocked" ? "Unlocked" : "Locked"}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", marginBottom: 18 }}>
          <h1 style={{ margin: "0 0 8px", fontSize: 27, fontWeight: 900, color: palette.text, letterSpacing: 0, lineHeight: 1.08 }}>
            {statusTitle}
          </h1>
          <p style={{ margin: 0, maxWidth: 300, fontSize: 14, lineHeight: 1.45, color: palette.secondary }}>
            {statusSubtitle}
          </p>
          {showPinPad && useFaceId && (
            <button
              type="button"
              onClick={tryDeviceAuth}
              disabled={busy || isLockedOut}
              aria-label="Retry Face ID"
              style={{
                marginTop: 12,
                minHeight: 36,
                padding: "0 14px",
                borderRadius: 999,
                border: `1px solid ${statusTone}34`,
                background: `${statusTone}12`,
                color: statusTone,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                fontSize: 12,
                fontWeight: 850,
                cursor: busy || isLockedOut ? "default" : "pointer",
                opacity: busy || isLockedOut ? 0.55 : 1,
                boxShadow: "none",
                WebkitTapHighlightColor: "transparent",
              }}
            >
              <FaceIdGlyph size={17} color={statusTone} />
              {status === "authenticating" ? "Checking Face ID" : "Retry Face ID"}
            </button>
          )}
        </div>

        {showPinPad && (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center" }}>
            <div
              style={{
                display: "flex",
                gap: 11,
                height: 12,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 18,
                animation: failed ? "ccPinShake .42s ease" : "none",
              }}
            >
              {Array.from({ length: expectedPinLength }, (_, i) => {
                const filled = pinEntry.length > i;
                return (
                  <div
                    key={i}
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 999,
                      border: `1px solid ${failed ? T.status.red : filled ? statusTone : `${statusTone}58`}`,
                      background: filled ? (failed ? T.status.red : statusTone) : "transparent",
                      boxShadow: filled && !failed ? `0 0 12px ${statusTone}4d` : "none",
                      opacity: filled ? 1 : 0.62,
                      transition: "opacity .18s ease, background .18s ease, border-color .18s ease, box-shadow .18s ease",
                      animation: filled && !failed ? "ccPinDotPop .28s ease" : "none",
                    }}
                  />
                );
              })}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(3, 70px)",
                justifyContent: "center",
                gap: "10px 16px",
                width: "100%",
              }}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
                <button type="button" key={num} onClick={() => { void handleNumPress(num); }} style={digitButtonStyle}>
                  {num}
                </button>
              ))}
              <button
                type="button"
                onClick={useFaceId ? tryDeviceAuth : undefined}
                disabled={!useFaceId}
                aria-label="Unlock with biometrics"
                title="Unlock with biometrics"
                style={{ ...quietButtonStyle, opacity: useFaceId ? 1 : 0, color: statusTone }}
              >
                <FaceIdGlyph size={27} color={statusTone} />
              </button>
              <button type="button" onClick={() => { void handleNumPress(0); }} style={digitButtonStyle}>
                0
              </button>
              <button
                type="button"
                onClick={() => { void handleNumPress("delete"); }}
                aria-label="Delete last digit"
                style={{ ...quietButtonStyle, fontSize: 11, fontWeight: 850, fontFamily: T.font.mono, letterSpacing: "0.08em", color: palette.secondary }}
              >
                DEL
              </button>
            </div>
        </div>
        )}
      </section>
    </div>
  );
}
