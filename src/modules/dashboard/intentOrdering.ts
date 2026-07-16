import type { OnboardingProfile } from "../../types/index.js";
import { INTENTS, getPrimaryIntent } from "../onboarding/intents.js";

export interface DashboardSectionEntry<T = unknown> {
  id: string;
  content: T;
}

export const DASHBOARD_ROI_ORDER = [
  "alerts",
  "dailyBrief",
  "weeklyFocus",
  "overview",
  "safety",
  "yourPlan",
  "opportunities",
  "valueProof",
  "freedomScore",
  "insights",
  "achievements",
  "setupChecklist",
  "backupNudge",
] as const;

const ALWAYS_GLANCEABLE = new Set<string>(["alerts", "dailyBrief", "weeklyFocus", "overview", "safety"]);

export function orderDashboardSections<T extends DashboardSectionEntry>(
  sections: T[],
  profile?: OnboardingProfile | null
): T[] {
  const primaryIntent = getPrimaryIntent(profile);
  const priority = primaryIntent ? INTENTS[primaryIntent]?.dashboardPriority || [] : [];
  const intentRankById = new Map(priority.map((id, index) => [id, index]));
  const roiRankById = new Map<string, number>(DASHBOARD_ROI_ORDER.map((id, index) => [id, index]));

  return sections
    .map((section, originalIndex) => ({
      section,
      originalIndex,
      intentRank: intentRankById.get(section.id) ?? Number.POSITIVE_INFINITY,
      roiRank: roiRankById.get(section.id) ?? DASHBOARD_ROI_ORDER.length + originalIndex,
    }))
    .sort((left, right) => {
      const leftIsGlanceable = ALWAYS_GLANCEABLE.has(left.section.id);
      const rightIsGlanceable = ALWAYS_GLANCEABLE.has(right.section.id);
      if (leftIsGlanceable !== rightIsGlanceable) return leftIsGlanceable ? -1 : 1;
      if (leftIsGlanceable && rightIsGlanceable) return left.roiRank - right.roiRank;
      return left.intentRank - right.intentRank || left.roiRank - right.roiRank || left.originalIndex - right.originalIndex;
    })
    .map((entry) => entry.section);
}
