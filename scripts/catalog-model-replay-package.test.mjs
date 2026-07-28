import fs from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  canonicalJson,
  sha256Bytes,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  importImmutableModelReplayDirectory,
  MODEL_REPLAY_TRUST_POLICY,
  serializeImmutableModelReplayCapability,
  validateSerializedImmutableModelReplayPackage,
} from "./catalog-model-replay-package.mjs";
import {
  createModelReplayFixtureDirectory,
  importModelReplayFixture,
  removeModelReplayFixture,
} from "./catalog-model-replay-package.test-fixture.mjs";

const fixtures = [];

function createFixture() {
  const fixture = createModelReplayFixtureDirectory();
  fixtures.push(fixture);
  return fixture;
}

function importFixture(fixture) {
  return importImmutableModelReplayDirectory({
    directory: fixture.directory,
    harnessPath: fixture.harnessPath,
    promptRoot: fixture.promptRoot,
  });
}

function rewriteCanonicalJson(filePath, mutate) {
  const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
  mutate(value);
  fs.writeFileSync(filePath, canonicalJson(value) + "\n");
}

function treePath(fixture, relativePath) {
  return path.join(fixture.directory, relativePath);
}

afterEach(() => {
  while (fixtures.length > 0) removeModelReplayFixture(fixtures.pop());
});

