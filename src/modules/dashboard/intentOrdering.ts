import type { OnboardingProfile } from "../../types/index.js";
import { INTENTS, getPrimaryIntent } from "../onboarding/intents.js";

export interface DashboardSectionEntry<T = unknown> {
  id: string;
  content: T;
}

export function orderDashboardSections<T extends DashboardSectionEntry>(
  sections: T[],
  profile?: OnboardingProfile | null
): T[] {
  const primaryIntent = getPrimaryIntent(profile);
  if (!primaryIntent) return sections;

  const priority = INTENTS[primaryIntent]?.dashboardPriority || [];
  if (priority.length === 0) return sections;

  const rankById = new Map(priority.map((id, index) => [id, index]));
  return sections
    .map((section, originalIndex) => ({
      section,
      originalIndex,
      rank: rankById.get(section.id) ?? Number.POSITIVE_INFINITY,
    }))
    .sort((left, right) => left.rank - right.rank || left.originalIndex - right.originalIndex)
    .map((entry) => entry.section);
}
