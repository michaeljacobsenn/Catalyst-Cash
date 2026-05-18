import { T } from "../constants.js";

export function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function motionTransition(properties: string[], duration = T.motion.baseMs) {
  if (prefersReducedMotion()) return "none";
  return properties.map((property) => `${property} ${duration}ms ${T.motion.easeOut}`).join(", ");
}
