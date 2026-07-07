import type { Card, CatalystCashConfig, OnboardingProfile, Renewal, UserIntentId } from "../../types/index.js";
import { getIntentDefinitions, INTENTS } from "../onboarding/intents.js";

export const PLAN_BASELINE_KEY = "plan-baseline";

export interface PlanPreviewInputs {
  financialConfig?: Partial<CatalystCashConfig> | null | undefined;
  cards?: Card[] | undefined;
  renewals?: Renewal[] | undefined;
  today?: string | undefined;
}

export interface PlanPreviewItem {
  id: UserIntentId;
  title: string;
  body: string;
  metric?: string;
  footnote?: string;
  numeric?: boolean;
}

export interface YourPlanInputs extends PlanPreviewInputs {
  profile?: OnboardingProfile | null | undefined;
}

export interface PlanBaselineItem {
  id: UserIntentId;
  title: string;
  metric?: string;
  numeric: boolean;
}

export interface PlanBaseline {
  capturedAt: string;
  items: PlanBaselineItem[];
}

export interface YourPlanCardItem extends PlanPreviewItem {
  baselineMetric?: string;
}

export function buildPreviewItems({
  profile,
  financialConfig,
  cards,
  renewals,
  today,
}: YourPlanInputs): PlanPreviewItem[] {
  const definitions = getIntentDefinitions(profile);
  const sourceDefinitions = definitions.length > 0 ? definitions : [INTENTS.explore];
  return sourceDefinitions
    .map((definition) => definition.planPreview({ financialConfig, cards, renewals, today }))
    .filter((item): item is PlanPreviewItem => Boolean(item));
}

export function createPlanBaseline(inputs: YourPlanInputs, capturedAt = new Date().toISOString()): PlanBaseline {
  return {
    capturedAt,
    items: buildPreviewItems(inputs).map((item) => ({
      id: item.id,
      title: item.title,
      ...(item.metric ? { metric: item.metric } : {}),
      numeric: item.numeric === true,
    })),
  };
}

export function parsePlanBaseline(value: unknown): PlanBaseline | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Partial<PlanBaseline>;
  if (typeof candidate.capturedAt !== "string" || !Array.isArray(candidate.items)) return null;
  const items = candidate.items.filter((item): item is PlanBaselineItem => (
    Boolean(item) &&
    typeof item.id === "string" &&
    Boolean(INTENTS[item.id as UserIntentId]) &&
    typeof item.title === "string" &&
    typeof item.numeric === "boolean" &&
    (item.metric == null || typeof item.metric === "string")
  ));
  return { capturedAt: candidate.capturedAt, items };
}

export function buildYourPlanCardItems(inputs: YourPlanInputs, baseline: PlanBaseline | null): YourPlanCardItem[] {
  const baselineById = new Map((baseline?.items || []).map((item) => [item.id, item]));
  return buildPreviewItems(inputs)
    .filter((item) => item.id !== "explore")
    .map((item) => {
      const baselineItem = baselineById.get(item.id);
      const changedNumericMetric = Boolean(
        item.numeric === true &&
        baselineItem?.numeric === true &&
        item.metric &&
        baselineItem.metric &&
        item.metric !== baselineItem.metric
      );
      if (!changedNumericMetric || !baselineItem?.metric) return item;
      return { ...item, baselineMetric: baselineItem.metric };
    });
}
