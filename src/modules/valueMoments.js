import { hasFunnelEvent, trackFunnel } from "./funnelAnalytics.js";
import { unlockBadge } from "./badges.js";

async function recordFirstValueMoment(eventName, reviewTrigger, badgeId) {
  const alreadyRecorded = await hasFunnelEvent(eventName);
  await trackFunnel(eventName);
  if (!alreadyRecorded) {
    await unlockBadge(badgeId);
    const { maybeRequestReviewForValue } = await import("./ratePrompt.js");
    await maybeRequestReviewForValue(reviewTrigger);
  }
}

export async function recordFirstBankConnectionValue() {
  await recordFirstValueMoment("bank_connected", "first_bank_connection", "plaid_connected");
}

export async function recordFirstExportValue() {
  await recordFirstValueMoment("first_export", "first_export", "export_first");
}
