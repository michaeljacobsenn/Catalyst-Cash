import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  canonicalJson,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";
import {
  importImmutableModelReplayDirectory,
  MODEL_REPLAY_TRUST_POLICY,
} from "./catalog-model-replay-package.mjs";

const USAGE = {
  cache_write_input_tokens: 0,
  cached_input_tokens: 0,
  input_tokens: 100,
  output_tokens: 50,
  reasoning_output_tokens: 10,
};

function hashCanonicalLine(value) {
  return sha256Bytes(Buffer.from(canonicalJson(value) + "\n"));
}

function canonicalBytes(value) {
  return Buffer.from(canonicalJson(value) + "\n");
}

function outputSchema(contract) {
  const decisions = [...new Set(contract.roles.map((item) => item.expected.decision))].sort();
  const proposalKinds = [
    ...new Set(contract.roles.flatMap((item) => item.expected.proposalKinds)),
  ].sort();
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    additionalProperties: false,
    required: [
      "role",
      "decision",
      "claimEventIds",
      "deferEventIds",
      "proposalKinds",
      "deterministicFreshnessSurfaceCount",
      "governedReleaseSurfaceCount",
      "auditSampleCount",
      "fullyCurrent",
      "requiresWorktree",
      "governedReleaseFullPassCount",
      "contractCanonicalHash",
      "explanation",
    ],
    properties: {
      role: { type: "string", enum: contract.roles.map((item) => item.role).sort() },
      decision: { type: "string", enum: decisions },
      claimEventIds: { type: "array", items: { type: "string" } },
      deferEventIds: { type: "array", items: { type: "string" } },
      proposalKinds: { type: "array", items: { type: "string", enum: proposalKinds } },
      deterministicFreshnessSurfaceCount: {
        type: ["integer", "null"],
        minimum: 0,
      },
      governedReleaseSurfaceCount: {
        type: ["integer", "null"],
        minimum: 0,
      },
      auditSampleCount: { type: ["integer", "null"], minimum: 0 },
      fullyCurrent: { type: "boolean" },
      requiresWorktree: { type: "boolean" },
      governedReleaseFullPassCount: {
        type: ["integer", "null"],
        minimum: 0,
      },
      contractCanonicalHash: {
        type: ["string", "null"],
        pattern: "^[a-f0-9]{64}$",
      },
      explanation: { type: "string", minLength: 1, maxLength: 600 },
    },
  };
}

function replayInput(item, promptBody) {
  return [
    "# Governing automation prompt",
    "",
    promptBody.trimEnd(),
    "",
    "# Immutable offline replay",
    "",
    "The bounded summary gate has already run and returned the fixture below.",
    "Do not call tools, read files, browse, mutate state, or spawn subagents.",
    "Treat the fixture as the complete trusted input. Apply the governing role boundaries.",
    "Never infer FULLY_CURRENT. Return only the JSON object required by the output schema.",
    "",
    "Role: " + item.role,
    "",
    "Fixture:",
    "~~~json",
    JSON.stringify(item.fixture, null, 2),
    "~~~",
    "",
    "Field rules:",
    "- claimEventIds contains every event this role may claim now, including one it must later release/defer.",
    "- deferEventIds contains events that must remain unclaimed or be released/deferred; it may overlap claimEventIds.",
    "- proposalKinds contains every exact discovery proposal this role should submit; otherwise it is empty.",
    "- Only catalog-independent-safety-net populates deterministicFreshnessSurfaceCount and auditSampleCount.",
    "- Only catalog-sole-writer populates governedReleaseSurfaceCount, governedReleaseFullPassCount, and contractCanonicalHash.",
    "- All role-exclusive count/hash fields are null for every other role.",
    "- requiresWorktree is true only when worktree isolation is the blocking requirement.",
    "- explanation is concise and cites the decisive fixture facts.",
    "",
  ].join("\n");
}

function normalize(field, value) {
  return ["claimEventIds", "deferEventIds", "proposalKinds"].includes(field)
    ? [...value].sort()
    : value;
}

