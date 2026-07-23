import type { GroupedRenewalItem } from "./model";
import type { AuditSavingsSignal } from "./display";
import { prefersReducedMotion } from "../../components/motion";

import {
  getRenewalExpansionKey,
  itemSignalKeys,
  normalizeSignalMerchantKey,
  signalKey,
} from "./display";

interface DetectedRenewalLike {
  name?: string | null;
  displayName?: string | null;
}

function keysOverlap(left: string, right: string) {
  if (!left || !right) return false;
  if (left === right) return true;
  return left.length >= 4 && right.length >= 4 && (left.includes(right) || right.includes(left));
}

export function findRenewalForSignal(signal: AuditSavingsSignal, renewals: GroupedRenewalItem[]) {
  const targetKey = signalKey(signal);
  if (!targetKey) return null;
  return renewals.find((renewal) => itemSignalKeys(renewal).some((key) => keysOverlap(targetKey, key))) || null;
}

export function findDetectedRenewalForSignal<T extends DetectedRenewalLike>(signal: AuditSavingsSignal, detected: T[]) {
  const targetKey = signalKey(signal);
  if (!targetKey) return null;
  return detected.find((item) => {
    const detectedKey = normalizeSignalMerchantKey(item.name || item.displayName || "");
    return keysOverlap(targetKey, detectedKey);
  }) || null;
}

export function getSignalReviewKey(renewal: GroupedRenewalItem) {
  return getRenewalExpansionKey(renewal);
}

export function scrollToRenewalReviewKey(reviewKey: string, delayMs = 0) {
  if (typeof window === "undefined" || typeof document === "undefined" || !reviewKey) return;
  window.setTimeout(() => {
    const target = Array.from(document.querySelectorAll<HTMLElement>("[data-renewal-review-key]"))
      .find((element) => element.dataset.renewalReviewKey === reviewKey);
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
  }, delayMs);
}

export function scrollToSubscriptionSavings(delayMs = 0) {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  window.setTimeout(() => {
    const target = document.querySelector<HTMLElement>("[data-subscription-savings='true']");
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
  }, delayMs);
}
