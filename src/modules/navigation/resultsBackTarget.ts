import type { AppTab } from "../contexts/NavigationContext.js";

export function resolveResultsBackTarget(target: AppTab | null | undefined): AppTab {
  if (target === "dashboard" || target === "history") return target;
  return "audit";
}