describe("immutable model replay package trust closure", () => {
  it("pins the exact live five-role model configuration", () => {
    expect(MODEL_REPLAY_TRUST_POLICY.roles.map((item) => ({
      role: item.role,
      ...item.current,
    }))).toEqual([
      { role: "catalog-independent-safety-net", model: "gpt-5.6-sol", reasoningEffort: "high" },
      { role: "catalog-daily-investigator", model: "gpt-5.6-terra", reasoningEffort: "high" },
      { role: "catalog-weekly-expansion", model: "gpt-5.6-sol", reasoningEffort: "high" },
      { role: "catalog-maintenance-judge", model: "gpt-5.6-terra", reasoningEffort: "xhigh" },
      { role: "catalog-sole-writer", model: "gpt-5.6-sol", reasoningEffort: "xhigh" },
    ]);
  });

  it("imports the exact 5-role x 2-setting tree and independently revalidates it", () => {
    const fixture = createFixture();
    const capability = importModelReplayFixture(fixture);
    expect(capability).toMatchObject({
      suiteHash: fixture.suiteHash,
      summary: {
        caseDenominator: 5,
        casePassCount: 5,
        criticalRegressionCount: 0,
        result: "PASS",
      },
    });
    expect(capability.package.files).toHaveLength(40);
    expect(capability.package.sourceFiles).toHaveLength(6);

    const serialized = serializeImmutableModelReplayCapability(capability);
    expect(validateSerializedImmutableModelReplayPackage(serialized).suiteHash)
      .toBe(fixture.suiteHash);

    serialized.files[0].contentBase64 = Buffer.from("tampered").toString("base64");
    expect(() => validateSerializedImmutableModelReplayPackage(serialized))
      .toThrow("PACKAGE_CANONICAL_HASH_INVALID");
  });

  it("rejects a forged summary instead of manufacturing a release capability", () => {
    expect(() => validateSerializedImmutableModelReplayPackage({
      schemaVersion: 1,
      type: "catalog-model-replay",
      caseDenominator: 5,
      casePassCount: 5,
      criticalRegressionCount: 0,
      result: "PASS",
    })).toThrow("PACKAGE_SHAPE_INVALID");
    expect(() => serializeImmutableModelReplayCapability({
      summary: { result: "PASS" },
    })).toThrow("CAPABILITY_REQUIRED");
  });

  it("rejects prompt and harness bytes that do not match the immutable manifest", () => {
    const promptFixture = createFixture();
    fs.appendFileSync(
      path.join(
        promptFixture.promptRoot,
        "automation-prompts/daily-investigator.md",
      ),
      "\nforged prompt",
    );
    expect(() => importFixture(promptFixture)).toThrow("PROMPT_HASH_MISMATCH");

    const harnessFixture = createFixture();
    fs.appendFileSync(harnessFixture.harnessPath, "\n// forged harness\n");
    expect(() => importFixture(harnessFixture)).toThrow("HARNESS_HASH_MISMATCH");
  });

  it("rejects the wrong Codex binary identity before suite authorization", () => {
    const fixture = createFixture();
    rewriteCanonicalJson(treePath(fixture, "inputs-manifest.json"), (manifest) => {
      manifest.codexCli.binarySha256 = "0".repeat(64);
    });
    expect(() => importFixture(fixture)).toThrow("CODEX_IDENTITY_UNTRUSTED");
  });

  it("rejects extra files, missing files, and symlinked artifacts", () => {
    const extra = createFixture();
    fs.writeFileSync(treePath(extra, "unexpected.json"), "{}\n");
    expect(() => importFixture(extra)).toThrow("TREE_CLOSURE_INVALID");

    const missing = createFixture();
    fs.rmSync(treePath(
      missing,
      "runs/catalog-sole-writer/current/stderr.txt",
    ));
    expect(() => importFixture(missing)).toThrow("TREE_CLOSURE_INVALID");

    const linked = createFixture();
    const linkedPath = treePath(
      linked,
      "inputs/catalog-independent-safety-net.md",
    );
    fs.rmSync(linkedPath);
    fs.symlinkSync("catalog-daily-investigator.md", linkedPath);
    expect(() => importFixture(linked)).toThrow("SYMLINK_PROHIBITED");
  });

  it("rejects transcript, stderr, and run-metadata tampering", () => {
    const transcript = createFixture();
    fs.appendFileSync(
      treePath(
        transcript,
        "runs/catalog-daily-investigator/current/transcript.jsonl",
      ),
      "\n",
    );
    expect(() => importFixture(transcript)).toThrow("RUN_ARTIFACT_HASH_MISMATCH");

    const stderr = createFixture();
    fs.appendFileSync(
      treePath(stderr, "runs/catalog-weekly-expansion/previous/stderr.txt"),
      "forged warning\n",
    );
    expect(() => importFixture(stderr)).toThrow("RUN_ARTIFACT_HASH_MISMATCH");

    const metadata = createFixture();
    rewriteCanonicalJson(
      treePath(
        metadata,
        "runs/catalog-maintenance-judge/current/run-metadata.json",
      ),
      (run) => {
        run.settingName = "previous";
      },
    );
    expect(() => importFixture(metadata)).toThrow("RUN_IDENTITY_OR_CONFIG_MISMATCH");
  });

  it("rejects transcript tool or command events even when metadata hashes are rebound", () => {
    const fixture = createFixture();
    const relative = "runs/catalog-sole-writer/current/";
    const transcriptPath = treePath(fixture, relative + "transcript.jsonl");
    const lines = fs.readFileSync(transcriptPath, "utf8").trimEnd().split("\n");
    lines.splice(2, 0, JSON.stringify({
      type: "item.completed",
      item: { id: "tool_0", type: "command_execution", command: "echo forged" },
    }));
    const bytes = Buffer.from(lines.join("\n") + "\n");
    fs.writeFileSync(transcriptPath, bytes);
    rewriteCanonicalJson(
      treePath(fixture, relative + "run-metadata.json"),
      (metadata) => {
        metadata.transcriptHash = sha256Bytes(bytes);
      },
    );
    expect(() => importFixture(fixture))
      .toThrow("TRANSCRIPT_DISALLOWED_TOOL_OR_COMMAND");
  });

  it("rejects evaluation tampering, a reported 9/10 run, and 4/5 comparisons", () => {
    const tampered = createFixture();
    rewriteCanonicalJson(treePath(tampered, "evaluation.json"), (evaluation) => {
      evaluation.comparisons[0].current.score = 99;
    });
    expect(() => importFixture(tampered)).toThrow("EVALUATION_COMPARISON_MISMATCH");

    const nineRuns = createFixture();
    rewriteCanonicalJson(treePath(nineRuns, "evaluation.json"), (evaluation) => {
      evaluation.completedRunCount = 9;
    });
    expect(() => importFixture(nineRuns)).toThrow("EVALUATION_HEADER_INVALID");

    const fourComparisons = createFixture();
    rewriteCanonicalJson(
      treePath(fourComparisons, "evaluation.json"),
      (evaluation) => {
        evaluation.comparisons.pop();
      },
    );
    expect(() => importFixture(fourComparisons))
      .toThrow("EVALUATION_COMPARISON_CLOSURE_INVALID");
  });

  it("rejects wrong role, setting, and app-summary identities", () => {
    const wrongRole = createFixture();
    rewriteCanonicalJson(treePath(wrongRole, "contract.json"), (contract) => {
      contract.roles[0].role = "catalog-forged-role";
    });
    expect(() => importFixture(wrongRole))
      .toThrow("CONTRACT_ROLE_PROMPT_MAPPING_INVALID");

    const wrongSetting = createFixture();
    rewriteCanonicalJson(treePath(wrongSetting, "contract.json"), (contract) => {
      contract.roles[1].current.reasoningEffort = "ultra";
    });
    expect(() => importFixture(wrongSetting))
      .toThrow("CONTRACT_SETTING_UNTRUSTED");

    const wrongSummary = createFixture();
    rewriteCanonicalJson(
      treePath(wrongSummary, "app-model-replay.json"),
      (summary) => {
        summary.casePassCount = 4;
      },
    );
    expect(() => importFixture(wrongSummary))
      .toThrow("APP_REPLAY_SUMMARY_MISMATCH");
  });
});
