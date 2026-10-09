// Accounted cancellation/issuer research for the explicitly approved catalog refresh.
// This pins the canonical ledger and serial pacing; callers cannot choose another authority.
import https from "node:https";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { installAcquisitionAccounting, readAcquisitionLedger } from "./acquisition-grant-ledger.mjs";
import { CATALOG_REFRESH_GRANT_ID, currentRewardsAcquisitionGrant } from "./catalog-refresh-grant-policy.mjs";

if (currentRewardsAcquisitionGrant(APPROVED_ACQUISITION_LEDGER) !== CATALOG_REFRESH_GRANT_ID) {
  throw Object.assign(new Error("approved catalog source-refresh grant is not active"), { code: "ACQUISITION_REFRESH_GRANT_INACTIVE" });
}
installAcquisitionAccounting({ ledgerPath: APPROVED_ACQUISITION_LEDGER, campaign: "approved-catalog-refresh-20261004" });
const countedFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  const records = readAcquisitionLedger(APPROVED_ACQUISITION_LEDGER).records.filter(row => row.type === "START");
  const last = Date.parse(records.at(-1)?.at);
  const wait = Math.max(0, 500 - (Date.now() - last));
  if (Number.isFinite(wait) && wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  return countedFetch(...args);
};

// The cancellation audit uses pinned https.request, so pace that synchronous entry
// too. The existing locked policy remains the final refusal boundary.
const countedRequest = https.request;
https.request = function pacedPinnedRequest(...args) {
  const records = readAcquisitionLedger(APPROVED_ACQUISITION_LEDGER).records.filter(row => row.type === "START");
  const last = Date.parse(records.at(-1)?.at);
  const delay = Math.max(0, 510 - (Date.now() - last));
  if (Number.isFinite(delay) && delay > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
  return countedRequest.apply(this, args);
};
