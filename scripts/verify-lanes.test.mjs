import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { VERIFY_LANES, VERIFY_LANE_IDS, verifyLane } from "./verify-lanes.mjs";
import { classifyChangedPaths } from "./verify-scope.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const VERIFY_WORKFLOW = fs.readFileSync(path.join(ROOT, ".github/workflows/verify.yml"), "utf8");
const DEPLOY_WORKFLOW = fs.readFileSync(path.join(ROOT, ".github/workflows/deploy.yml"), "utf8");

// Every gate the single pre-split `verify` script ran. No lane split may quietly
// drop one of these.
const LEGACY_VERIFY_STEPS = [
  "hygiene:duplicates", "lint", "prompts:check",
  "catalog:rewards:sync:check", "rewards:catalog:check", "rewards:catalog:coverage",
  "catalog:rewards-evidence:check", "catalog:rewards-evidence:receipt:check",
  "catalog:welcome-bonuses:check", "catalog:negotiation-templates:check",
  "catalog:cancellation-links:sync:check", "catalog:semantic-registry:check",
  "catalog:sources:check", "catalog:cancellation-links:check",
  "catalog:published-claims:check", "catalog:surfaces:check",
  "catalog:surfaces:floors:check", "catalog:records:check",
  "catalog:record-evidence:check", "catalog:control:bindings:check",
  "typecheck", "perf:check", "test:unit", "test:e2e:smoke", "test:e2e:critical",
];

function allLaneSteps() {
  return VERIFY_LANE_IDS.flatMap((id) => verifyLane(id).steps);
}

describe("verification lanes", () => {
  it("defines exactly the code and catalog-release lanes", () => {
    expect(VERIFY_LANE_IDS).toEqual(["code", "catalog-release"]);
  });

  it("resolves every lane step to a real npm script", () => {
    for (const step of allLaneSteps()) expect(PACKAGE.scripts).toHaveProperty(step);
  });

  it("keeps the lanes disjoint", () => {
    const code = new Set(VERIFY_LANES.code.steps);
    const overlap = VERIFY_LANES["catalog-release"].steps.filter((step) => code.has(step));
    expect(overlap).toEqual([]);
  });

  it("lists no step twice within a lane", () => {
    for (const id of VERIFY_LANE_IDS) {
      const steps = verifyLane(id).steps;
      expect(new Set(steps).size).toBe(steps.length);
    }
  });

  it("still covers every gate the pre-split verify ran", () => {
    const covered = new Set(allLaneSteps());
    expect(LEGACY_VERIFY_STEPS.filter((step) => !covered.has(step))).toEqual([]);
  });

  it("adds the census migration and receipt intake gates to the release lane", () => {
    expect(VERIFY_LANES["catalog-release"].steps).toEqual(expect.arrayContaining([
      "catalog:census:migration:check",
      "catalog:published-receipts:intake:check",
    ]));
  });

  it("rejects an unknown lane", () => {
    expect(() => verifyLane("release")).toThrow(/Unknown verification lane/);
  });

  it("runs both lanes from the top-level verify script", () => {
    expect(PACKAGE.scripts.verify).toBe("npm run verify:code && npm run verify:catalog-release");
  });
});

describe("verify workflow cannot drift from the lane definition", () => {
  it("drives the lanes through npm rather than restating their steps", () => {
    expect(VERIFY_WORKFLOW).toContain("npm run verify:code");
    expect(VERIFY_WORKFLOW).toContain("npm run verify:catalog-release");
    // The workflow must not enumerate individual catalog gates itself; that is
    // exactly the drift the single definition exists to prevent.
    for (const step of VERIFY_LANES["catalog-release"].steps) {
      expect(VERIFY_WORKFLOW).not.toContain(`npm run ${step}`);
    }
  });

  it("derives scope from an immutable base commit, not a label or actor", () => {
    expect(VERIFY_WORKFLOW).toContain("scripts/verify-scope.mjs --base=");
    expect(VERIFY_WORKFLOW).toContain("github.event.pull_request.base.sha");
    expect(VERIFY_WORKFLOW).not.toMatch(/github\.event\.pull_request\.labels/);
    expect(VERIFY_WORKFLOW).not.toMatch(/github\.actor/);
  });

  it("checks out full history so the base is resolvable", () => {
    expect(VERIFY_WORKFLOW).toContain("fetch-depth: 0");
  });
});