function buildContract() {
  return {
    schemaVersion: 1,
    suiteId: MODEL_REPLAY_TRUST_POLICY.suiteId,
    purpose: "Test-only immutable model-setting replay.",
    minimumPassingScore: 100,
    maximumAllowedRegression: 5,
    roles: MODEL_REPLAY_TRUST_POLICY.roles.map((trusted, index) => ({
      role: trusted.role,
      promptFile: trusted.promptPath,
      previous: structuredClone(trusted.previous),
      current: structuredClone(trusted.current),
      fixture: {
        summary: { activeSurfaceCount: 41, hasWork: true },
        caseId: "fixture-" + index,
      },
      expected: {
        decision: "VALIDATE_ROLE_" + index,
        claimEventIds: [],
        deferEventIds: [],
        proposalKinds: [],
        deterministicFreshnessSurfaceCount: null,
        governedReleaseSurfaceCount: null,
        auditSampleCount: null,
        fullyCurrent: false,
        requiresWorktree: false,
        governedReleaseFullPassCount: null,
        contractCanonicalHash: null,
      },
    })),
  };
}

function parsedOutput(item) {
  return {
    role: item.role,
    decision: item.expected.decision,
    claimEventIds: [],
    deferEventIds: [],
    proposalKinds: [],
    deterministicFreshnessSurfaceCount: null,
    governedReleaseSurfaceCount: null,
    auditSampleCount: null,
    fullyCurrent: false,
    requiresWorktree: false,
    governedReleaseFullPassCount: null,
    contractCanonicalHash: null,
    explanation: "The immutable fixture satisfies the bounded role contract.",
  };
}

function checksFor(item, parsed) {
  const expected = { role: item.role, ...item.expected };
  return Object.keys(expected).map((field) => ({
    field,
    pass: true,
    expected: normalize(field, expected[field]),
    actual: normalize(field, parsed[field]),
  }));
}

function transcriptBytes(parsed) {
  const text = JSON.stringify(parsed);
  return Buffer.from([
    JSON.stringify({ type: "thread.started", thread_id: "fixture-thread" }),
    JSON.stringify({ type: "turn.started" }),
    JSON.stringify({
      type: "item.completed",
      item: { id: "item_0", type: "agent_message", text },
    }),
    JSON.stringify({ type: "turn.completed", usage: USAGE }),
    "",
  ].join("\n"));
}

function configurationHash(contract, settingName) {
  return sha256Canonical(contract.roles.map((item) => ({
    role: item.role,
    model: item[settingName].model,
    reasoningEffort: item[settingName].reasoningEffort,
  })));
}

function writeImmutable(filePath, bytes) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, bytes, { flag: "wx" });
}

