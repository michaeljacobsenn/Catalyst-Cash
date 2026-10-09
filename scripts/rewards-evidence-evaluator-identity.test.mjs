import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { canonicalJson } from "./catalog-rewards-evidence-audit.mjs";
import {
  REWARDS_EVIDENCE_ALGORITHM_VERSION,
  REWARDS_EVIDENCE_V5_ALGORITHM_VERSION,
} from "./catalog-rewards-evidence-security.mjs";
import {
  REWARDS_EVALUATOR_IDENTITY_REGISTRY,
  V6_CLOSURE_ADDITIONS,
  V6_PROBES,
  conformanceDigest,
  deriveEvaluatorClosure,
  evaluateV6Probe,
  probeExpectationViolations,
  probeOutcome,
  readEvaluatorIdentityRegistry,
  v5ConformanceVector,
  v6ConformanceVector,
} from "./rewards-evidence-evaluator-identity.mjs";
import { evaluateRewardsSemanticEvidence, extractModeledRewardsClaims } from "./catalog-rewards-evidence-audit.mjs";

const registry = readEvaluatorIdentityRegistry();
const byVersion = new Map(registry.identities.map((entry) => [entry.algorithmVersion, entry]));
const darwinSandbox = process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec");

function writeRegistry(value) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "evaluator-registry-"));
  fs.mkdirSync(path.join(root, path.dirname(REGISTRY_PATH)), { recursive: true });
  fs.writeFileSync(path.join(root, REGISTRY_PATH), JSON.stringify(value));
  return root;
}

// The literal path, not the module constant: moving the registry must not move the history scan with it.
const REGISTRY_PATH = "catalog/evidence/rewards-evaluator-identities.json";

function registryVersionsInHistory() {
  const commits = execFileSync("git", ["log", "--format=%H", "--", REGISTRY_PATH], { encoding: "utf8" })
    .split("\n").filter(Boolean);
  return commits.map((commit) => ({ commit,
    registry: JSON.parse(execFileSync("git", ["show", commit + ":" + REGISTRY_PATH], { encoding: "utf8" })) }));
}

