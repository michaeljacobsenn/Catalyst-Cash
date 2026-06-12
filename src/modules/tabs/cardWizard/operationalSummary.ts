import { formatIsoDateMmDdYyyy } from "../../dateDisplay.js";
import { isRewardOfferActionable, type RewardOffer } from "../../rewardOffers.js";
import type { SignupBonus } from "../../signupBonuses.js";

export function buildRewardsOperationalSummary({
  signupBonuses = [],
  activeOffers = [],
}: {
  signupBonuses?: SignupBonus[];
  activeOffers?: RewardOffer[];
}) {
  const activeBonuses = signupBonuses.filter((bonus) => {
    if (!bonus) return false;
    if (bonus.endDate) {
      const deadline = new Date(`${bonus.endDate}T23:59:59`);
      if (Number.isFinite(deadline.getTime()) && deadline.getTime() < Date.now()) return false;
    }
    return true;
  });
  const nextDeadline = activeBonuses
    .filter((bonus) => bonus.endDate)
    .sort((left, right) => String(left.endDate).localeCompare(String(right.endDate)))[0]?.endDate || null;

  const actionableOffers = activeOffers.filter((offer) => isRewardOfferActionable(offer));

  return [
    { label: "Active bonuses", value: String(activeBonuses.length), detail: activeBonuses.length === 1 ? "offer tracked" : "offers tracked" },
    { label: "Active offers", value: String(actionableOffers.length), detail: actionableOffers.length === 1 ? "card offer" : "card offers" },
    { label: "Next deadline", value: nextDeadline ? formatIsoDateMmDdYyyy(nextDeadline, nextDeadline) : "None", detail: nextDeadline ? "welcome offer" : "no deadlines" },
  ];
}

export type RewardsOperationalSummaryMetric = ReturnType<typeof buildRewardsOperationalSummary>[number];
