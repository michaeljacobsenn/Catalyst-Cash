import type { ValueProofResult } from "./model";

interface ValueProofQualificationInput {
  loading: boolean;
  shouldDisplay: boolean;
  minDisplayCents: number;
  display: ValueProofResult;
}

interface ProofThresholds {
  minRewardsCents?: unknown;
  minSavingsCents?: unknown;
}

function getProofComponentCents(display: ValueProofResult, componentIds: ValueProofResult["components"][number]["component"][]) {
  const wanted = new Set(componentIds);
  return display.components.reduce((sum, component) => {
    if (!wanted.has(component.component)) return sum;
    return sum + Math.max(0, Math.round(Number(component.foundCents) || 0));
  }, 0);
}

export function qualifiesFoundMoneyProof(
  valueProof: ValueProofQualificationInput,
  proofThresholds: ProofThresholds = {}
) {
  if (valueProof.loading || !valueProof.shouldDisplay || valueProof.display.excludedDemo) return false;

  const minDisplayCents = Math.max(0, Math.round(Number(valueProof.minDisplayCents) || 0));
  if (valueProof.display.totalFoundCents < minDisplayCents) return false;

  const rewardsCents = getProofComponentCents(valueProof.display, ["realized_rewards", "signup_bonus"]);
  const savingsCents = getProofComponentCents(valueProof.display, ["renewal_savings", "move_savings"]);
  const minRewardsCents = Math.max(0, Math.round(Number(proofThresholds.minRewardsCents) || 0));
  const minSavingsCents = Math.max(0, Math.round(Number(proofThresholds.minSavingsCents) || 0));

  return rewardsCents >= minRewardsCents || savingsCents >= minSavingsCents;
}
