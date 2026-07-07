export type GoalsUpdatedSource = "dashboard_plan_card" | "results_goal_chip" | "settings_direct";

export const GOALS_UPDATED_SOURCES: ReadonlySet<GoalsUpdatedSource> = new Set([
  "dashboard_plan_card",
  "results_goal_chip",
  "settings_direct",
]);

export function normalizeGoalUpdateSource(source?: string | null): GoalsUpdatedSource {
  return GOALS_UPDATED_SOURCES.has(source as GoalsUpdatedSource) ? (source as GoalsUpdatedSource) : "settings_direct";
}
