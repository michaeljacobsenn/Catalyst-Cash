import { T } from "../constants.js";

export type MotionIntent = "feedback" | "state" | "presentation";

const REDUCED_MOTION_PROPERTIES = new Set([
  "opacity",
  "color",
  "background",
  "background-color",
  "border-color",
  "box-shadow",
]);

export function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function canHoverMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return true;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export function motionDuration(intent: MotionIntent = "state") {
  if (intent === "feedback") return T.motion.fastMs;
  if (intent === "presentation") return T.motion.presentationMs;
  return T.motion.baseMs;
}

export function motionTransition(
  properties: readonly string[],
  duration = T.motion.baseMs,
  easing = T.motion.easeOut
) {
  let resolvedProperties = properties;
  let resolvedDuration = duration;

  if (prefersReducedMotion()) {
    resolvedProperties = properties.filter((property) => REDUCED_MOTION_PROPERTIES.has(property));
    resolvedDuration = Math.min(duration, T.motion.instantMs);
  }

  if (resolvedProperties.length === 0) return "none";
  return resolvedProperties.map((property) => `${property} ${resolvedDuration}ms ${easing}`).join(", ");
}