describe("rewards evaluator identities", () => {
  it("registers the historical v5 and the emitted v6 identity, and the emitted identity is the newest entry", () => {
    expect(registry.identities.map((entry) => entry.algorithmVersion))
      .toEqual([REWARDS_EVIDENCE_V5_ALGORITHM_VERSION, REWARDS_EVIDENCE_ALGORITHM_VERSION]);
    expect(registry.identities.at(-1).algorithmVersion).toBe(REWARDS_EVIDENCE_ALGORITHM_VERSION);
    expect(byVersion.get(REWARDS_EVIDENCE_V5_ALGORITHM_VERSION).interpreter).toMatchObject({
      kind: "PINNED_GIT_CLOSURE", commit: "0da71ba833ec17d86c64a435806c7f47625c2016" });
    expect(byVersion.get(REWARDS_EVIDENCE_ALGORITHM_VERSION)).toMatchObject({
      predecessor: REWARDS_EVIDENCE_V5_ALGORITHM_VERSION, interpreter: { kind: "IN_TREE" } });
  });

  it("is append-only: every entry and interpreter pin that was ever committed is unchanged and still present", () => {
    expect(REWARDS_EVALUATOR_IDENTITY_REGISTRY).toBe(REGISTRY_PATH);
    const pins = new Map((registry.interpreterPins ?? []).map((pin) => [pin.algorithmVersion, pin]));
    for (const { commit, registry: past } of registryVersionsInHistory()) {
      for (const entry of past.identities) {
        expect(canonicalJson(byVersion.get(entry.algorithmVersion)), commit + ":" + entry.algorithmVersion)
          .toBe(canonicalJson(entry));
      }
      for (const pin of past.interpreterPins ?? []) {
        expect(canonicalJson(pins.get(pin.algorithmVersion)), commit + ":pin:" + pin.algorithmVersion).toBe(canonicalJson(pin));
      }
    }
  });

  it("an in-tree identity that no longer emits is pinned to a commit that carries its evaluator", () => {
    const pins = new Map((registry.interpreterPins ?? []).map((pin) => [pin.algorithmVersion, pin]));
    for (const entry of registry.identities.filter((candidate) => candidate.interpreter?.kind === "IN_TREE")) {
      if (entry.algorithmVersion === REWARDS_EVIDENCE_ALGORITHM_VERSION) continue;
      const pin = pins.get(entry.algorithmVersion);
      expect(pin?.commit, entry.algorithmVersion + " has a successor but no interpreter pin").toMatch(/^[a-f0-9]{40}$/);
      for (const file of entry.interpreter.roots) {
        expect(() => execFileSync("git", ["cat-file", "-e", pin.commit + ":" + file])).not.toThrow();
      }
    }
    const invalid = (interpreterPins) => () => readEvaluatorIdentityRegistry({ root: writeRegistry({ ...registry, interpreterPins }) });
    expect(invalid([{ algorithmVersion: REWARDS_EVIDENCE_V5_ALGORITHM_VERSION, commit: "a".repeat(40) }])).toThrow("EVALUATOR_INTERPRETER_PIN_INVALID");
    expect(invalid([{ algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION, commit: "short" }])).toThrow("EVALUATOR_INTERPRETER_PIN_INVALID");
    expect(invalid({})).toThrow("EVALUATOR_INTERPRETER_PIN_INVALID");
    expect(invalid([{ algorithmVersion: REWARDS_EVIDENCE_ALGORITHM_VERSION, commit: "a".repeat(40) }])).not.toThrow();
  });

  it("the in-tree evaluator still has the frozen v6 semantics (conformance digest over the pinned corpus and probes)", () => {
    const vector = v6ConformanceVector();
    expect(vector.targets).toHaveLength(324);
    expect(vector.evaluations).toHaveLength(183);
    expect(vector.probes).toHaveLength(V6_PROBES.length);
    const entry = byVersion.get(REWARDS_EVIDENCE_ALGORITHM_VERSION);
    const digest = conformanceDigest(vector);
    if (digest !== entry.conformance.digest) {
      // Text segmentation and case mapping come from ICU, so name a runtime difference apart from a semantic one.
      const runtime = { icu: process.versions.icu, unicode: process.versions.unicode };
      const frozen = { icu: entry.runtimeAtFreeze?.icu, unicode: entry.runtimeAtFreeze?.unicode };
      expect.fail(canonicalJson(runtime) === canonicalJson(frozen)
        ? "V6_SEMANTICS_CHANGED: the frozen v6 digest does not reproduce on the freeze's own ICU/Unicode (" + canonicalJson(runtime) + ")"
        : "V6_RUNTIME_DIFFERS_FROM_FREEZE: digest mismatch on ICU/Unicode " + canonicalJson(runtime) + " vs frozen " + canonicalJson(frozen)
          + "; rule out runtime drift before treating this as a semantic change");
    }
    expect(digest).toBe(entry.conformance.digest);
  }, 60_000);

  it.skipIf(!darwinSandbox)("the pinned v5 closure still reproduces its frozen digest in the network-denied sandbox", () => {
    const vector = v5ConformanceVector();
    expect(vector.interpreterCommit).toBe("0da71ba833ec17d86c64a435806c7f47625c2016");
    expect(conformanceDigest(vector)).toBe(byVersion.get(REWARDS_EVIDENCE_V5_ALGORITHM_VERSION).conformance.digest);
  }, 120_000);

  it("keeps v5 and v6 distinct: same corpus, different conformance", () => {
    expect(byVersion.get(REWARDS_EVIDENCE_V5_ALGORITHM_VERSION).conformance.digest)
      .not.toBe(byVersion.get(REWARDS_EVIDENCE_ALGORITHM_VERSION).conformance.digest);
    expect(byVersion.get(REWARDS_EVIDENCE_V5_ALGORITHM_VERSION).conformance.corpus)
      .toEqual(byVersion.get(REWARDS_EVIDENCE_ALGORITHM_VERSION).conformance.corpus);
  });

  it.each(V6_PROBES.map((probe) => [probe.id, probe]))("probe %s has its declared outcome", (_id, probe) => {
    expect(probeExpectationViolations(probe, probeOutcome(evaluateV6Probe(probe)))).toEqual([]);
  });

  it("the probe set covers each declared semantic change with both a proving and a refusing case", () => {
    const outcomes = new Map(V6_PROBES.map((probe) => [probe.id, probeOutcome(evaluateV6Probe(probe))]));
    const pairs = [["identity-business-alias", "identity-other-product"], ["world-elite-heading", "elite-variant-heading"],
      ["restricted-after-rate", "restricted-cash-back-percent"], ["restricted-heading-unit", "restricted-negated-unit"],
      ["rival-product-block", "rival-product-only"]];
    for (const [proving, refusing] of pairs) {
      expect(outcomes.get(proving).status, proving).toBe("VERIFIED");
      expect(outcomes.get(refusing).status, refusing).toBe("EVIDENCE_DEBT");
    }
    expect(outcomes.get("identity-business-alias").aliasUsed).toBe(true);
    expect(outcomes.get("identity-exact").aliasUsed).toBe(false);
  });

  it("takes the product-marker catalog as an explicit input instead of the live file", () => {
    const probe = V6_PROBES.find((entry) => entry.id === "catalog-marker-rival");
    const claims = extractModeledRewardsClaims(probe.cardName, probe.row);
    const status = (markers) => evaluateRewardsSemanticEvidence(probe.cardName, claims, Buffer.from(probe.html), "text/html",
      { productMarkerCatalog: markers }).semanticStatus;
    // Known as a product, the unsuffixed rival ends the target's run; unknown, its 5% is attributed to the target.
    expect(status({ "Contoso Cash Card": {}, "Contoso Rewards Plus": {} })).toBe("EVIDENCE_DEBT");
    expect(status({ "Contoso Cash Card": {} })).toBe("VERIFIED");
  });

  it("the evaluator import closure is the frozen closure plus explicitly reviewed additions", () => {
    const frozen = byVersion.get(REWARDS_EVIDENCE_ALGORITHM_VERSION).closureAtFreeze;
    const current = deriveEvaluatorClosure();
    const unreviewed = current.files.filter((file) => !frozen.files.includes(file) && !Object.hasOwn(V6_CLOSURE_ADDITIONS, file));
    expect(unreviewed).toEqual([]);
    expect(current.packages).toEqual(frozen.packages);
    expect(frozen.files).toContain("shared/restrictedRewardPrograms.js");
  });
});
