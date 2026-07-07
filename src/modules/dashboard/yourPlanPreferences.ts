import { db } from "../utils.js";

export const YOUR_PLAN_CARD_HIDDEN_KEY = "your-plan-card-hidden";
export const YOUR_PLAN_CARD_VISIBILITY_EVENT = "catalyst-your-plan-card-visibility";

export async function getYourPlanCardVisible(): Promise<boolean> {
  return (await db.get(YOUR_PLAN_CARD_HIDDEN_KEY)) !== true;
}

export async function setYourPlanCardVisible(visible: boolean): Promise<boolean> {
  const nextVisible = visible !== false;
  await db.set(YOUR_PLAN_CARD_HIDDEN_KEY, !nextVisible);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(YOUR_PLAN_CARD_VISIBILITY_EVENT, { detail: { visible: nextVisible } }));
  }
  return nextVisible;
}
