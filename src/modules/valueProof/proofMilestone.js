/**
 * proofMilestone.js — North-Star retention milestone: first qualifying proof.
 *
 * Emits the once-ever `first_qualifying_proof` funnel milestone the first time
 * a device crosses the qualifying found-money proof threshold. Context is a
 * coarse days-since-first-open bucket only (no amounts, no merchants).
 */

import { getFunnelEvents, trackFunnel } from "../funnelAnalytics.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function getDaysSinceFirstOpenBucket(daysSinceFirstOpen) {
  if (daysSinceFirstOpen == null || daysSinceFirstOpen === "") return "unknown";
  const days = Number(daysSinceFirstOpen);
  if (!Number.isFinite(days) || days < 0) return "unknown";
  if (days < 1) return "0";
  if (days <= 3) return "1-3";
  if (days <= 7) return "4-7";
  if (days <= 14) return "8-14";
  if (days <= 30) return "15-30";
  return "31+";
}

export async function trackFirstQualifyingProof(context = {}) {
  if (context.demo === true || context.isTest === true || context.test === true) return false;
  const events = await getFunnelEvents();
  const firstOpenAt = Number(events.app_opened || 0);
  const now = Date.now();
  const daysSinceFirstOpen = firstOpenAt > 0 && firstOpenAt <= now ? (now - firstOpenAt) / DAY_MS : null;
  return trackFunnel("first_qualifying_proof", {
    daysSinceFirstOpenBucket: getDaysSinceFirstOpenBucket(daysSinceFirstOpen),
  });
}
