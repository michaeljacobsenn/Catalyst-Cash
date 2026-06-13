import { syncServerPlaidItemInventory } from "./inventory.js";
import { scheduleInitialPlaidConnectionSync } from "./syncInitial.js";

export const defaultPlaidLinkRuntime = {
  syncServerPlaidItemInventory,
  scheduleInitialPlaidConnectionSync,
};
