// Initial Plaid sync scheduler used by Link success flows.

import { log } from "../logger.js";
import { fetchBalancesAndLiabilities } from "./syncBalances.js";
import { forceBackendSync } from "./syncBackend.js";

async function runInitialPlaidConnectionSync(connectionId) {
  const id = String(connectionId || "").trim();
  if (!id) return;
  try {
    const result = await forceBackendSync({ connectionId: id });
    if (!result?.success) {
      void log.info("plaid", "Initial Plaid sync queued but did not complete immediately", {
        connectionId: id,
        message: result?.message || "pending",
        throttled: Boolean(result?.throttled),
      });
      return;
    }
    await fetchBalancesAndLiabilities(id, { maxRetries: 0 }).catch(error => {
      void log.info("plaid", "Initial Plaid sync completed before cached status was readable", {
        connectionId: id,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  } catch (error) {
    void log.warn("plaid", "Initial Plaid background sync failed", {
      connectionId: id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function scheduleInitialPlaidConnectionSync(connectionId) {
  const id = String(connectionId || "").trim();
  if (!id) return;
  void runInitialPlaidConnectionSync(id);
}

