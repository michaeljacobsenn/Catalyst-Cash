import { Capacitor } from "@capacitor/core";
import {
  beginBiometricInteraction,
  canAttemptDeviceAuthentication,
  endBiometricInteraction,
  withBiometricPromptTimeout,
} from "./biometricSession.js";
import { log } from "./logger.js";
import { FaceId } from "./utils.js";

const UNLOCK_BIOMETRIC_TIMEOUT_MS = 30000;

/**
 * Attempt a device biometric (Face ID / Touch ID) unlock and resolve to whether
 * it succeeded. Used both by the launch preflight (SecurityContext) and as the
 * shared unlock primitive. Never throws — a failed, cancelled, unavailable, or
 * timed-out scan resolves to `false` so callers can fall back to the passcode pad.
 */
export async function attemptBiometricUnlock(reason = "Unlock Catalyst Cash"): Promise<boolean> {
  if (Capacitor.getPlatform() === "web") return false;
  beginBiometricInteraction();
  try {
    const availability = await FaceId.isAvailable();
    if (!canAttemptDeviceAuthentication(availability)) return false;
    await withBiometricPromptTimeout(() => FaceId.authenticate({ reason }), {
      timeoutMs: UNLOCK_BIOMETRIC_TIMEOUT_MS,
      timeoutMessage: "Face ID did not finish",
    });
    return true;
  } catch (error) {
    void log.warn("security", "Biometric unlock attempt failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  } finally {
    endBiometricInteraction();
  }
}
