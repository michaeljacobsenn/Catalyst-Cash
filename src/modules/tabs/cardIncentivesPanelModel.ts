import type { Card as PortfolioCard, CustomValuations } from "../../types/index.js";
import {
  deriveTaskChainTimeline,
  type TaskChainQualification,
  type TaskChainTimeline,
} from "../cardIncentiveTaskChain.js";
import type {
  ManualCardIncentiveType,
  TrackedCardIncentive,
} from "../cardIncentives.js";
import { localIsoDate } from "../dateHelpers.js";
import {
  getActivePublicCardIncentives,
  getBrowseablePublicCardIncentivesForCards,
} from "../publicCardIncentiveCatalog.js";
import type { RewardOffer } from "../rewardOffers.js";

export interface CardIncentivesPanelProps {
  activeCreditCards: PortfolioCard[];
  transactions: unknown[];
  customValuations?: CustomValuations | undefined;
  activeOffers?: RewardOffer[];
  demoIncentives?: TrackedCardIncentive[] | null;
}

export type BrowseableIncentive =
  ReturnType<typeof getBrowseablePublicCardIncentivesForCards>[number];
export type EditorMode = "track" | "edit" | "confirm" | "complete_task";

export interface EditorState {
  mode: EditorMode;
  definition: BrowseableIncentive;
  incentive?: TrackedCardIncentive;
  taskId?: string;
}

export const EMPTY_FORM = {
  accountOpenedAt: "",
  matchEndsAt: "",
  eligibilityConfirmed: false,
  postedAmount: "",
  postedAt: "",
  taskCompletedAt: "",
};

export type CardIncentiveForm = typeof EMPTY_FORM;

export type ManualEditorMode = "add" | "edit" | "confirm";

export interface ManualEditorState {
  mode: ManualEditorMode;
  incentive?: TrackedCardIncentive;
}

export const EMPTY_MANUAL_FORM = {
  cardId: "",
  title: "",
  manualType: "statement_credit" as ManualCardIncentiveType,
  estimatedValue: "",
  startsAt: "",
  deadlineAt: "",
  notes: "",
  eligibilityConfirmed: false,
  postedAmount: "",
  postedAt: "",
};

export type ManualCardIncentiveForm = typeof EMPTY_MANUAL_FORM;

export function manualIncentiveTypeLabel(value: ManualCardIncentiveType | undefined) {
  if (value === "statement_credit") return "Statement credit";
  if (value === "spend_bonus") return "Spending bonus";
  if (value === "earnings_match") return "Earnings match";
  if (value === "rate_boost") return "Temporary rate boost";
  return "Other issuer incentive";
}

export function money(value: number) {
  return (Number(value) || 0).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

export function todayKey() {
  return localIsoDate();
}

export function taskChainTimeline(
  definition: BrowseableIncentive,
  incentive: Pick<TrackedCardIncentive, "accountOpenedAt" | "taskProgress">
): TaskChainTimeline | null {
  if (definition.kind !== "task_chain" || !incentive.accountOpenedAt) return null;
  return deriveTaskChainTimeline({
    accountOpenedAt: incentive.accountOpenedAt,
    qualification: definition.qualification as TaskChainQualification,
    taskProgress: incentive.taskProgress || [],
  });
}

export function dateLabel(value: string | null | undefined) {
  if (!value) return "not set";
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function definitionForTracked(
  incentive: TrackedCardIncentive,
  cards: PortfolioCard[]
) {
  const active = getActivePublicCardIncentives().find(
    (definition) => definition.id === incentive.definitionId
  );
  if (!active) return null;
  const card = cards.find((candidate) => String(candidate.id) === incentive.cardId);
  if (!card) return null;
  return {
    ...active,
    matchedCardId: incentive.cardId,
    matchedCardName: card.nickname || card.name,
    matchedCardCount: 1,
  } as BrowseableIncentive;
}
