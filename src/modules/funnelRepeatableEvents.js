const GOALS_UPDATED_SOURCES = new Set([
  "dashboard_plan_card",
  "results_goal_chip",
  "settings_direct",
]);

export const REPEATABLE_FUNNEL_EVENTS = new Set([
  "goals_updated",
]);

function normalizeGoalsUpdatedContext(context = {}) {
  const source = GOALS_UPDATED_SOURCES.has(context?.source) ? context.source : "settings_direct";
  return {
    primaryIntent: context?.primaryIntent ?? null,
    intentCount: context?.intentCount,
    coverage: context?.coverage,
    source,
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
