import { lazy, Suspense } from "react";
import type { GoalSnapshotStripProps } from "./GoalSnapshotStripContent.js";

const GoalSnapshotStripContent = lazy(() => import("./GoalSnapshotStripContent.js"));

function hasTrackableGoal(goals: GoalSnapshotStripProps["goals"]) {
  return (goals || []).some((goal) => Number(goal.targetAmount ?? goal.target) > 0);
}

export default function GoalSnapshotStrip(props: GoalSnapshotStripProps) {
  if (!hasTrackableGoal(props.goals)) return null;
  return (
    <Suspense fallback={null}>
      <GoalSnapshotStripContent {...props} />
    </Suspense>
  );
}
