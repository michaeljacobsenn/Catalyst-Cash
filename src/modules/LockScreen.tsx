  import { Capacitor } from "@capacitor/core";
  import { useEffect,useRef,useState,type CSSProperties } from "react";
  import { beginBiometricInteraction,canAttemptDeviceAuthentication,endBiometricInteraction,withBiometricPromptTimeout } from "./biometricSession.js";
  import { T } from "./constants.js";
  import { useSecurity } from "./contexts/SecurityContext.js";
  import { haptic } from "./haptics.js";
  import { AlertCircle,CheckCircle2,Fingerprint,Lock,ShieldCheck,Sparkles } from "./icons";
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
    height: 70,
    borderRadius: 24,
    border: "1px solid rgba(255,255,255,0.12)",
    background: "linear-gradient(180deg, rgba(255,255,255,0.11), rgba(255,255,255,0.055))",
    color: "#F8FAFC",
    fontSize: 25,
    fontWeight: 760,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
    backdropFilter: "blur(16px)",
    WebkitBackdropFilter: "blur(16px)",
    boxShadow: "0 14px 28px rgba(0,0,0,0.22), inset 0 1px 0 rgba(255,255,255,0.12)",
  };
  const quietButtonStyle: CSSProperties = {
    width: 70,
    height: 70,
    borderRadius: 24,
    border: "1px solid rgba(255,255,255,0.08)",
    background: "rgba(255,255,255,0.035)",
    color: "#D7DEE9",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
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
        padding: "calc(env(safe-area-inset-top, 0px) + 20px) 22px calc(env(safe-area-inset-bottom, 0px) + 22px)",
        color: "#F8FAFC",
        background: "linear-gradient(180deg, #060B12 0%, #0B1220 52%, #05080D 100%)",
      }}
    >
      <style>{`
@keyframes ccLockFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-5px); } }
@keyframes ccLockSweep { 0% { transform: translateX(-35%) rotate(8deg); opacity: 0; } 35% { opacity: .42; } 100% { transform: translateX(35%) rotate(8deg); opacity: 0; } }
@keyframes ccLockPulse { 0%, 100% { transform: scale(1); opacity: .62; } 50% { transform: scale(1.05); opacity: 1; } }
@keyframes ccPinDotPop { 0% { transform: scale(.55); } 65% { transform: scale(1.22); } 100% { transform: scale(1); } }
@keyframes ccPinShake { 0%, 100% { transform: translateX(0); } 22%, 66% { transform: translateX(-7px); } 44%, 88% { transform: translateX(7px); } }
      `}</style>

      <div
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          background:
            `radial-gradient(ellipse at 50% -10%, ${T.accent.primary}24 0%, transparent 44%), ` +
            `linear-gradient(115deg, transparent 0%, ${T.accent.emerald}16 45%, transparent 74%)`,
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
          background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.11), transparent)",
          filter: "blur(26px)",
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
          border: "1px solid rgba(148,163,184,0.22)",
          background: "linear-gradient(180deg, rgba(15,23,42,0.86), rgba(15,23,42,0.58))",
          boxShadow: "0 30px 90px rgba(0,0,0,0.46), inset 0 1px 0 rgba(255,255,255,0.10)",
          backdropFilter: "blur(28px) saturate(1.35)",
          WebkitBackdropFilter: "blur(28px) saturate(1.35)",
          padding: "24px 20px 20px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, marginBottom: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <div
              style={{
                width: 50,
                height: 50,
                borderRadius: 18,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: `linear-gradient(145deg, rgba(255,255,255,0.16), ${T.accent.primary}22)`,
                border: "1px solid rgba(255,255,255,0.14)",
                boxShadow: `0 14px 34px ${T.accent.primary}20`,
              }}
            >
              {status === "unlocked" ? (
                <ShieldCheck size={26} color={T.status.green} strokeWidth={1.8} />
              ) : failed || isLockedOut ? (
                <AlertCircle size={25} color={T.status.red} strokeWidth={1.9} />
              ) : (
                <span style={{ fontSize: 26, fontWeight: 900, color: "#FFFFFF", lineHeight: 1 }}>C</span>
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontFamily: T.font.mono, fontWeight: 850, color: "#94A3B8", letterSpacing: "0.12em", textTransform: "uppercase" }}>
                Catalyst Cash
              </div>
              <div style={{ fontSize: 21, fontWeight: 900, color: "#F8FAFC", letterSpacing: "-0.02em", lineHeight: 1.05 }}>
                App Lock
              </div>
            </div>
          </div>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 14,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: statusTone,
              background: `${statusTone}14`,
              border: `1px solid ${statusTone}28`,
            }}
          >
            {status === "unlocked" ? <CheckCircle2 size={20} /> : <Lock size={19} />}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", marginBottom: 20 }}>
          <button
            type="button"
            onClick={useFaceId ? tryDeviceAuth : undefined}
            disabled={!useFaceId || busy}
            aria-label="Unlock with Face ID"
            style={{
              position: "relative",
              width: 118,
              height: 118,
              borderRadius: 38,
              border: `1px solid ${statusTone}30`,
              background:
                `linear-gradient(180deg, rgba(255,255,255,0.14), rgba(255,255,255,0.045)), ` +
                `radial-gradient(circle at 50% 25%, ${statusTone}26, transparent 68%)`,
              color: statusTone,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: useFaceId && !busy ? "pointer" : "default",
              boxShadow: `0 22px 48px rgba(0,0,0,0.26), 0 0 42px ${statusTone}18, inset 0 1px 0 rgba(255,255,255,0.14)`,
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
                animation: status === "authenticating" ? "ccLockPulse 1.5s ease-in-out infinite" : "none",
              }}
            />
            {status === "unlocked" ? (
              <ShieldCheck size={42} strokeWidth={1.55} />
            ) : failed || isLockedOut ? (
              <AlertCircle size={42} strokeWidth={1.55} />
            ) : (
              <Fingerprint size={48} strokeWidth={1.35} />
            )}
          </button>

          <h1 style={{ margin: "18px 0 6px", fontSize: 25, fontWeight: 900, color: "#F8FAFC", letterSpacing: "-0.025em", lineHeight: 1.08 }}>
            {statusTitle}
          </h1>
          <p style={{ margin: 0, maxWidth: 292, fontSize: 13, lineHeight: 1.45, color: "#AEB8C8" }}>
            {statusSubtitle}
          </p>
        </div>

        {showPinPad ? (
          <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center" }}>
            <div
              style={{
                display: "flex",
                gap: 10,
                height: 18,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 20,
                animation: failed ? "ccPinShake .42s ease" : "none",
              }}
            >
              {Array.from({ length: expectedPinLength }, (_, i) => {
                const filled = pinEntry.length > i;
                return (
                  <div
                    key={i}
                    style={{
                      width: filled ? 18 : 10,
                      height: 10,
                      borderRadius: 999,
                      border: `1px solid ${failed ? T.status.red : `${statusTone}70`}`,
                      background: filled ? (failed ? T.status.red : statusTone) : "rgba(255,255,255,0.055)",
                      boxShadow: filled && !failed ? `0 0 18px ${statusTone}70` : "none",
                      transition: "width .18s ease, background .18s ease, border-color .18s ease, box-shadow .18s ease",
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
                gap: "12px 16px",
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
                <Fingerprint size={27} strokeWidth={1.55} />
              </button>
              <button type="button" onClick={() => handleNumPress(0)} style={digitButtonStyle}>
                0
              </button>
              <button
                type="button"
                onClick={() => handleNumPress("delete")}
                aria-label="Delete last digit"
                style={{ ...quietButtonStyle, fontSize: 10, fontWeight: 850, fontFamily: T.font.mono, letterSpacing: "0.08em" }}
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
              color: "#F8FAFC",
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
            <Fingerprint size={20} strokeWidth={1.7} />
            {status === "authenticating" ? "Authenticating" : "Unlock with Face ID"}
            <Sparkles size={15} strokeWidth={1.7} />
          </button>
        )}
      </section>
    </div>
  );
}
