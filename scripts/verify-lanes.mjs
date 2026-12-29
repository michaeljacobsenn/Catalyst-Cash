// The single authoritative definition of what each verification lane runs.
//
// package.json scripts and .github/workflows/verify.yml both drive the lanes
// through scripts/run-verify-lane.mjs, so neither can silently drift from the
// other: there is exactly one list per lane, here.

export const VERIFY_LANES = Object.freeze({
  code: Object.freeze({
    id: "code",
    title: "Code verification",
    description:
      "Everything that proves the application code itself is sound, independent of catalog truth.",
    steps: Object.freeze([
      "hygiene:duplicates",
      "lint",
      "quality:scorecard:check",
      "prompts:check",
      "doctrine:check",
      "typecheck",
      "perf:check",
      "test:unit",
      "test:e2e:smoke",
      "test:e2e:critical",
    ]),
  }),
  "catalog-release": Object.freeze({
    id: "catalog-release",
    title: "Catalog and release verification",
    description:
      "Catalog truth, evidence, receipts, census, floors, control bindings, and receipt intake.",
    steps: Object.freeze([
      "catalog:rewards:sync:check",
      "rewards:catalog:check",
      "rewards:catalog:coverage",
      "catalog:rewards-evidence:check",
      "catalog:rewards-evidence:receipt:check",
      "catalog:welcome-bonuses:check",
      "catalog:negotiation-templates:check",
      "catalog:cancellation-links:sync:check",
      "catalog:cancellation-links:check",
      "catalog:semantic-registry:check",
      "catalog:sources:check",
      "catalog:published-claims:check",
      "catalog:surfaces:check",
      "catalog:census:migration:check",
      "catalog:surfaces:floors:check",
      "card-art:integrity",
      "brand-assets:integrity",
      "catalog:records:check",
      "catalog:record-evidence:check",
      "catalog:control:bindings:check",
      "catalog:published-receipts:intake:check",
    ]),
  }),
  "catalog-integration": Object.freeze({
    id: "catalog-integration",
    title: "Catalog integration verification",
    description: "All catalog structural and data integrity gates; publication eligibility is checked separately.",
    steps: Object.freeze([
      "catalog:rewards:sync:check",
      "rewards:catalog:check",
      "catalog:welcome-bonuses:check",
      "catalog:negotiation-templates:check",
      "catalog:cancellation-links:sync:check",
      "catalog:cancellation-links:check",
      "catalog:semantic-registry:check",
      "catalog:sources:check",
      "catalog:surfaces:check",
      "catalog:census:migration:check",
      "catalog:surfaces:floors:check",
      "card-art:integrity",
      "brand-assets:integrity",
      "catalog:records:check",
      "catalog:record-evidence:check",
      "catalog:control:bindings:check",
      "catalog:published-receipts:intake:check",
    ]),
  }),
  // The Worker ships code and contracts, not catalog data: its release must prove
  // that the control bindings, census units, inventory floors and receipt intake
  // it depends on are coherent, and nothing else. Catalog-truth currentness
  // belongs to the destinations that publish catalog data, and gating a Worker
  // deploy on it creates a deadlock when only the deployed Worker can restore
  // that currentness. Every step here is also in catalog-release, so the site
  // destination keeps the complete set.
  "worker-release": Object.freeze({
    id: "worker-release",
    title: "Worker release verification",
    description:
      "Structural release guardrails a Worker deploy depends on, without catalog-truth currentness assertions.",
    steps: Object.freeze([
      "catalog:surfaces:check",
      "catalog:census:migration:check",
      "catalog:surfaces:floors:check",
      "catalog:control:bindings:check",
      "catalog:published-receipts:intake:check",
    ]),
  }),
});

export const VERIFY_LANE_IDS = Object.freeze(Object.keys(VERIFY_LANES));

// Hosted CI runs the code lane on several machines at once. The parts name only
// what is split off; everything else stays in "checks", so a new lane step can
// never belong to no part.
const CODE_UNIT_STEPS = Object.freeze(["test:unit"]);
export const CODE_LANE_PARTS = Object.freeze({
  checks: Object.freeze(VERIFY_LANES.code.steps.filter((step) => !CODE_UNIT_STEPS.includes(step))),
  unit: CODE_UNIT_STEPS,
});

export function verifyLane(laneId) {
  if (!Object.hasOwn(VERIFY_LANES, laneId)) {
    throw new Error(`Unknown verification lane: ${laneId}. Known lanes: ${VERIFY_LANE_IDS.join(", ")}`);
  }
  return VERIFY_LANES[laneId];
}