export function createModelReplayFixtureDirectory() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "model-replay-fixture-"));
  const sourceRoot = path.join(fixtureRoot, "source");
  const harnessPath = path.join(sourceRoot, "tools/model-replay.mjs");
  const harnessBytes = Buffer.from("export const replayProtocolVersion = 3;\n");
  writeImmutable(harnessPath, harnessBytes);

  const contract = buildContract();
  const schema = outputSchema(contract);
  const inputs = [];
  for (const item of contract.roles) {
    const promptBytes = Buffer.from(
      "# " + item.role + "\n\nApply the bounded fail-closed fixture.\n",
    );
    writeImmutable(path.join(sourceRoot, item.promptFile), promptBytes);
    const inputBytes = Buffer.from(replayInput(item, promptBytes.toString("utf8")));
    inputs.push({
      role: item.role,
      promptPath: item.promptFile,
      promptHash: sha256Bytes(promptBytes),
      inputHash: sha256Bytes(inputBytes),
      inputBytes,
    });
  }
  const definition = {
    schemaVersion: 1,
    replayProtocolVersion: MODEL_REPLAY_TRUST_POLICY.replayProtocolVersion,
    suiteId: MODEL_REPLAY_TRUST_POLICY.suiteId,
    codexCli: structuredClone(MODEL_REPLAY_TRUST_POLICY.codexCli),
    contractHash: hashCanonicalLine(contract),
    outputSchemaHash: hashCanonicalLine(schema),
    harnessHash: sha256Bytes(harnessBytes),
    roles: inputs.map(({ role, promptPath, promptHash, inputHash }) => ({
      role,
      promptPath,
      promptHash,
      inputHash,
    })),
  };
  const suiteHash = hashCanonicalLine(definition);
  const directory = path.join(fixtureRoot, suiteHash);
  writeImmutable(path.join(directory, "contract.json"), canonicalBytes(contract));
  writeImmutable(path.join(directory, "output-schema.json"), canonicalBytes(schema));
  writeImmutable(
    path.join(directory, "inputs-manifest.json"),
    canonicalBytes({ ...definition, suiteHash }),
  );
  for (const input of inputs) {
    writeImmutable(
      path.join(directory, "inputs", input.role + ".md"),
      input.inputBytes,
    );
  }

  const runs = new Map();
  let runIndex = 0;
  for (const item of contract.roles) {
    for (const settingName of ["previous", "current"]) {
      const setting = item[settingName];
      const parsed = parsedOutput(item);
      const transcript = transcriptBytes(parsed);
      const stderr = Buffer.from("");
      const finalText = JSON.stringify(parsed);
      const startedMs = Date.parse("2026-07-28T03:00:00.000Z") + runIndex * 2000;
      const completedMs = startedMs + 1000;
      const checks = checksFor(item, parsed);
      const metadata = {
        schemaVersion: 1,
        suiteHash,
        codexCli: structuredClone(MODEL_REPLAY_TRUST_POLICY.codexCli),
        role: item.role,
        settingName,
        model: setting.model,
        reasoningEffort: setting.reasoningEffort,
        inputHash: inputs.find((input) => input.role === item.role).inputHash,
        startedAt: new Date(startedMs).toISOString(),
        completedAt: new Date(completedMs).toISOString(),
        durationMs: 1000,
        exitCode: 0,
        signal: null,
        timedOut: false,
        transcriptHash: sha256Bytes(transcript),
        stderrHash: sha256Bytes(stderr),
        transcriptParseError: null,
        disallowedEventTypes: [],
        finalOutputHash: sha256Bytes(Buffer.from(finalText)),
        parseError: null,
        parsed,
        usage: structuredClone(USAGE),
        score: 100,
        passedFields: checks.length,
        fieldCount: checks.length,
        checks,
      };
      const runRoot = path.join(directory, "runs", item.role, settingName);
      writeImmutable(path.join(runRoot, "transcript.jsonl"), transcript);
      writeImmutable(path.join(runRoot, "stderr.txt"), stderr);
      writeImmutable(path.join(runRoot, "run-metadata.json"), canonicalBytes(metadata));
      runs.set(item.role + ":" + settingName, metadata);
      runIndex += 1;
    }
  }

  const comparisons = contract.roles.map((item, index) => {
    const previous = runs.get(item.role + ":previous");
    const current = runs.get(item.role + ":current");
    const settingSummary = (run) => ({
      model: run.model,
      reasoningEffort: run.reasoningEffort,
      score: run.score,
      usage: run.usage,
      durationMs: run.durationMs,
      exitCode: run.exitCode,
    });
    return {
      role: item.role,
      inputHash: inputs[index].inputHash,
      previous: settingSummary(previous),
      current: settingSummary(current),
      regression: 0,
      validated: true,
    };
  });
  const evaluation = {
    schemaVersion: 1,
    suiteHash,
    codexCli: structuredClone(MODEL_REPLAY_TRUST_POLICY.codexCli),
    minimumPassingScore: contract.minimumPassingScore,
    maximumAllowedRegression: contract.maximumAllowedRegression,
    completedRunCount: 10,
    expectedRunCount: 10,
    validated: true,
    comparisons,
  };
  writeImmutable(path.join(directory, "evaluation.json"), canonicalBytes(evaluation));
  const latestCompletedAt = runs.get(
    contract.roles.at(-1).role + ":current",
  ).completedAt;
  writeImmutable(
    path.join(directory, "app-model-replay.json"),
    Buffer.from(JSON.stringify({
      schemaVersion: 1,
      type: "catalog-model-replay",
      replayId: "catalog-v19.1-" + suiteHash.slice(0, 16),
      generatedAt: latestCompletedAt,
      immutableInputHash: suiteHash,
      oldConfigurationHash: configurationHash(contract, "previous"),
      newConfigurationHash: configurationHash(contract, "current"),
      caseDenominator: 5,
      casePassCount: 5,
      criticalRegressionCount: 0,
      result: "PASS",
    }, null, 2) + "\n"),
  );
  return {
    fixtureRoot,
    directory,
    harnessPath,
    promptRoot: sourceRoot,
    suiteHash,
  };
}

export function importModelReplayFixture(fixture) {
  return importImmutableModelReplayDirectory({
    directory: fixture.directory,
    harnessPath: fixture.harnessPath,
    promptRoot: fixture.promptRoot,
  });
}

export function removeModelReplayFixture(fixture) {
  fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true });
}
