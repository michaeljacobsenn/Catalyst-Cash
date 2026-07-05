import type { UserIntentId } from "../../types/index.js";
import { INTENT_ORDER, INTENTS, type WizardModuleId } from "./intents.js";

export function getFullSetupIntents(maxIntents = 4): UserIntentId[] {
  const targetModules = new Set<WizardModuleId>();
  for (const definition of Object.values(INTENTS)) {
    for (const moduleId of definition.modules) targetModules.add(moduleId);
  }

  const covered = new Set<WizardModuleId>();
  const chosen: UserIntentId[] = [];
  const candidates = INTENT_ORDER
    .filter((intent) => intent !== "explore" && INTENTS[intent].modules.length > 0)
    .sort((left, right) => {
      const moduleDelta = INTENTS[right].modules.length - INTENTS[left].modules.length;
      return moduleDelta || INTENT_ORDER.indexOf(left) - INTENT_ORDER.indexOf(right);
    });

  for (const intent of candidates) {
    if (chosen.length >= maxIntents) break;
    const addsNewModule = INTENTS[intent].modules.some((moduleId) => !covered.has(moduleId));
    if (!addsNewModule) continue;
    chosen.push(intent);
    for (const moduleId of INTENTS[intent].modules) covered.add(moduleId);
    if (covered.size === targetModules.size) break;
  }

  return chosen;
}

export const FULL_SETUP_INTENTS = getFullSetupIntents();
