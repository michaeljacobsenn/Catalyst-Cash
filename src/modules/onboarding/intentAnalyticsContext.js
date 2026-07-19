import { db } from "../utils.js";

const INTENT_ATTRIBUTED_FUNNEL_EVENTS = new Set(["first_audit_completed", "trial_started", "trial_converted", "converted"]);

export async function getIntentAttributionForFunnelEvent(eventName) {
  if (!INTENT_ATTRIBUTED_FUNNEL_EVENTS.has(eventName)) return {};
  const financialConfig = await db.get("financial-config").catch(() => null);
  const profile = financialConfig?.onboardingProfile;
  const { getPrimaryIntent } = await import("./intents.js");
  const primaryIntent = getPrimaryIntent(profile);
  if (!primaryIntent) return {};
  return {
    primaryIntent,
    coverage: profile?.allModules === true ? "complete" : "focused",
  };
}
