// A synthetic live observation that matches the pinned version-205 baseline exactly, built from
// the pinned inventory, so each test can change one thing. TEST data only; nothing here is
// evidence about live state.
import { WORKER_205_RECOVERY_BASELINE, loadRecoveryInventory } from "../worker-release-baseline-205.mjs";

export const PINNED = WORKER_205_RECOVERY_BASELINE.worker;

export function pinnedInventory() {
  const { inventory, problems } = loadRecoveryInventory();
  if (!inventory) throw new Error("pinned inventory failed to load: " + problems.join(", "));
  return inventory;
}

export function genuineDeployments() {
  return [
    { id: PINNED.originalDeploymentId, created_on: "2026-08-02T12:36:34.222464Z", source: "wrangler", strategy: "percentage",
      versions: [{ version_id: PINNED.versionId, percentage: 100 }] },
    { id: "c145b1d6-1fc5-4d18-89f6-acbbca8407da", created_on: "2026-08-21T14:13:25.103028Z", source: "wrangler", strategy: "percentage",
      versions: [{ version_id: "794ac77f-8a44-4b3a-a12b-042b68585706", percentage: 100 }] },
    { id: PINNED.activeDeploymentId, created_on: "2026-08-21T14:14:56.699394Z", source: "wrangler", strategy: "percentage",
      versions: [{ version_id: PINNED.versionId, percentage: 100 }] },
  ];
}

export function genuineVersion(inventory = pinnedInventory()) {
  return {
    id: PINNED.versionId,
    number: PINNED.versionNumber,
    metadata: { created_on: "2026-08-02T12:36:31.405972Z", source: "wrangler" },
    resources: {
      script: { etag: PINNED.etagObservation, handlers: [...PINNED.handlers], last_deployed_from: "wrangler" },
      script_runtime: { compatibility_date: PINNED.compatibilityDate, usage_model: "standard" },
      bindings: [
        ...Object.entries(inventory.plainValues).map(([name, text]) => ({ name, type: "plain_text", text })),
        ...inventory.bindingInventory.secretNames.map((name) => ({ name, type: "secret_text" })),
        ...inventory.bindingInventory.resources.map((resource) => ({ ...resource })),
      ],
    },
  };
}

export function genuineObservation(observedAt, inventory = pinnedInventory()) {
  return { deploymentsBefore: genuineDeployments(), version: genuineVersion(inventory), deploymentsAfter: genuineDeployments(), observedAt };
}
