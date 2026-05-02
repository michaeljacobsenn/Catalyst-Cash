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
  light: 260,
  selection: 240,
  medium: 320,
  heavy: 520,
  success: 700,
  warning: 800,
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

const runSelectionPulse = async () => {
  if (typeof Haptics.selectionChanged === "function") {
    await Haptics.selectionChanged();
    return;
  }
  await Haptics.selectionStart();
  if (typeof Haptics.selectionEnd === "function") {
    await Haptics.selectionEnd();
  }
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

export const haptic = {
  /** Light tap — tab switch, checkbox toggle */
  light: safe("light", () => Haptics.impact({ style: ImpactStyle.Light })),
  /** Selection tap — picker scrolling, active element selection */
  selection: safe("selection", runSelectionPulse),
  /** Medium tap — button press, card select */
  medium: safe("medium", () => Haptics.impact({ style: ImpactStyle.Medium })),
  /** Heavy tap — destructive action confirmation */
  heavy: safe("heavy", () => Haptics.impact({ style: ImpactStyle.Heavy })),
  /** Success — import complete, copy success */
  success: safe("success", () => Haptics.notification({ type: NotificationType.Success })),
  /** Warning — delete confirmation shown */
  warning: safe("warning", () => Haptics.notification({ type: NotificationType.Warning })),
  /** Error — validation failure */
  error: safe("error", () => Haptics.notification({ type: NotificationType.Error })),
};
