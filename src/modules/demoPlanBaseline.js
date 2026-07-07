import { createPlanBaseline } from "./dashboard/yourPlanModel.js";
import { buildDemoScenario, getDefaultDemoScenarioId } from "./demoScenario.js";

export function buildDemoPlanBaseline(referenceDate = new Date(), scenarioId = getDefaultDemoScenarioId()) {
  const baselineScenarioId = getDefaultDemoScenarioId();
  if (scenarioId === baselineScenarioId) return null;
  const baselineScenario = buildDemoScenario(referenceDate, baselineScenarioId);
  return createPlanBaseline({
    profile: baselineScenario.financialConfig?.onboardingProfile,
    financialConfig: baselineScenario.financialConfig,
    cards: baselineScenario.cards,
    renewals: baselineScenario.renewals,
  }, baselineScenario.today.toISOString());
}
