import { normalizeMerchantName } from "../../shared/merchantIdentity.js";
import type { Card } from "../types/index.js";

const MAX_REWARD_REVIEW_MERCHANT_INPUT_LENGTH = 160;
const MAX_REWARD_REVIEW_MERCHANT_KEY_LENGTH = 80;

export interface RewardReviewUsedCardEvidence {
  usedCardMatched?: boolean | null;
  usedCardMatchConfidence?: string | null;
}

type RewardReviewCardState = Card & {
  archivedAt?: unknown;
  isArchived?: unknown;
  status?: unknown;
};

export function isRewardReviewCardActive(card: Card | null | undefined): card is Card {
  if (!card || card.isCancelled || card.cancelledAt) return false;
  if (card.type && card.type !== "credit") return false;
  const state = card as RewardReviewCardState;
  const status = String(state.status || "").trim().toLowerCase();
  return !state.archivedAt &&
    state.isArchived !== true &&
    status !== "archived" &&
    status !== "cancelled" &&
    status !== "canceled" &&
    status !== "inactive";
}

export function normalizeRewardReviewMerchantKey(value: unknown) {
  if (typeof value !== "string") return "";
  const raw = value.trim().slice(0, MAX_REWARD_REVIEW_MERCHANT_INPUT_LENGTH);
  if (!raw) return "";

  const descriptor = raw.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (/^nys dtf\b/.test(descriptor)) return "nys dtf";

  return normalizeMerchantName(raw).slice(0, MAX_REWARD_REVIEW_MERCHANT_KEY_LENGTH);
}

export function isConfirmedRewardReviewUsedCardMatch(
  evidence: RewardReviewUsedCardEvidence | null | undefined
) {
  const confidence = String(evidence?.usedCardMatchConfidence || "").trim().toLowerCase();
  return (
    confidence === "bank"
    || (
      evidence?.usedCardMatched === true
      && (confidence === "high" || confidence === "medium")
    )
  );
}
