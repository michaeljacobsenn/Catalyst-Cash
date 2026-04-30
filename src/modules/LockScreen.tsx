import { Capacitor } from "@capacitor/core";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { beginBiometricInteraction, canAttemptDeviceAuthentication, endBiometricInteraction, withBiometricPromptTimeout } from "./biometricSession.js";
import { T } from "./constants.js";
import { useSecurity } from "./contexts/SecurityContext.js";
import { haptic } from "./haptics.js";
import { AlertCircle, CheckCircle2, Lock, ShieldCheck, Sparkles } from "./icons";
import { log } from "./logger.js";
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

const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_SECS = 30;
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
  const { appPasscode, useFaceId, setIsLocked } = useSecurity();
  const onUnlock = () => setIsLocked(false);

  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState("locked"); // locked | authenticating | bypassing | unlocked | error
  const [errorMsg, setErrorMsg] = useState("");
  const [showPinPad, setShowPinPad] = useState(!useFaceId);
  const [pinEntry, setPinEntry] = useState("");
  const [pinAttempts, setPinAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState(0);
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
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
    haptic.error();
    if (errorTimerRef.current) clearTimeout(errorTimerRef.current);
    errorTimerRef.current = setTimeout(() => {
      setStatus("locked");
      setFailed(false);
      setErrorMsg("");
    }, 1500);
  };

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
      setStatus("unlocked");
      haptic.success();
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

  const handleNumPress = (num: number | "delete") => {
    if (isLockedOut || status === "authenticating" || status === "unlocked") return;
    haptic.light();
    if (num === "delete") {
      setPinEntry(p => p.slice(0, -1));
    } else if (typeof num === "number" && pinEntry.length < expectedPinLength) {
      const nextPin = pinEntry + num;
      setPinEntry(nextPin);
      if (nextPin.length === expectedPinLength) {
        if (nextPin === appPasscode) {
          setPinAttempts(0);
          setStatus("unlocked");
          haptic.success();
          setTimeout(onUnlock, 400);
        } else {
          const nextAttempts = pinAttempts + 1;
          setPinAttempts(nextAttempts);
          if (nextAttempts >= PIN_MAX_ATTEMPTS) {
            const until = Date.now() + PIN_LOCKOUT_SECS * 1000;
            setLockoutUntil(until);
            setLockoutRemaining(PIN_LOCKOUT_SECS);
            setPinAttempts(0);
            showError(`Too many attempts. Locked ${PIN_LOCKOUT_SECS}s.`);
          } else {
            showError(`Incorrect PIN (${PIN_MAX_ATTEMPTS - nextAttempts} left)`);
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
        handleNumPress(parseInt(e.key, 10));
      } else if (e.key === "Backspace" || e.key === "Delete") {
        handleNumPress("delete");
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
        card: "rgba(255, 255, 255, 0.66)",
        cardStrong: "#ffffff",
        border: "rgba(144, 155, 175, 0.30)",
        text: "#121826",
        secondary: "#657184",
        muted: "#8b96a8",
        key: "transparent",
        keySoft: "transparent",
        keyBorder: "transparent",
        shadow: "0 32px 90px rgba(65, 78, 102, 0.13)",
        keyShadow: "none",
      }
    : {
        base: "#070D14",
        veil: "rgba(7, 13, 20, 0.82)",
        card: "rgba(14, 22, 34, 0.76)",
        cardStrong: "rgba(19, 29, 44, 0.92)",
        border: "rgba(148, 163, 184, 0.22)",
        text: "#F8FAFC",
        secondary: "#B3BED0",
        muted: "#7F8A9E",
        key: "transparent",
        keySoft: "transparent",
        keyBorder: "transparent",
        shadow: "0 30px 90px rgba(0,0,0,0.46), inset 0 1px 0 rgba(255,255,255,0.10)",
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
    isLockedOut
      ? `Locked for ${lockoutRemaining}s`
      : status === "authenticating"
        ? "Face ID is checking"
        : status === "unlocked"
          ? "Workspace unlocked"
          : failed
            ? errorMsg || "Try again"
            : showPinPad
              ? "Enter your passcode"
              : "Private workspace locked";
  const statusSubtitle =
    isLockedOut
      ? "Too many attempts. Your local workspace is paused briefly."
      : status === "authenticating"
        ? "Keep Catalyst Cash open while iOS verifies your identity."
        : status === "unlocked"
          ? "Opening your private finance workspace."
          : failed
            ? "Use Face ID again or enter your passcode."
            : showPinPad
              ? "Your data stays on this iPhone behind your app lock."
              : "Protected by your device and Catalyst Cash app lock.";
  const digitButtonStyle: CSSProperties = {
    width: 70,
    height: 58,
    borderRadius: 22,
    border: `1px solid ${palette.keyBorder}`,
    background: palette.key,
    color: palette.text,
    fontSize: 29,
    fontWeight: 760,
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
    borderRadius: 22,
    border: `1px solid ${palette.keyBorder}`,
    background: palette.keySoft,
    color: palette.secondary,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
    boxShadow: prefersLight ? "inset 0 1px 0 rgba(255,255,255,0.75)" : "none",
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
        padding: "calc(env(safe-area-inset-top, 0px) + 18px) 22px calc(env(safe-area-inset-bottom, 0px) + 22px)",
        color: palette.text,
        background:
          `radial-gradient(circle at 50% 34%, ${T.accent.primary}10, transparent 33%), ` +
          `radial-gradient(circle at 50% 72%, ${T.accent.emerald}0c, transparent 34%), ${palette.base}`,
      }}
    >
      <style>{`
@keyframes ccLockFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-3px); } }
@keyframes ccLockSweep { 0% { transform: translateX(-44%) rotate(8deg); opacity: 0; } 35% { opacity: .22; } 100% { transform: translateX(44%) rotate(8deg); opacity: 0; } }
@keyframes ccLockPulse { 0%, 100% { transform: scale(1); opacity: .5; } 50% { transform: scale(1.08); opacity: .9; } }
@keyframes ccPinDotPop { 0% { transform: scale(.55); } 65% { transform: scale(1.22); } 100% { transform: scale(1); } }
@keyframes ccPinShake { 0%, 100% { transform: translateX(0); } 22%, 66% { transform: translateX(-7px); } 44%, 88% { transform: translateX(7px); } }
      `}</style>

      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          background: prefersLight
            ? "linear-gradient(180deg, rgba(255,255,255,0.62), rgba(255,255,255,0.16))"
            : `linear-gradient(115deg, transparent 0%, ${T.accent.emerald}0f 45%, transparent 74%)`,
          pointerEvents: "none",
        }}
      />
      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          top: "-10%",
          bottom: "-10%",
          width: "52%",
          background: prefersLight
            ? "linear-gradient(90deg, transparent, rgba(255,255,255,0.72), transparent)"
            : "linear-gradient(90deg, transparent, rgba(255,255,255,0.11), transparent)",
          filter: "blur(28px)",
          animation: "ccLockSweep 7s ease-in-out infinite",
          pointerEvents: "none",
        }}
      />

      <section
        className={failed ? "cc-lock-card-failed" : undefined}
        style={{
          position: "relative",
          width: "min(100%, 360px)",
          maxHeight: "100%",
          overflowY: "auto",
          WebkitOverflowScrolling: "touch",
          borderRadius: 34,
          border: `1px solid ${palette.border}`,
          background: `linear-gradient(180deg, ${palette.card}, ${palette.veil})`,
          boxShadow: palette.shadow,
          backdropFilter: "blur(30px) saturate(1.25)",
          WebkitBackdropFilter: "blur(30px) saturate(1.25)",
          padding: "24px 22px 22px",
        }}
      >
        <div style={{ display: "grid", justifyItems: "center", gap: 9, marginBottom: 22, textAlign: "center" }}>
          <div
            style={{
              display: "grid",
              placeItems: "center",
              width: 78,
              height: 78,
              borderRadius: 26,
              background: palette.cardStrong,
              border: `1px solid ${palette.border}`,
              boxShadow: prefersLight ? "0 18px 42px rgba(65,78,102,0.13)" : `0 18px 42px ${T.accent.primary}18`,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: 68,
                height: 68,
                borderRadius: 22,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
              }}
            >
              {status === "unlocked" ? (
                <ShieldCheck size={26} color={T.status.green} strokeWidth={1.8} />
              ) : failed || isLockedOut ? (
                <AlertCircle size={25} color={T.status.red} strokeWidth={1.9} />
              ) : (
                <img
                  src="/icon-512.png"
                  alt=""
                  aria-hidden="true"
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    display: "block",
                  }}
                />
              )}
            </div>
          </div>
          <div style={{ fontSize: 10.5, fontFamily: T.font.mono, fontWeight: 850, color: palette.muted, letterSpacing: "0.12em", textTransform: "uppercase" }}>
            Catalyst Cash
          </div>
          <div style={{ fontSize: 23, fontWeight: 900, color: palette.text, letterSpacing: "-0.025em", lineHeight: 1.05 }}>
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
              fontSize: 11,
              fontWeight: 800,
              color: statusTone,
              background: `${statusTone}14`,
              border: `1px solid ${statusTone}28`,
              boxShadow: `0 10px 24px ${statusTone}0f`,
            }}
          >
            {status === "unlocked" ? <CheckCircle2 size={14} /> : <Lock size={13} />}
            {status === "authenticating" ? "Verifying with Face ID" : status === "unlocked" ? "Unlocked" : "Locked"}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", marginBottom: showPinPad ? 16 : 18 }}>
          {!showPinPad && (
            <button
              type="button"
              onClick={useFaceId ? tryDeviceAuth : undefined}
              disabled={!useFaceId || busy}
              aria-label="Unlock with Face ID"
              style={{
                position: "relative",
                width: 116,
                height: 116,
                borderRadius: 40,
                border: `1px solid ${statusTone}30`,
                background:
                  `linear-gradient(180deg, ${prefersLight ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.14)"}, ${prefersLight ? "rgba(238,243,249,0.76)" : "rgba(255,255,255,0.045)"}), ` +
                  `radial-gradient(circle at 50% 25%, ${statusTone}26, transparent 68%)`,
                color: statusTone,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: useFaceId && !busy ? "pointer" : "default",
                boxShadow: prefersLight
                  ? `0 22px 48px rgba(65,78,102,0.13), 0 0 42px ${statusTone}18, inset 0 1px 0 rgba(255,255,255,0.95)`
                  : `0 22px 48px rgba(0,0,0,0.26), 0 0 42px ${statusTone}18, inset 0 1px 0 rgba(255,255,255,0.14)`,
                animation: "ccLockFloat 5.4s ease-in-out infinite",
                WebkitTapHighlightColor: "transparent",
              }}
            >
              <div
                aria-hidden="true"
                style={{
                  position: "absolute",
                  inset: 12,
                  borderRadius: 30,
                  border: `1px solid ${statusTone}34`,
                  boxShadow: `inset 0 0 34px ${statusTone}10`,
                  animation: status === "authenticating" ? "ccLockPulse 1.5s ease-in-out infinite" : "none",
                }}
              />
              {status === "unlocked" ? (
                <ShieldCheck size={42} strokeWidth={1.55} />
              ) : failed || isLockedOut ? (
                <AlertCircle size={42} strokeWidth={1.55} />
              ) : (
                <FaceIdGlyph size={48} color={statusTone} />
              )}
            </button>
          )}

          <h1 style={{ margin: showPinPad ? "0 0 6px" : "18px 0 6px", fontSize: 24, fontWeight: 900, color: palette.text, letterSpacing: "-0.025em", lineHeight: 1.08 }}>
            {statusTitle}
          </h1>
          <p style={{ margin: 0, maxWidth: 292, fontSize: 13, lineHeight: 1.45, color: palette.secondary }}>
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
                border: `1px solid ${statusTone}24`,
                background: prefersLight ? "rgba(255,255,255,0.56)" : `${statusTone}10`,
                color: statusTone,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                fontSize: 12,
                fontWeight: 850,
                cursor: busy || isLockedOut ? "default" : "pointer",
                opacity: busy || isLockedOut ? 0.55 : 1,
                boxShadow: prefersLight ? "0 10px 24px rgba(65,78,102,0.08)" : `0 12px 28px ${statusTone}0f`,
                WebkitTapHighlightColor: "transparent",
              }}
            >
              <FaceIdGlyph size={17} color={statusTone} />
              Retry Face ID
            </button>
          )}
        </div>

        {showPinPad ? (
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
                gap: "9px 20px",
                width: "100%",
              }}
            >
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(num => (
                <button type="button" key={num} onClick={() => handleNumPress(num)} style={digitButtonStyle}>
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
              <button type="button" onClick={() => handleNumPress(0)} style={digitButtonStyle}>
                0
              </button>
              <button
                type="button"
                onClick={() => handleNumPress("delete")}
                aria-label="Delete last digit"
                style={{ ...quietButtonStyle, fontSize: 11, fontWeight: 850, fontFamily: T.font.mono, letterSpacing: "0.08em", color: palette.secondary }}
              >
                DEL
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={tryDeviceAuth}
            disabled={busy}
            style={{
              width: "100%",
              minHeight: 54,
              borderRadius: 20,
              border: `1px solid ${statusTone}28`,
              background: `linear-gradient(135deg, ${statusTone}28, ${T.accent.primary}18)`,
              color: palette.text,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              fontSize: 15,
              fontWeight: 850,
              cursor: busy ? "default" : "pointer",
              opacity: busy ? 0.72 : 1,
              boxShadow: `0 18px 34px ${statusTone}18`,
              WebkitTapHighlightColor: "transparent",
            }}
          >
            <FaceIdGlyph size={20} color={statusTone} />
            {status === "authenticating" ? "Authenticating" : "Unlock with Face ID"}
            <Sparkles size={15} strokeWidth={1.7} />
          </button>
        )}
      </section>
    </div>
  );
}
