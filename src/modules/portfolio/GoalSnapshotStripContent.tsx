import type { BankAccount, SavingsGoal } from "../../types/index.js";
import { T } from "../constants.js";
import { buildGoalSnapshot } from "./goalSnapshotModel.js";

export interface GoalSnapshotStripProps {
  goals?: SavingsGoal[] | null;
  bankAccounts?: BankAccount[] | null;
  privacyMode?: boolean;
}

function formatCompactGoalAmount(value: number, privacyMode: boolean) {
  if (privacyMode) return "$••••";
  if (value >= 10000) return `$${Math.round(value / 1000)}k`;
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`;
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

export default function GoalSnapshotStripContent({
  goals = [],
  bankAccounts = [],
  privacyMode = false,
}: GoalSnapshotStripProps) {
  const summary = buildGoalSnapshot(goals || [], bankAccounts || []);
  if (summary.goalCount === 0 || summary.targetAmount <= 0) return null;
  const currentLabel = formatCompactGoalAmount(summary.currentAmount, privacyMode);
  const targetLabel = formatCompactGoalAmount(summary.targetAmount, privacyMode);

  return (
    <div
      data-portfolio-goal-snapshot="true"
      aria-label={`Savings goals ${currentLabel} of ${targetLabel}`}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "9px 0 0",
        borderTop: `1px solid ${T.border.subtle}`,
        minWidth: 0,
      }}
    >
      <span style={{ color: T.text.secondary, fontSize: 10, fontWeight: 850, fontFamily: T.font.mono, whiteSpace: "nowrap" }}>
        Goals · {summary.goalCount}
      </span>
      <span style={{ color: T.text.primary, fontSize: 10.5, fontWeight: 850, fontFamily: T.font.mono, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {currentLabel} / {targetLabel}
      </span>
    </div>
  );
}
