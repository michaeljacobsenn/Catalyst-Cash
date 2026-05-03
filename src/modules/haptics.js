// ═══════════════════════════════════════════════════════════════
// HAPTIC FEEDBACK — wraps @capacitor/haptics for iOS
// Falls back to no-op on web/unsupported
// ═══════════════════════════════════════════════════════════════
  import { Capacitor } from "@capacitor/core";
  import { Haptics,ImpactStyle,NotificationType } from "@capacitor/haptics";

const supportsHaptics =
  Capacitor.isNativePlatform() &&
  (typeof Capacitor.isPluginAvailable !== "function" || Capacitor.isPluginAvailable("Haptics"));

// Respect iOS accessibility: skip haptic feedback when user prefers reduced motion
const prefersReducedMotion =
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

const MIN_GAP_BY_KIND = {
  tabPrimaryAction: 260,
  authSuccess: 700,
  authFailure: 800,
  destructiveConfirmation: 900,
  majorSave: 700,
  error: 800,
};
const MIN_GLOBAL_GAP_MS = 180;
let lastAnyHapticAt = Number.NEGATIVE_INFINITY;
const lastHapticByKind = new Map();
let activeNativeCall = false;

const nowMs = () => (
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now()
);

const canRun = (kind) => {
  const now = nowMs();
  const lastKindAt = lastHapticByKind.get(kind) ?? Number.NEGATIVE_INFINITY;
  const minKindGap = MIN_GAP_BY_KIND[kind] || 100;
  if (activeNativeCall || now - lastAnyHapticAt < MIN_GLOBAL_GAP_MS || now - lastKindAt < minKindGap) {
    return false;
  }
  lastAnyHapticAt = now;
  lastHapticByKind.set(kind, now);
  return true;
};

const safe = (kind, fn) => async () => {
  if (!supportsHaptics || prefersReducedMotion) return;
  if (!canRun(kind)) return;
  activeNativeCall = true;
  try {
    await fn();
  } catch {
    // Unsupported haptics should degrade silently.
  } finally {
    activeNativeCall = false;
  }
};

const noop = async () => undefined;

export const haptic = {
  /** Legacy lightweight UI pulses are intentionally quiet. Use semantic methods below. */
  light: noop,
  selection: noop,
  medium: noop,
  /** Legacy destructive alias retained for existing confirmation paths. */
  heavy: safe("destructiveConfirmation", () => Haptics.impact({ style: ImpactStyle.Heavy })),
  /** Legacy semantic aliases retained for existing save/error paths. */
  success: safe("majorSave", () => Haptics.notification({ type: NotificationType.Success })),
  warning: safe("destructiveConfirmation", () => Haptics.notification({ type: NotificationType.Warning })),
  error: safe("error", () => Haptics.notification({ type: NotificationType.Error })),
  /** Authentication result feedback. */
  authSuccess: safe("authSuccess", () => Haptics.notification({ type: NotificationType.Success })),
  authFailure: safe("authFailure", () => Haptics.notification({ type: NotificationType.Error })),
  /** Destructive confirmation accepted or destructive sheet revealed. */
  destructiveConfirmation: safe("destructiveConfirmation", () => Haptics.notification({ type: NotificationType.Warning })),
  /** Major save/import/restore completed. */
  majorSave: safe("majorSave", () => Haptics.notification({ type: NotificationType.Success })),
  /** Primary tab action or bottom-tab switch. */
  tabPrimaryAction: safe("tabPrimaryAction", () => Haptics.impact({ style: ImpactStyle.Light })),
};
