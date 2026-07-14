import type { BankAccount, SavingsGoal } from "../../types/index.js";
import DynamicFitText from "../components/DynamicFitText.js";
import { T } from "../constants.js";
import { buildGoalSnapshot } from "./goalSnapshotModel.js";

export interface GoalSnapshotStripProps {
  goals?: SavingsGoal[] | null;
  bankAccounts?: BankAccount[] | null;
  privacyMode?: boolean;
  labelColumnWidth?: number;
}

function formatCompactGoalAmount(value: number, privacyMode: boolean) {
  if (privacyMode) return "$••••";
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(value >= 10_000_000_000 ? 0 : 1)}b`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}m`;
  if (value >= 10000) return `$${Math.round(value / 1000)}k`;
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`;
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

export default function GoalSnapshotStripContent({
  goals = [],
  bankAccounts = [],
  privacyMode = false,
  labelColumnWidth = 77,
}: GoalSnapshotStripProps) {
  const summary = buildGoalSnapshot(goals || [], bankAccounts || []);
  if (summary.goalCount === 0 || summary.targetAmount <= 0) return null;
  const currentLabel = formatCompactGoalAmount(summary.currentAmount, privacyMode);
  const targetLabel = formatCompactGoalAmount(summary.targetAmount, privacyMode);

  return (
    <div
      data-portfolio-goal-snapshot="true"
      aria-label={`Goals ${currentLabel} of ${targetLabel}`}
      style={{
        display: "grid",
        gridTemplateColumns: `${labelColumnWidth}px minmax(0, 1fr)`,
        alignItems: "baseline",
        columnGap: 7,
        minWidth: 0,
      }}
    >
      <span style={{ color: T.text.dim, fontSize: 10, fontWeight: 850, fontFamily: T.font.mono, letterSpacing: "0.08em", textTransform: "uppercase", whiteSpace: "nowrap", flexShrink: 0 }}>
        Goals ({summary.goalCount})
      </span>
      <DynamicFitText
        steps={[
          { fontSize: 15, lineHeight: 1.05 },
          { fontSize: 14, lineHeight: 1.05 },
          { fontSize: 13, lineHeight: 1.05 },
          { fontSize: 12, lineHeight: 1.05 },
          { fontSize: 11, lineHeight: 1.05 },
          { fontSize: 10, lineHeight: 1.05 },
        ]}
        dataRole="portfolio-goal-value"
        style={{ color: T.accent.primary, fontWeight: 800, fontFamily: T.font.mono, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.02em", minWidth: 0, width: "100%", textAlign: "left" }}
      >
        {currentLabel} / {targetLabel}
      </DynamicFitText>
    </div>
  );
}
