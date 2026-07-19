import { REPEATABLE_FUNNEL_EVENT_NAMES } from "../../shared/funnelEventContract.js";
import { normalizeGoalUpdateSource } from "./goalsUpdatedSource.js";

export const REPEATABLE_FUNNEL_EVENTS = new Set(REPEATABLE_FUNNEL_EVENT_NAMES);

function normalizeGoalsUpdatedContext(context = {}) {
  return {
    primaryIntent: context?.primaryIntent ?? null,
    intentCount: context?.intentCount,
    coverage: context?.coverage,
    source: normalizeGoalUpdateSource(context?.source),
  };
}

export function createRepeatableFunnelTrackers({
  isValidFunnelEvent,
  buildInteractionTelemetryContext,
  sendFunnelTelemetry,
  log,
} = {}) {
  async function trackRepeatableFunnel(eventName, context = {}) {
    if (!isValidFunnelEvent?.(eventName) || !REPEATABLE_FUNNEL_EVENTS.has(eventName)) return false;

    try {
      const safeContext = buildInteractionTelemetryContext?.(context) || {};
      return await sendFunnelTelemetry?.(eventName, safeContext, "funnel");
    } catch (err) {
      void log?.warn?.("funnel", "Failed to track repeatable funnel event", { event: eventName, error: err?.message });
      return false;
    }
  }

  function trackGoalsUpdated(context = {}) {
    return trackRepeatableFunnel("goals_updated", normalizeGoalsUpdatedContext(context));
  }

  return { trackRepeatableFunnel, trackGoalsUpdated };
}
