// Reporter association only. Signed admission and bearer authentication remain separate boundaries.
import { CURRENT_REWARDS_RECORD_INVENTORY, resolveRewardsInventoryDescriptor } from "./rewardsRecordInventoryContracts.js";
import { isExactA6PilotScope } from "./a6PilotScopes.js";
import { hashCatalogValueSync } from "./catalogValueHash.js";
const HASH = /^[a-f0-9]{64}$/u;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;
const keys = ["recordInventory", "manifestDigest", "appSnapshotCommit", "selectionHash",
  "authorityId", "authorityEpoch", "authorityHash", "cohortHash"];
export function validCurrentScopedInventoryBinding(binding, context) {
  try {
    return binding && Object.keys(binding).sort().join("|") === [...keys].sort().join("|")
      && resolveRewardsInventoryDescriptor(binding.recordInventory) === CURRENT_REWARDS_RECORD_INVENTORY
      && ["manifestDigest", "selectionHash", "authorityHash", "cohortHash"].every(key => HASH.test(binding[key] || ""))
      && /^[a-f0-9]{40}$/u.test(binding.appSnapshotCommit || "")
      && TOKEN.test(binding.authorityId || "") && Number.isSafeInteger(binding.authorityEpoch) && binding.authorityEpoch > 0
      && isExactA6PilotScope("EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", context.cohort)
      && binding.cohortHash === hashCatalogValueSync([...context.cohort].sort())
      && binding.authorityId === context.authorityId && binding.authorityEpoch === context.authorityEpoch
      && binding.selectionHash === context.selectionHash && binding.cohortHash === context.cohortHash
      && binding.authorityHash === context.authorityHash
      && (context.assignmentIdentity === undefined || context.assignmentIdentity === hashCatalogValueSync([
        binding.authorityId, binding.authorityEpoch, binding.selectionHash, binding.cohortHash]))
      && binding.manifestDigest === context.manifestDigest && binding.appSnapshotCommit === context.appSnapshotCommit;
  } catch { return false; }
}
export function sameScopedInventoryBinding(left, right) {
  return hashCatalogValueSync(left) === hashCatalogValueSync(right);
}
