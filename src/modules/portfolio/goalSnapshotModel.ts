import type { BankAccount, SavingsGoal } from "../../types/index.js";
import { getSavingsGoalMode, resolveGoalCurrentAmount } from "../savingsGoalModel.js";

export function buildGoalSnapshot(
  goals: SavingsGoal[] = [],
  bankAccounts: BankAccount[] = []
) {
  const trackableGoals = goals.filter((goal) => Number(goal.targetAmount ?? goal.target) > 0);
  const targetAmount = trackableGoals.reduce(
    (sum, goal) => sum + Math.max(0, Number(goal.targetAmount ?? goal.target) || 0),
    0
  );
  const currentAmount = trackableGoals.reduce((sum, goal) => {
    const resolved = resolveGoalCurrentAmount(goal, bankAccounts);
    const legacySaved = Number(goal.saved) || 0;
    const current = getSavingsGoalMode(goal) === "manual" && goal.currentAmount == null
      ? legacySaved
      : resolved;
    return sum + Math.max(0, current);
  }, 0);

  return {
    goalCount: trackableGoals.length,
    currentAmount,
    targetAmount,
    progressPct: targetAmount > 0 ? Math.min(100, Math.round((currentAmount / targetAmount) * 100)) : 0,
  };
}
