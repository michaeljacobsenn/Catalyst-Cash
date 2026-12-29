import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { shardPhases, SIGNED_DAY_CASES } from "./qualify-freshness-plan.mjs";
import { GATES } from "./verify-gate.mjs";
import { CODE_LANE_PARTS, VERIFY_LANES, VERIFY_LANE_IDS, verifyLane } from "./verify-lanes.mjs";
import { KERNEL_SHARD_COUNT, UNIT_SHARD_COUNT } from "./verify-shards.mjs";
import { classifyChangedPaths } from "./verify-scope.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const VERIFY_WORKFLOW = fs.readFileSync(path.join(ROOT, ".github/workflows/verify.yml"), "utf8");
const DEPLOY_WORKFLOW = fs.readFileSync(path.join(ROOT, ".github/workflows/deploy.yml"), "utf8");

// The scope step branches on the event, so the two wirings are sliced apart and
// asserted independently; a check against the whole file cannot tell which
// branch satisfied it.
const SCOPE_STEP = VERIFY_WORKFLOW.slice(
  VERIFY_WORKFLOW.indexOf("- name: Resolve the verification base"),
  VERIFY_WORKFLOW.indexOf("- name: Code verification"),
);
const CODE_VERIFICATION_STEP = VERIFY_WORKFLOW.slice(
  VERIFY_WORKFLOW.indexOf("- name: Code verification"),
  VERIFY_WORKFLOW.indexOf("- name: Upload Playwright failure artifacts"),
);
const SCOPE_ELSE_INDEX = SCOPE_STEP.indexOf("\n          else\n");
const PR_WIRING = SCOPE_STEP.slice(0, SCOPE_ELSE_INDEX);
const PUSH_WIRING = SCOPE_STEP.slice(SCOPE_ELSE_INDEX);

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
  it("defines the code, catalog-release, catalog-integration and worker-release lanes", () => {
    expect(VERIFY_LANE_IDS).toEqual(["code", "catalog-release", "catalog-integration", "worker-release"]);
  });

  it("resolves every lane step to a real npm script", () => {
    for (const step of allLaneSteps()) expect(PACKAGE.scripts).toHaveProperty(step);
  });

  it("keeps the code lane disjoint from both release lanes", () => {
    const code = new Set(VERIFY_LANES.code.steps);
    for (const lane of ["catalog-release", "catalog-integration", "worker-release"]) {
      expect(VERIFY_LANES[lane].steps.filter((step) => code.has(step))).toEqual([]);
    }
  });

  // The Worker ships no catalog data. Its release lane is the structural subset
  // of catalog-release: every step is also in catalog-release (so the site loses
  // nothing), and no step asserts catalog-record currentness, because only a
  // cycle through the deployed Worker can restore that currentness.
  it("scopes worker-release to the structural subset of catalog-release", () => {
    expect(VERIFY_LANES["worker-release"].steps).toEqual([
      "catalog:surfaces:check",
      "catalog:census:migration:check",
      "catalog:surfaces:floors:check",
      "catalog:control:bindings:check",
      "catalog:published-receipts:intake:check",
    ]);
    const release = new Set(VERIFY_LANES["catalog-release"].steps);
    for (const step of VERIFY_LANES["worker-release"].steps) expect(release.has(step)).toBe(true);
    // Excluded on purpose: the currentness gates (coverage, evidence SLA, receipt,
    // cancellation-link freshness, semantic-registry currentness, published-claim
    // expiry) and the catalog-data gates over records, record evidence and
    // sources, which verify data the Worker deployable does not ship.
    for (const catalogDataGate of [
      "rewards:catalog:coverage", "catalog:rewards-evidence:check", "catalog:rewards-evidence:receipt:check",
      "catalog:cancellation-links:check", "catalog:semantic-registry:check", "catalog:published-claims:check",
      "catalog:records:check", "catalog:record-evidence:check", "catalog:sources:check",
    ]) {
      expect(VERIFY_LANES["worker-release"].steps).not.toContain(catalogDataGate);
    }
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

  it("runs both CI lanes from the top-level verify script", () => {
    expect(PACKAGE.scripts.verify).toBe("npm run verify:code && npm run verify:catalog-release");
  });

  it("exposes the worker-release lane through npm for the Worker attestation", () => {
    expect(PACKAGE.scripts["verify:worker-release"]).toBe("node scripts/run-verify-lane.mjs worker-release");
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

  it("runs the governed bounded qualification with prepared exact-root inputs", () => {
    expect(PACKAGE.scripts["test:bounded-governed"]).toBe(
      "node scripts/run-bounded-governed-tests.mjs",
    );
    expect(fs.readFileSync(path.join(ROOT, "scripts/qualify-governed-ci.mjs"), "utf8"))
      .toContain('spawn("npm", ["run", "test:bounded-governed"]');
    expect(VERIFY_WORKFLOW).toContain(
      "OPTION_B_CANDIDATE_ROOT: ${{ runner.temp }}/freshness-input/candidate/runtime",
    );
    expect(VERIFY_WORKFLOW).toContain(
      "OPTION_B_PRIOR_RUNTIME: ${{ runner.temp }}/freshness-input/base",
    );
    expect(VERIFY_WORKFLOW).toContain(
      "OPTION_B_MANIFEST: ${{ github.workspace }}/catalog/option-b-pilot-manifest.json",
    );
  });

  // The pull_request and push events resolve their base by different means, so
  // they are asserted separately. A single "the workflow mentions --base=" check
  // kept passing after the pull_request branch stopped using the declared base
  // at all, which is exactly the drift that let a stacked base hide a release.
  it("resolves a pull request against the release root, never the base it declares", () => {
    // origin/main must be on disk before a merge base can be computed against it;
    // without the fetch the release ref is unresolvable and verify-scope exits 1.
    expect(PR_WIRING).toContain("git fetch --no-tags --no-recurse-submodules origin main");
    expect(PR_WIRING).toContain("--release-root");
    expect(PR_WIRING).toContain("--release-ref=origin/main");
    // The head is the immutable pushed SHA, not a branch ref that could move
    // between the checkout and the classification.
    expect(PR_WIRING).toContain('--head="${{ github.event.pull_request.head.sha }}"');
    // The declared base is carried only as --pr-base, which verify-scope reports
    // for diagnosis and never classifies against.
    expect(PR_WIRING).toContain('--pr-base="${{ github.event.pull_request.base.sha }}"');
    expect(PR_WIRING).not.toMatch(/--base=/);
    expect(PR_WIRING).not.toMatch(/--release-ref=\$\{\{/);
  });

  it("resolves a push against the immutable pre-push commit", () => {
    expect(PUSH_WIRING).toContain('--base="${{ github.event.before }}"');
    expect(PUSH_WIRING).not.toContain("--release-root");
    expect(PUSH_WIRING).not.toContain("pull_request");
  });

  it("never re-scopes from metadata the change itself controls", () => {
    expect(VERIFY_WORKFLOW).not.toMatch(/github\.event\.pull_request\.labels/);
    expect(VERIFY_WORKFLOW).not.toMatch(/github\.actor/);
    expect(VERIFY_WORKFLOW).not.toMatch(/github\.head_ref/);
  });

  it("publishes the resolved base and hands that exact value to the scorecard", () => {
    expect(SCOPE_STEP).toContain("id: scope");
    expect(SCOPE_STEP).toContain("--github-output");
    // The size rule must measure the base the scope step actually resolved, not
    // the PR's declared base branch that GITHUB_BASE_REF would otherwise supply.
    expect(CODE_VERIFICATION_STEP).toContain("SCORECARD_BASE_REF: ${{ steps.scope.outputs.verification_base }}");
    expect(CODE_VERIFICATION_STEP).toContain("run: npm run verify:code");
    expect(VERIFY_WORKFLOW).not.toContain("SCORECARD_BASE_REF: ${{ github.event.pull_request.base.sha }}");
  });

  it("checks out full history so the base is resolvable", () => {
    expect(VERIFY_WORKFLOW).toContain("fetch-depth: 0");
  });

  it("runs the verification job with a read-only token", () => {
    expect(VERIFY_WORKFLOW).toMatch(/permissions:\s*\n\s*contents:\s*read/);
  });

  it("pins the supported browser image and a finite ceiling for complete hosted verification", () => {
    for (const [job, minutes] of [["verify-checks", 60], ["verify-unit", 60], ["verify", 15]]) {
      expect(workflowJob(job)).toMatch(/^ {4}runs-on: ubuntu-24\.04$/m);
      expect(workflowJob(job)).toMatch(new RegExp(`^ {4}timeout-minutes: ${minutes}$`, "m"));
    }
  });
});

// Integration and publication remain separately strict after explicit policy approval.
function workflowJob(jobId) {
  const marker = "\n  " + jobId + ":\n";
  const start = VERIFY_WORKFLOW.indexOf(marker);
  if (start < 0) throw new Error("Workflow job missing: " + jobId);
  const tail = VERIFY_WORKFLOW.slice(start + marker.length);
  const next = tail.search(/^ {2}[A-Za-z0-9_-]+:\s*$/m);
  return next < 0 ? tail : tail.slice(0, next);
}

// The whole workflow without comments: everything before the jobs, then each
// job's settings and steps. Nothing is left out, so any other shell, default,
// condition, container, unnamed step or trailing key makes it differ.
function parseWorkflow(source) {
  // After a trailing backslash a comment or blank line cuts the command short, so it stays.
  const text = source.split("\n").filter((line, index, all) => all[index - 1]?.endsWith("\\")
    || (line.trim() && !line.trim().startsWith("#"))).join("\n");
  const [preamble, jobs, ...rest] = text.split(/^jobs:$/m);
  return { preamble: preamble.trim(), rest, jobs: jobs.split(/\n {2}(?=\S)/).slice(1).map((job) => {
    const [settings, steps, ...more] = job.split(/\n {4}steps:(?=\n)/);
    const [name, ...lines] = settings.split("\n");
    const [before, ...items] = steps.split(/\n {6}- /);
    return { name, settings: lines.map((line) => line.slice(4)).join("\n"), extra: [before, ...more].filter(Boolean),
      steps: items.map((item) => {
        const [first, ...body] = item.split("\n");
        return [first.replace(/^name: /, ""), body.map((line) => line.replace(/^ {8}/, "")).join("\n")];
      }) };
  }) };
}

const CHECKOUT = "uses: actions/checkout@df4cb1c069e1874edd31b4311f1884172cec0e10 # v6";
const NODE = "uses: actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 # v6\nwith:\n  node-version: 24";
const UPLOAD = "uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f # v6\nwith:\n";
const INSTALL = ["Install dependencies", "run: npm ci"];
const PREPARE = [
  ["Checkout", `${CHECKOUT}\nwith:\n  fetch-depth: 0`],
  ["Setup Node", `${NODE}\n  cache: npm`],
  INSTALL,
  ["Install pinned offline secret scanner", "run: bash scripts/install-ci-trestle.sh"],
  ["Prepare manifest-bound test runtime", [
    "run: |",
    '  node scripts/freshness-runtime-input.mjs prepare "$RUNNER_TEMP/freshness-input"',
    `  printf 'CC_QUALIFIED_RUNTIME=%s\\nCC_WATCHER_RUNTIME=%s\\n' "$RUNNER_TEMP/freshness-input/candidate/runtime" "$RUNNER_TEMP/freshness-input/candidate/runtime" >> "$GITHUB_ENV"`,
  ].join("\n")],
];
const RESOLVE_BASE = ["Resolve the verification base", `id: scope
run: |
  set -euo pipefail
  if [ "\${{ github.event_name }}" = "pull_request" ]; then
    git fetch --no-tags --no-recurse-submodules origin main
    node scripts/verify-scope.mjs \\
      --release-root \\
      --release-ref=origin/main \\
      --pr-base="\${{ github.event.pull_request.base.sha }}" \\
      --head="\${{ github.event.pull_request.head.sha }}" \\
      --github-output
  else
    node scripts/verify-scope.mjs --base="\${{ github.event.before }}" --github-output
  fi`];
const BASE_ENV = "env:\n  SCORECARD_BASE_REF: ${{ steps.scope.outputs.verification_base }}\n";
const LINUX_BROWSER = ["Install Playwright Chromium", "run: node ./node_modules/playwright/cli.js install --with-deps chromium"];
const receipts = (name) => ["Upload receipts",
  `${UPLOAD}  name: ${name}\n  path: \${{ runner.temp }}/receipt-*.json\n  if-no-files-found: error\n  overwrite: true`];
const gate = (name, pattern) => [
  ["Download receipts", `uses: actions/download-artifact@3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c # v8.0.1\nwith:\n  pattern: ${pattern}\n  path: \${{ runner.temp }}/receipts`],
  ["Require every part", `env:\n  NEEDS_JSON: \${{ toJSON(needs) }}\nrun: node scripts/verify-gate.mjs ${name} --receipts="$RUNNER_TEMP/receipts"`],
];
const REQUIRED_STEPS = {
  "verify-checks": [...PREPARE,
    ["Dependency audit", 'run: node scripts/ci-dependency-audit.mjs --receipt="$RUNNER_TEMP/receipt-audit.json"'],
    RESOLVE_BASE,
    ["Structural integration verification", 'run: npm run verify:catalog-integration -- --receipt="$RUNNER_TEMP/receipt-catalog-integration.json"'],
    LINUX_BROWSER,
    ["Code verification", `${BASE_ENV}run: npm run verify:code -- --part=checks --receipt="$RUNNER_TEMP/receipt-code-checks.json"`],
    ["Upload Playwright failure artifacts", `if: failure()\n${UPLOAD}  name: playwright-failure-artifacts\n  path: |\n    playwright-report/\n    test-results/\n  if-no-files-found: ignore`],
    receipts("verify-receipt-checks")],
  "verify-unit": [...PREPARE, RESOLVE_BASE, LINUX_BROWSER,
    ["Unit test shard", `${BASE_ENV}run: npm run test:unit -- --ci-shard=\${{ matrix.shard }}/6 --receipt="$RUNNER_TEMP/receipt-unit-\${{ matrix.shard }}.json"`],
    receipts("verify-receipt-unit-${{ matrix.shard }}")],
  verify: [["Checkout", CHECKOUT], ["Setup Node", `${NODE}\n  cache: npm`], INSTALL, ...gate("verify", "verify-receipt-*")],
  "kernel-governed": [...PREPARE,
    ["Qualify governed bounded selection", `env:
  OPTION_B_CANDIDATE_ROOT: \${{ runner.temp }}/freshness-input/candidate/runtime
  OPTION_B_PRIOR_RUNTIME: \${{ runner.temp }}/freshness-input/base
  OPTION_B_MANIFEST: \${{ github.workspace }}/catalog/option-b-pilot-manifest.json
run: |
  export OPTION_B_EXACT_SOURCE_COMMIT="$(git rev-parse HEAD)"
  export OPTION_B_EXACT_APPLICATION_COMMIT="$OPTION_B_EXACT_SOURCE_COMMIT"
  node scripts/qualify-governed-ci.mjs --receipt="$RUNNER_TEMP/receipt-governed.json"`],
    receipts("kernel-receipt-governed")],
  "kernel-denied": [...PREPARE,
    ["Install Chromium for native HTML proofs", "run: node ./node_modules/playwright/cli.js install chromium"],
    ["Qualify freshness under kernel network denial", 'run: node scripts/qualify-freshness-ci.mjs --ci-shard=${{ matrix.shard }}/2 --receipt="$RUNNER_TEMP/receipt-kernel-${{ matrix.shard }}.json"'],
    receipts("kernel-receipt-${{ matrix.shard }}")],
  "freshness-kernel-qualification": [["Checkout", CHECKOUT], ["Setup Node", NODE], ...gate("freshness-kernel-qualification", "kernel-receipt-*")],
  "catalog-release-readiness": [...PREPARE.filter(([name]) => !name.includes("secret scanner")),
    ["Catalog publication readiness", "run: npm run verify:catalog-release"]],
};

const PREAMBLE = `name: Verify
on:
  pull_request:
  push:
    branches:
      - main
permissions:
  contents: read
concurrency:
  group: \${{ github.workflow }}-\${{ github.event_name }}-\${{ github.event.pull_request.number || github.run_id }}
  cancel-in-progress: true`;
const matrix = (shards) => `strategy:\n  fail-fast: false\n  matrix:\n    shard: [${shards}]`;
const PROTOTYPE = "env:\n  CC_V6_REJECTED_PROTOTYPE: ${{ github.workspace }}/scripts/fixtures/rewards-v6-historical/rejected-prototype.json";
const REQUIRED_SETTINGS = {
  "verify-checks": "runs-on: ubuntu-24.04\ntimeout-minutes: 60",
  "verify-unit": `runs-on: ubuntu-24.04\ntimeout-minutes: 60\n${matrix("1, 2, 3, 4, 5, 6")}`,
  verify: "needs: [verify-checks, verify-unit]\nif: always()\nruns-on: ubuntu-24.04\ntimeout-minutes: 15",
  "kernel-governed": `${PROTOTYPE}\nruns-on: macos-15\ntimeout-minutes: 50`,
  "kernel-denied": `${PROTOTYPE}\nruns-on: macos-15\ntimeout-minutes: 50\n${matrix("1, 2")}`,
  "freshness-kernel-qualification": "needs: [kernel-governed, kernel-denied]\nif: always()\nruns-on: ubuntu-24.04\ntimeout-minutes: 10",
  "catalog-release-readiness": "runs-on: ubuntu-latest\ntimeout-minutes: 30",
};
const REQUIRED_WORKFLOW = { preamble: PREAMBLE, rest: [], jobs: Object.entries(REQUIRED_SETTINGS).map(([name, settings]) =>
  ({ name: `${name}:`, settings, extra: [], steps: REQUIRED_STEPS[name] })) };

describe("strict integration and catalog publication jobs", () => {
  it("requires the complete code and seventeen catalog integration gates in verify", () => {
    const integration = workflowJob("verify-checks");
    expect(integration).toContain('run: npm run verify:code -- --part=checks --receipt="$RUNNER_TEMP/receipt-code-checks.json"\n');
    expect(integration).toContain('run: npm run verify:catalog-integration -- --receipt="$RUNNER_TEMP/receipt-catalog-integration.json"\n');
    expect(VERIFY_LANES["catalog-integration"].steps).toEqual(["catalog:rewards:sync:check","rewards:catalog:check","catalog:welcome-bonuses:check","catalog:negotiation-templates:check","catalog:cancellation-links:sync:check","catalog:cancellation-links:check","catalog:semantic-registry:check","catalog:sources:check","catalog:surfaces:check","catalog:census:migration:check","catalog:surfaces:floors:check","card-art:integrity","brand-assets:integrity","catalog:records:check","catalog:record-evidence:check","catalog:control:bindings:check","catalog:published-receipts:intake:check"]);
    expect(PACKAGE.scripts["verify:catalog-integration"]).toBe("node scripts/run-verify-lane.mjs catalog-integration");
    expect(integration).not.toContain("--report-only");
    expect(integration).not.toContain("continue-on-error:");
    const structuralStart = integration.indexOf("- name: Structural integration verification");
    expect(structuralStart).toBeGreaterThanOrEqual(0);
    const structuralStep = integration.slice(structuralStart, integration.indexOf("- name: Upload Playwright failure artifacts"));
    expect(structuralStep).not.toMatch(/^\s*if:/m);
    expect(VERIFY_LANES["worker-release"].steps).toEqual([
      "catalog:surfaces:check", "catalog:census:migration:check",
      "catalog:surfaces:floors:check", "catalog:control:bindings:check",
      "catalog:published-receipts:intake:check",
    ]);
  });

  it("executes all twenty-one catalog gates strictly in the separate publication job", () => {
    const publication = workflowJob("catalog-release-readiness");
    expect(VERIFY_LANES["catalog-release"].steps).toHaveLength(21);
    expect(publication).toContain("run: npm run verify:catalog-release");
    expect(publication).not.toContain("--report-only");
    expect(publication).not.toContain("continue-on-error:");
    expect(publication).not.toMatch(/^\s*if:/m);
    expect(publication).not.toMatch(/^\s*needs:/m);
  });

  it("requires prepared runtime and complete history for publication checks", () => {
    const publication = workflowJob("catalog-release-readiness");
    expect(publication).toContain("fetch-depth: 0");
    expect(publication).toContain("run: npm ci");
    expect(publication).toContain('node scripts/freshness-runtime-input.mjs prepare "$RUNNER_TEMP/freshness-input"');
    expect(publication).toContain("node-version: 24");
  });

  it("never chooses the publication lane from branch, label or scope metadata", () => {
    const publication = workflowJob("catalog-release-readiness");
    expect(publication).not.toContain("github.ref");
    expect(publication).not.toContain("catalog_release_blocking");
    expect(publication).not.toContain("github.actor");
    expect(publication).not.toContain("pull_request.labels");
  });

  it("keeps the failed publication job inside Verify rather than a detached workflow", () => {
    expect(VERIFY_WORKFLOW).toMatch(/^name: Verify$/m);
    expect(VERIFY_WORKFLOW).toContain("\n  catalog-release-readiness:\n");
    expect(DEPLOY_WORKFLOW).toContain('workflows: ["Verify"]');
    expect(DEPLOY_WORKFLOW).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(DEPLOY_WORKFLOW).toContain("vars.ENABLE_VERIFIED_PAGES_DEPLOY == 'true'");
  });

  it("retains all required native qualification and prompt checks", () => {
    // The native steps themselves are pinned exactly below; the host-kernel proof
    // is a phase of every hosted shard and the gate requires its report.
    expect(shardPhases([])["host-boundary"]).toEqual(["scripts/runtime-patches/network-denial-launcher.test.mjs"]);
    const prompt = fs.readFileSync(path.join(ROOT, ".github/workflows/prompt-eval-smoke.yml"), "utf8");
    expect(prompt).toContain("prompt-eval-smoke:");
    expect(prompt).toContain("npm run prompts:check");
    expect(prompt).toContain("npm run doctrine:check");
    expect(prompt).not.toContain("\n    paths:");
  });

  it("splits the code lane into parts that add up to the whole lane", () => {
    expect(CODE_LANE_PARTS.unit).toEqual(["test:unit"]);
    expect([...CODE_LANE_PARTS.checks, ...CODE_LANE_PARTS.unit].sort()).toEqual([...VERIFY_LANES.code.steps].sort());
  });

  // GitHub counts a skipped required check as passed, so each required name must
  // belong to a gate that always runs and never tolerates an error.
  it.each(Object.entries(GATES))("makes %s a final gate that always runs", (gate, { needs }) => {
    const job = workflowJob(gate);
    expect(job).toContain(`\n    needs: [${needs.join(", ")}]\n`.slice(1));
    expect(job.match(/^\s*if:.*$/gm)).toEqual(["    if: always()"]);
    expect(job).toContain("NEEDS_JSON: ${{ toJSON(needs) }}");
    expect(job).toMatch(new RegExp(`run: node scripts/verify-gate\\.mjs ${gate} --receipts="\\$RUNNER_TEMP/receipts"\\n`));
    expect(job).not.toMatch(/^ {4}name:/m);
  });

  it("starts every part at once, unconditionally, and tolerates no error anywhere", () => {
    for (const part of Object.values(GATES).flatMap(({ needs }) => needs)) {
      const job = workflowJob(part);
      expect(job).not.toMatch(/^ {4}(?:if|needs|name):/m);
      expect((job.match(/^\s*if:.*$/gm) ?? []).map((line) => line.trim()))
        .toEqual(part === "verify-checks" ? ["if: failure()"] : []);
    }
    expect(VERIFY_WORKFLOW).not.toContain("continue-on-error");
    expect(VERIFY_WORKFLOW).not.toMatch(/^ {2,4}paths(?:-ignore)?:/m);
    expect(VERIFY_WORKFLOW.match(/permissions:/g)).toHaveLength(1);
    expect(VERIFY_WORKFLOW).not.toContain("secrets.");
  });

  it("is exactly the reviewed workflow, apart from comments", () => {
    expect(parseWorkflow(VERIFY_WORKFLOW)).toEqual(REQUIRED_WORKFLOW);
    for (const [name, { needs }] of Object.entries(GATES)) expect(Object.keys(REQUIRED_SETTINGS)).toEqual(expect.arrayContaining([name, ...needs]));
  });

  // Every change here once left all workflow assertions green, or could have.
  const inJob = (name, change) => (source) => source.replace(workflowJob(name), change(workflowJob(name)));
  const setting = (line) => (job) => job.replace("    steps:\n", `    ${line}\n    steps:\n`);
  const SHELL = "defaults: { run: { shell: 'bash -n {0}' } }";
  it.each([
    ["removes the dependency audit", inJob("verify-checks", (job) => job.replace(/ {6}- name: Dependency audit\n(?: {8}.*\n)+/, ""))],
    ["comments out the dependency audit", inJob("verify-checks", (job) => job.replace("run: node scripts/ci-dep", "run: true # node scripts/ci-dep"))],
    ["removes one job's base resolution", inJob("verify-unit", (job) => job.replace(/ {6}- name: Resolve the verification base\n(?: {8}.*\n)+/, ""))],
    ["removes one job's scorecard base", inJob("verify-unit", (job) => job.replace(/ {8}env:\n {10}SCORECARD_BASE_REF.*\n/, ""))],
    ["comments out the governed run", inJob("kernel-governed", (job) => job.replace("          node scripts/qualify-governed", "          # node scripts/qualify-governed"))],
    ["echoes the native run", inJob("kernel-denied", (job) => job.replace("run: node scripts/qualify", "run: echo node scripts/qualify"))],
    ["gives the verify gate a shell that only parses", inJob("verify", setting(SHELL))],
    ["gives the kernel gate a shell that only parses", inJob("freshness-kernel-qualification", setting(SHELL))],
    ["gives every job such a shell", (source) => source.replace("\njobs:\n", `\n${SHELL}\njobs:\n`)],
    ["does so after the last job", (source) => `${source}${SHELL}\n`],
    ["gives one step such a shell", inJob("verify", (job) => job.replace("        run: node", "        shell: bash -n {0}\n        run: node"))],
    ["adds the shell after a job's steps", inJob("verify", (job) => `${job.trimEnd()}\n    ${SHELL}\n\n`)],
    ["tolerates a failing job", inJob("verify-unit", setting("continue-on-error: true"))],
    ["tolerates a failing step", inJob("verify", (job) => job.replace("        run: node", "        continue-on-error: true\n        run: node"))],
    ["skips a step", inJob("verify", (job) => job.replace("        run: node", "        if: false\n        run: node"))],
    ["runs a gate in a container", inJob("verify", setting("container: example"))],
    ["changes a gate's environment", inJob("verify", setting("env: { BASH_ENV: x }"))],
    ["adds an unnamed first step", inJob("verify", (job) => job.replace("    steps:\n", "    steps:\n      - run: echo first\n"))],
    ["adds an unnamed step in another style", inJob("verify", (job) => job.replace("    steps:\n", "    steps:\n      -\n        run: echo first\n"))],
    ["cuts a continued command short with a comment", inJob("verify-unit", (job) => job.replace("              --release-root \\\n", "              # note\n              --release-root \\\n"))],
    ["adds a job", (source) => source.replace("\njobs:\n", "\njobs:\n  extra:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: true\n")],
  ])("notices a change that %s", (_name, change) => {
    const changed = change(VERIFY_WORKFLOW);
    expect(changed).not.toBe(VERIFY_WORKFLOW);
    expect(parseWorkflow(changed)).not.toEqual(REQUIRED_WORKFLOW);
  });

  it.each([
    ["verify-unit", UNIT_SHARD_COUNT, "npm run test:unit -- --ci-shard="],
    ["kernel-denied", KERNEL_SHARD_COUNT, "node scripts/qualify-freshness-ci.mjs --ci-shard="],
  ])("lists every %s shard in the workflow", (name, count, command) => {
    const job = workflowJob(name);
    const shards = Array.from({ length: count }, (_, index) => index + 1);
    expect(job).toContain(`shard: [${shards.join(", ")}]\n`);
    expect(job).not.toMatch(/^\s*(?:include|exclude):/m);
    expect(job).toContain("fail-fast: false");
    expect(job).toContain(command + "${{ matrix.shard }}/" + count + " --receipt=");
  });

  // An empty report is what Vitest leaves when a selection matches nothing.
  it.each([[0, "real", 0], [1, "real", 1], [0, "empty", 1], [0, "absent", 1]])("conserves native cases in the five-phase runner and turns denial status %s with %s reports into %s (routing only)", async (status, reports, exitCode) => {
    const report = (args) => { if (reports !== "absent") writeVitestReport(args, reports === "empty"); };
    const denied = [], ordinary = [], previousExit = process.exitCode;
    vi.stubEnv("CC_QUALIFIED_RUNTIME", ROOT);
    vi.stubEnv("CC_WATCHER_RUNTIME", ROOT);
    vi.doMock("./runtime-patches/network-denial-launcher.mjs", () => ({
      launchNetworkDenied: async input => {
        denied.push(input.commandArgs);
        report(input.commandArgs);
        return { exitCode: status, stdoutPath: "/nonexistent-c241-routing-output", stderrPath: "/nonexistent-c241-routing-output" };
      },
    }));
    vi.doMock("node:child_process", () => ({ spawnSync: (_command, args) => {
      ordinary.push(args); report(args); return { status: 0 };
    } }));
    vi.resetModules();
    try {
      // Executes the existing runner's partitioning, with every launch replaced.
      // This proves routing and aggregation, never kernel or native execution.
      await import("./qualify-freshness-ci.mjs");
      expect(denied).toHaveLength(2);
      expect(ordinary).toHaveLength(3);
      for (const file of ["scripts/freshness-exact-tuple.test.mjs", "scripts/freshness-k1-production-provider.test.mjs",
        "scripts/option-b-protected-selection-preparation.test.mjs"]) {
        expect(denied[0].filter(value => value === file)).toHaveLength(1);
      }
      expect(denied[1]).toContain("scripts/freshness-k1-day-claim.test.mjs");
      expect(ordinary[1]).toContain("scripts/freshness-k1-day-claim.test.mjs");
      expect(process.exitCode).toBe(exitCode);
    } finally {
      process.exitCode = previousExit;
      vi.doUnmock("node:child_process");
      vi.doUnmock("./runtime-patches/network-denial-launcher.mjs");
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

// Writes what Vitest would report for these arguments; signed-day cases follow
// the two name patterns, and an empty selection skips everything.
function writeVitestReport(args, empty) {
  const output = args.find((arg) => arg.startsWith("--outputFile.json=")).slice("--outputFile.json=".length);
  const pattern = args.includes("--testNamePattern") ? args[args.indexOf("--testNamePattern") + 1] : null;
  const names = [...SIGNED_DAY_CASES.denied, ...SIGNED_DAY_CASES.loopback];
  const files = args.filter((arg) => arg.startsWith("scripts/") && arg.endsWith(".test.mjs"));
  fs.writeFileSync(output, JSON.stringify({ testResults: files.map((file) => ({ name: path.join(ROOT, file), status: "passed",
    assertionResults: (pattern ? names : ["case"]).map((fullName) => ({ fullName,
      status: empty || (pattern && !new RegExp(pattern).test(fullName)) ? "skipped" : "passed" })) })) }));
}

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

  // A change that edits the gate must at least be visible and blocking. Without
  // these assertions, deleting the self-referential patterns passes the suite.
  it.each([
    ["scripts/verify-scope.mjs"],
    ["scripts/verify-lanes.mjs"],
    ["scripts/run-verify-lane.mjs"],
    ["scripts/verify-gate.mjs"],
    ["scripts/verify-shards.mjs"],
    ["scripts/verify-shard-weights.json"],
    ["scripts/verify-expected-skips.json"],
    ["scripts/signed-day-cases.json"],
    ["scripts/verify-evidence.mjs"],
    ["scripts/ci-dependency-audit.mjs"],
    ["scripts/qualify-governed-ci.mjs"],
    ["scripts/run-unit-tests.mjs"],
    ["scripts/qualify-freshness-ci.mjs"],
    ["scripts/qualify-freshness-plan.mjs"],
    ["vitest.config.js"],
    ["scripts/quality-scorecard.cjs"],
    ["scripts/run-lint.cjs"],
    ["eslint.config.js"],
    ["tsconfig.json"],
    [".github/workflows/verify.yml"],
    ["package.json"],
  ])("classifies a change to its own gate file %s as blocking", (changedPath) => {
    expect(classifyChangedPaths([changedPath]).catalogReleaseBlocking).toBe(true);
  });

  it("documents that this is a visibility control, not an enforcement boundary", () => {
    const source = fs.readFileSync(path.join(ROOT, "scripts/verify-scope.mjs"), "utf8");
    expect(source).toMatch(/runs the change's own copy/);
    expect(source).toMatch(/branch protection/);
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

  it("survives a first deploy where the published branch does not exist yet", () => {
    // Under set -e a failing command substitution aborts the job, so the previous
    // SHA is read from FETCH_HEAD inside a guarded conditional.
    expect(DEPLOY_WORKFLOW).toContain("if git fetch --no-tags origin gh-pages");
    expect(DEPLOY_WORKFLOW).toContain("FETCH_HEAD");
    expect(DEPLOY_WORKFLOW).not.toContain("git log -1 --format=%s origin/gh-pages");
  });

  it("grants the deploy job only contents: write", () => {
    expect(DEPLOY_WORKFLOW).toMatch(/permissions:\s*\n\s*contents:\s*write/);
    expect(DEPLOY_WORKFLOW).not.toMatch(/permissions:\s*write-all/);
  });

  it("never uses pull_request_target anywhere", () => {
    for (const workflow of fs.readdirSync(path.join(ROOT, ".github/workflows"))) {
      const source = fs.readFileSync(path.join(ROOT, ".github/workflows", workflow), "utf8");
      expect(source).not.toContain("pull_request_target");
    }
  });

  it("records the deployed SHA so the next run can order itself against it", () => {
    expect(DEPLOY_WORKFLOW).toContain(
      'commit_message: "Deploy verified ${{ github.event.workflow_run.head_sha }}"',
    );
  });
});

const SCOPE_SCRIPT = path.join(ROOT, "scripts/verify-scope.mjs");
const SCORECARD_SCRIPT = path.join(ROOT, "scripts/quality-scorecard.cjs");
const LANE_RUNNER = path.join(ROOT, "scripts/run-verify-lane.mjs");
const temporaryDirs = [];

afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function write(root, relative, contents) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
}

function runScope(root, args) {
  const result = spawnSync("node", [SCOPE_SCRIPT, "--json", ...args], { cwd: root, encoding: "utf8" });
  const start = (result.stdout || "").indexOf("{");
  return {
    exitCode: result.status,
    report: start === -1 ? null : JSON.parse(result.stdout.slice(start)),
    stderr: result.stderr || "",
  };
}

// A pull request that targets an unmerged stacked branch declares a base that
// already contains the stack's changes, so verifying against that base hides them.
function stackedFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "verify-scope-"));
  temporaryDirs.push(root);
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "scope@example.test");
  git("config", "user.name", "Scope Fixture");
  write(root, "src/big.ts", "export const x = 1;\n".repeat(600));
  write(root, "src/unrelated.ts", "export const y = 1;\n");
  git("add", "-A");
  git("commit", "-qm", "main baseline");

  // The stack grows an over-limit production file and touches a catalog path.
  git("checkout", "-q", "-b", "stack");
  write(root, "src/big.ts", "export const x = 1;\n".repeat(900));
  write(root, "catalog/stale-table-registry.json", "{}\n");
  git("add", "-A");
  git("commit", "-qm", "stacked work");
  const stackSha = git("rev-parse", "HEAD").trim();

  // The pull request on top of the stack changes only one unrelated file.
  git("checkout", "-q", "-b", "feature");
  write(root, "src/unrelated.ts", "export const y = 2;\n");
  git("add", "-A");
  git("commit", "-qm", "feature work");
  return { root, stackSha };
}

describe("a stacked base cannot conceal cumulative change", () => {
  it("shows almost nothing when the declared stacked base is trusted", () => {
    const { root, stackSha } = stackedFixture();
    const { report } = runScope(root, [`--base=${stackSha}`]);
    expect(report.changedPathCount).toBe(1);
    expect(report.catalogReleaseBlocking).toBe(false);
  });

  it("reveals the whole release against the release root instead", () => {
    const { root, stackSha } = stackedFixture();
    const { exitCode, report } = runScope(root, [
      "--release-root", "--release-ref=main", `--pr-base=${stackSha}`,
    ]);
    expect(exitCode).toBe(0);
    expect(report.baseKind).toBe("release-root");
    expect(report.declaredPrBase).toBe(stackSha);
    expect(report.changedPathCount).toBe(3);
    expect(report.catalogReleaseBlocking).toBe(true);
    expect(report.triggeringPaths).toContain("catalog/stale-table-registry.json");
  });

  it("measures production growth the stacked base would have hidden", () => {
    const { root, stackSha } = stackedFixture();
    const runScorecard = (base) => {
      const result = spawnSync("node", [SCORECARD_SCRIPT, "--json", "--check", `--base=${base}`], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, GITHUB_BASE_REF: "", SCORECARD_BASE_REF: "" },
      });
      return {
        exitCode: result.status,
        report: JSON.parse(result.stdout.slice(result.stdout.indexOf("{"))),
      };
    };
    const hidden = runScorecard(stackSha);
    expect(hidden.report.fileSizes.regressions).toEqual([]);
    expect(hidden.exitCode).toBe(0);

    const releaseRoot = runScope(root, ["--release-root", "--release-ref=main"]).report.base;
    const revealed = runScorecard(releaseRoot);
    expect(revealed.report.fileSizes.regressions[0]).toMatchObject({
      path: "src/big.ts",
      kind: "GREW_WHILE_OVER_LIMIT",
    });
    expect(revealed.exitCode).toBe(1);
  });

  it("honours the resolved base the workflow passes through SCORECARD_BASE_REF", () => {
    const { root, stackSha } = stackedFixture();
    const releaseRoot = runScope(root, ["--release-root", "--release-ref=main"]).report.base;
    // The workflow supplies the release root as SCORECARD_BASE_REF. GITHUB_BASE_REF
    // is set to the stacked base at the same time, as a real pull request would:
    // the explicit output must win, or the size rule silently reverts to the base
    // that hides the growth.
    const result = spawnSync("node", [SCORECARD_SCRIPT, "--json", "--check"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, SCORECARD_BASE_REF: releaseRoot, GITHUB_BASE_REF: stackSha },
    });
    const report = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
    expect(report.fileSizes.regressions[0]).toMatchObject({ path: "src/big.ts" });
    expect(result.status).toBe(1);
  });

  it("fails closed when the release ref cannot be resolved", () => {
    const { root } = stackedFixture();
    const { exitCode, stderr } = runScope(root, ["--release-root", "--release-ref=origin/nope"]);
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(/RELEASE_REF_UNRESOLVED/);
  });

  it("refuses a declared base and a release root together rather than guessing", () => {
    const { root, stackSha } = stackedFixture();
    expect(runScope(root, ["--release-root", `--base=${stackSha}`]).exitCode).toBe(1);
  });
});

// Stopping at the first failure hid every gate behind it, so CI never demonstrated
// the rest of the lane.
describe("lane execution reports every gate", () => {
  function laneFixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "verify-lane-"));
    temporaryDirs.push(root);
    const steps = VERIFY_LANES.code.steps;
    const scripts = {};
    for (const [index, step] of steps.entries()) {
      scripts[step] = index === 1 || index === 4 ? 'node -e "process.exit(1)"' : 'node -e "0"';
    }
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ name: "lane-fixture", version: "0.0.0", scripts }, null, 2),
    );
    return { root, steps };
  }

  function runLane(root, args) {
    const result = spawnSync("node", [LANE_RUNNER, "code", ...args], { cwd: root, encoding: "utf8" });
    return { exitCode: result.status, stdout: result.stdout || "" };
  }

  it("runs every gate in blocking mode and exits 1 after aggregating", () => {
    const { root, steps } = laneFixture();
    const { exitCode, stdout } = runLane(root, []);
    expect(stdout).toContain(`${steps.length - 2}/${steps.length} passed`);
    expect(stdout).toContain(`FAILED ${steps[1]}`);
    expect(stdout).toContain(`FAILED ${steps[4]}`);
    expect(stdout).toContain(`failed 2 of ${steps.length} gate(s)`);
    expect(exitCode).toBe(1);
  });

  it("runs every gate in report-only mode and exits 0", () => {
    const { root, steps } = laneFixture();
    const { exitCode, stdout } = runLane(root, ["--report-only"]);
    expect(stdout).toContain(`${steps.length - 2}/${steps.length} passed`);
    expect(stdout).toContain(`FAILED ${steps[1]}`);
    expect(stdout).toContain(`FAILED ${steps[4]}`);
    expect(stdout).toContain("2 failure(s) recorded as debt");
    expect(exitCode).toBe(0);
  });

  it("runs only the named part and writes a receipt only when it all passed", () => {
    const { root } = laneFixture();
    const receipt = path.join(root, "receipt.json");
    const failing = runLane(root, ["--part=checks", `--receipt=${receipt}`]);
    expect(failing.exitCode).toBe(1);
    expect(fs.existsSync(receipt)).toBe(false);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "lane-fixture", version: "0.0.0",
      scripts: Object.fromEntries(CODE_LANE_PARTS.checks.map((step) => [step, 'node -e "0"'])) }));
    // The fixture has no test:unit script, so running it would fail here.
    expect(runLane(root, ["--part=checks", `--receipt=${receipt}`]).exitCode).toBe(0);
    expect(JSON.parse(fs.readFileSync(receipt, "utf8"))).toMatchObject({ kind: "lane", lane: "code", part: "checks", passed: CODE_LANE_PARTS.checks });
  });

  it.each([["--part=nope"], ["--part="], ["--report-only", "--receipt=/nonexistent/receipt.json"]])("refuses %s", (...args) => {
    const { root } = laneFixture();
    const { exitCode, stdout } = runLane(root, args);
    expect(exitCode).toBe(1);
    expect(stdout).not.toContain("passed ===");
  });

  // Asserted against the known failing steps rather than by comparing two separate
  // npm runs to each other, which made the result depend on both runs behaving
  // identically under load.
  it.each([[[]], [["--report-only"]]])("names exactly the failing gates with args %j", (args) => {
    const { root, steps } = laneFixture();
    const stdout = spawnSync("node", [LANE_RUNNER, "code", "--json", ...args], {
      cwd: root,
      encoding: "utf8",
    }).stdout;
    const start = stdout.indexOf("{");
    let depth = 0;
    let parsed = null;
    for (let index = start; index < stdout.length; index += 1) {
      if (stdout[index] === "{") depth += 1;
      else if (stdout[index] === "}" && (depth -= 1) === 0) {
        parsed = JSON.parse(stdout.slice(start, index + 1));
        break;
      }
    }
    expect(parsed.results).toHaveLength(steps.length);
    expect(parsed.failures).toEqual([steps[1], steps[4]]);
  });
});