describe("change scope classification", () => {
  it("treats a pure application code change as code-only", () => {
    const result = classifyChangedPaths([
      "src/modules/tabs/BudgetTab.tsx",
      "src/modules/utils.js",
      "src/modules/tabs/budget/state.ts",
    ]);
    expect(result.catalogReleaseBlocking).toBe(false);
    expect(result.triggeringPaths).toEqual([]);
  });

  it.each([
    ["catalog/stale-table-registry.json"],
    ["catalog/census-role-migration-v21.1.json"],
    ["scripts/catalog-surface-census.mjs"],
    ["worker/src/routes/catalogRoutes.js"],
    ["shared/otaDataSections.js"],
    ["public/data/catalog.json"],
    ["site/data/catalog.json"],
    ["package.json"],
    [".github/workflows/deploy.yml"],
    ["src/modules/somethingEvidence.ts"],
    ["src/modules/receiptIntake.ts"],
    ["src/modules/censusHelper.ts"],
    ["src/modules/signingReadiness.ts"],
    ["src/modules/controlBindings.ts"],
    ["src/modules/migrationRunner.ts"],
  ])("treats %s as catalog-release blocking", (changedPath) => {
    expect(classifyChangedPaths([changedPath]).catalogReleaseBlocking).toBe(true);
  });

  it("blocks when any single path in an otherwise unrelated change qualifies", () => {
    const result = classifyChangedPaths([
      "src/modules/tabs/BudgetTab.tsx",
      "catalog/surface-contract.json",
    ]);
    expect(result.catalogReleaseBlocking).toBe(true);
    expect(result.triggeringPaths).toEqual(["catalog/surface-contract.json"]);
  });
});

describe("deployment consumes only a verified commit", () => {
  it("triggers on a completed Verify run rather than a push", () => {
    expect(DEPLOY_WORKFLOW).toContain("workflow_run:");
    expect(DEPLOY_WORKFLOW).toContain('workflows: ["Verify"]');
    expect(DEPLOY_WORKFLOW).not.toMatch(/^on:\s*\n\s*push:/m);
  });

  it("requires the verify run to have succeeded on a push to main", () => {
    expect(DEPLOY_WORKFLOW).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(DEPLOY_WORKFLOW).toContain("github.event.workflow_run.event == 'push'");
    expect(DEPLOY_WORKFLOW).toContain("github.event.workflow_run.head_branch == 'main'");
  });

  it("checks out the exact verified SHA, never a moving branch ref", () => {
    expect(DEPLOY_WORKFLOW).toContain("ref: ${{ github.event.workflow_run.head_sha }}");
    expect(DEPLOY_WORKFLOW).not.toMatch(/ref:\s*(?:main|refs\/heads\/main)\s*$/m);
  });

  it("re-confirms the checked out commit and its presence on main before publishing", () => {
    expect(DEPLOY_WORKFLOW).toContain('if [ "$ACTUAL" != "$VERIFIED_SHA" ]');
    expect(DEPLOY_WORKFLOW).toContain('git merge-base --is-ancestor "$VERIFIED_SHA" origin/main');
  });

  it("serialises deployments so an older verified run cannot overwrite a newer one", () => {
    expect(DEPLOY_WORKFLOW).toContain("group: deploy-pages");
    expect(DEPLOY_WORKFLOW).toContain("cancel-in-progress: false");
  });

  it("refuses a verified commit older than the one already published", () => {
    expect(DEPLOY_WORKFLOW).toContain("origin/gh-pages");
    expect(DEPLOY_WORKFLOW).toContain('git merge-base --is-ancestor "$VERIFIED_SHA" "$PREVIOUS"');
    expect(DEPLOY_WORKFLOW).toContain("is older than the deployed");
  });

  it("records the deployed SHA so the next run can order itself against it", () => {
    expect(DEPLOY_WORKFLOW).toContain(
      'commit_message: "Deploy verified ${{ github.event.workflow_run.head_sha }}"',
    );
  });
});
