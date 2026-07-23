import type { AppTab, NavViewState } from "../contexts/NavigationContext.js";
import type { PotentialOpportunityItem } from "./model.js";

const MAX_DESTINATION_IDS = 8;
const MAX_REWARD_TRANSACTION_IDS = 50;
const MAX_DESTINATION_ID_LENGTH = 120;

export type PotentialOpportunityDestination =
  | { kind: "paywall" }
  | { kind: "navigate"; tab: AppTab; viewState: NavViewState };

function cleanDestinationIds(values: unknown, limit = MAX_DESTINATION_IDS) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values
    .map((value) => cleanTargetId(value))
    .filter(Boolean))]
    .slice(0, limit);
}

function cleanTargetId(value: unknown) {
  const target = String(value || "").trim();
  if (target.length > MAX_DESTINATION_ID_LENGTH) return "";
  // Stored IDs predate this router and may legitimately contain spaces or
  // punctuation. They are compared as opaque strings downstream, never
  // interpolated into selectors or markup, so preserve them while rejecting
  // control and bidirectional-formatting characters.
  const hasUnsafeFormatting = [...target].some((character) => {
    const codePoint = character.codePointAt(0) || 0;
    return codePoint <= 0x1F ||
      (codePoint >= 0x7F && codePoint <= 0x9F) ||
      (codePoint >= 0x202A && codePoint <= 0x202E) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069);
  });
  return target && !hasUnsafeFormatting ? target : "";
}

function cleanObservedAt(value: unknown) {
  const key = String(value || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const parsed = new Date(key + "T12:00:00Z");
  if (!Number.isFinite(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10) === key ? key : null;
}

export function buildPotentialOpportunityDestination(
  value: PotentialOpportunityItem | unknown,
  nonce = Date.now()
): PotentialOpportunityDestination {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { kind: "navigate", tab: "dashboard", viewState: { setupHighlight: "potential-opportunities" } };
  }
  const item = value as Partial<PotentialOpportunityItem>;
  if (item.restricted === true) return { kind: "paywall" };

  switch (item.action) {
    case "unlock_detection":
      return { kind: "paywall" };
    case "review_best_card":
      return {
        kind: "navigate",
        tab: "portfolio",
        viewState: {
          portfolioView: "ledger",
          ledgerFilter: {
            type: "reward-misses",
            merchantKeys: cleanDestinationIds(item.merchantKeys),
            transactionIds: cleanDestinationIds(item.transactionIds, MAX_REWARD_TRANSACTION_IDS),
            confirmedOnly: true,
            homeEvidenceOnly: true,
          },
        },
      };
    case "review_bonus_plan": {
      const bonusId = cleanTargetId(item.targetId);
      return {
        kind: "navigate",
        tab: "portfolio",
        viewState: {
          portfolioView: "rewards",
          setupHighlight: "rewards-welcome-bonuses",
          ...(bonusId ? { welcomeBonusFocus: { bonusId, nonce } } : {}),
        },
      };
    }
    case "confirm_bonus_payout": {
      const bonusId = cleanTargetId(item.targetId);
      return {
        kind: "navigate",
        tab: "portfolio",
        viewState: {
          portfolioView: "rewards",
          setupHighlight: "rewards-welcome-bonuses",
          ...(bonusId ? { welcomeBonusFocus: { bonusId, nonce, intent: "confirm_payout" } } : {}),
        },
      };
    }
    case "review_idle_cash": {
      const savingsAccountIds = cleanDestinationIds(item.targetIds);
      return {
        kind: "navigate",
        tab: "portfolio",
        viewState: {
          portfolioView: "vault",
          setupHighlight: "portfolio-vault",
          ...(savingsAccountIds.length > 0 ? { savingsAccountIds } : {}),
        },
      };
    }
    case "review_renewal_savings": {
      const opportunityId = cleanTargetId(item.targetId);
      const observedAt = cleanObservedAt(item.observedAt);
      return {
        kind: "navigate",
        tab: "cashflow",
        viewState: {
          cashflowView: "renewals",
          setupHighlight: "cashflow-renewal-savings",
          renewalSavingsFocus: {
            ...(opportunityId ? { opportunityId } : {}),
            origin: "dashboard_potential_opportunities",
            ...(observedAt ? { observedAt } : {}),
            nonce,
          },
        },
      };
    }
    default: {
      return { kind: "navigate", tab: "dashboard", viewState: { setupHighlight: "potential-opportunities" } };
    }
  }
}
