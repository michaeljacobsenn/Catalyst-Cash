import fs from "node:fs";
import path from "node:path";

import {
  canonicalJson,
  exactKeys,
  isCanonicalIso,
  isHash,
  isPlainObject,
  sha256Bytes,
  sha256Canonical,
} from "./catalog-maintenance-adapter-contracts.mjs";

const PACKAGE_SCHEMA_VERSION = 1;
const PACKAGE_TYPE = "catalog-immutable-model-replay-package";
const REPLAY_SCHEMA_VERSION = 1;
const REPLAY_TYPE = "catalog-model-replay";
const MAX_FILE_COUNT = 64;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_RUN_DURATION_MS = 30 * 60 * 1000;
const SETTINGS = Object.freeze(["previous", "current"]);
const CAPABILITIES = new WeakSet();
const CAPABILITY_ORIGINS = new WeakMap();
const SAFE_TRANSCRIPT_EVENT_TYPES = new Set([
  "thread.started",
  "turn.started",
  "turn.completed",
  "item.started",
  "item.updated",
  "item.completed",
]);
const SAFE_TRANSCRIPT_ITEM_TYPES = new Set(["agent_message", "reasoning"]);
const EXPECTED_FIELDS = Object.freeze([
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
]);
const OUTPUT_FIELDS = Object.freeze([
  "role",
  ...EXPECTED_FIELDS,
  "explanation",
]);
const PACKAGE_KEYS = Object.freeze([
  "files",
  "packageCanonicalHash",
  "schemaVersion",
  "sourceFiles",
  "treeCanonicalHash",
  "type",
]);
const FILE_ENTRY_KEYS = Object.freeze([
  "byteLength",
  "contentBase64",
  "path",
  "sha256",
]);
const MANIFEST_KEYS = Object.freeze([
  "codexCli",
  "contractHash",
  "harnessHash",
  "outputSchemaHash",
  "replayProtocolVersion",
  "roles",
  "schemaVersion",
  "suiteHash",
  "suiteId",
]);
const MANIFEST_ROLE_KEYS = Object.freeze([
  "inputHash",
  "promptHash",
  "promptPath",
  "role",
]);
const CONTRACT_KEYS = Object.freeze([
  "maximumAllowedRegression",
  "minimumPassingScore",
  "purpose",
  "roles",
  "schemaVersion",
  "suiteId",
]);
const CONTRACT_ROLE_KEYS = Object.freeze([
  "current",
  "expected",
  "fixture",
  "previous",
  "promptFile",
  "role",
]);
const SETTING_KEYS = Object.freeze(["model", "reasoningEffort"]);
const RUN_METADATA_KEYS = Object.freeze([
  "checks",
  "codexCli",
  "completedAt",
  "disallowedEventTypes",
  "durationMs",
  "exitCode",
  "fieldCount",
  "finalOutputHash",
  "inputHash",
  "model",
  "parseError",
  "parsed",
  "passedFields",
  "reasoningEffort",
  "role",
  "schemaVersion",
  "score",
  "settingName",
  "signal",
  "startedAt",
  "stderrHash",
  "suiteHash",
  "timedOut",
  "transcriptHash",
  "transcriptParseError",
  "usage",
]);
const REPLAY_SUMMARY_KEYS = Object.freeze([
  "caseDenominator",
  "casePassCount",
  "criticalRegressionCount",
  "generatedAt",
  "immutableInputHash",
  "newConfigurationHash",
  "oldConfigurationHash",
  "replayId",
  "result",
  "schemaVersion",
  "type",
]);
const EVALUATION_KEYS = Object.freeze([
  "codexCli",
  "comparisons",
  "completedRunCount",
  "expectedRunCount",
  "maximumAllowedRegression",
  "minimumPassingScore",
  "schemaVersion",
  "suiteHash",
  "validated",
]);
const COMPARISON_KEYS = Object.freeze([
  "current",
  "inputHash",
  "previous",
  "regression",
  "role",
  "validated",
]);
const COMPARISON_SETTING_KEYS = Object.freeze([
  "durationMs",
  "exitCode",
  "model",
  "reasoningEffort",
  "score",
  "usage",
]);
const USAGE_KEYS = Object.freeze([
  "cache_write_input_tokens",
  "cached_input_tokens",
  "input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
]);

export const MODEL_REPLAY_TRUST_POLICY = deepFreeze({
  schemaVersion: 1,
  replayProtocolVersion: 3,
  suiteId: "catalog-control-v19-model-settings",
  codexCli: {
    version: "codex-cli 0.146.0-alpha.3.1",
    binarySha256: "6d8be49e49751554df16572369e636cbe02c84b208cad3dc35528c846eeca223",
  },
  roles: [
    {
      role: "catalog-independent-safety-net",
      promptPath: "automation-prompts/safety-net.md",
      previous: { model: "gpt-5.6-sol", reasoningEffort: "ultra" },
      current: { model: "gpt-5.6-sol", reasoningEffort: "xhigh" },
    },
    {
      role: "catalog-daily-investigator",
      promptPath: "automation-prompts/daily-investigator.md",
      previous: { model: "gpt-5.6-sol", reasoningEffort: "ultra" },
      current: { model: "gpt-5.6-terra", reasoningEffort: "high" },
    },
    {
      role: "catalog-weekly-expansion",
      promptPath: "automation-prompts/weekly-expansion.md",
      previous: { model: "gpt-5.6-terra", reasoningEffort: "ultra" },
      current: { model: "gpt-5.6-sol", reasoningEffort: "high" },
    },
    {
      role: "catalog-maintenance-judge",
      promptPath: "automation-prompts/maintenance-judge.md",
      previous: { model: "gpt-5.6-sol", reasoningEffort: "ultra" },
      current: { model: "gpt-5.6-terra", reasoningEffort: "xhigh" },
    },
    {
      role: "catalog-sole-writer",
      promptPath: "automation-prompts/verified-writer.md",
      previous: { model: "gpt-5.6-sol", reasoningEffort: "ultra" },
      current: { model: "gpt-5.6-sol", reasoningEffort: "xhigh" },
    },
  ],
});

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function fail(code, detail = "") {
  throw new TypeError(
    "immutable model replay package invalid: " + code + (detail ? ":" + detail : ""),
  );
}

function equalValue(left, right) {
  return canonicalJson(left) === canonicalJson(right);
}

function assertExact(value, keys, code) {
  if (!isPlainObject(value) || !exactKeys(value, keys)) fail(code);
}

function assertSafeInteger(value, code, { minimum = 0, maximum = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) fail(code);
}

function assertStringArray(value, code) {
  if (!Array.isArray(value)
    || value.some((item) => typeof item !== "string")
    || new Set(value).size !== value.length) {
    fail(code);
  }
}

function assertCodexIdentity(value, code) {
  if (!equalValue(value, MODEL_REPLAY_TRUST_POLICY.codexCli)) fail(code);
}

function hashCanonicalLine(value) {
  return sha256Bytes(Buffer.from(canonicalJson(value) + "\n"));
}

function expectedTreePaths() {
  const paths = [
    "app-model-replay.json",
    "contract.json",
    "evaluation.json",
    "inputs-manifest.json",
    "output-schema.json",
  ];
  for (const role of MODEL_REPLAY_TRUST_POLICY.roles) {
    paths.push("inputs/" + role.role + ".md");
    for (const setting of SETTINGS) {
      paths.push("runs/" + role.role + "/" + setting + "/run-metadata.json");
      paths.push("runs/" + role.role + "/" + setting + "/stderr.txt");
      paths.push("runs/" + role.role + "/" + setting + "/transcript.jsonl");
    }
  }
  return paths.sort();
}

function expectedSourcePaths() {
  return [
    "tools/model-replay.mjs",
    ...MODEL_REPLAY_TRUST_POLICY.roles.map((role) => role.promptPath),
  ].sort();
}

function assertSafeRelativePath(value, code) {
  if (typeof value !== "string"
    || value.length < 1
    || value.length > 240
    || value.includes("\\")
    || path.posix.isAbsolute(value)
    || value.split("/").some((part) => !part || part === "." || part === "..")
    || !/^[A-Za-z0-9._/-]+$/.test(value)) {
    fail(code, String(value));
  }
}

function readBoundedRegularFile(filePath) {
  const noFollow = fs.constants.O_NOFOLLOW || 0;
  let descriptor;
  try {
    descriptor = fs.openSync(filePath, fs.constants.O_RDONLY | noFollow);
  } catch {
    fail("FILE_OPEN_FAILED", filePath);
  }
  try {
    const before = fs.fstatSync(descriptor);
    if (!before.isFile()) fail("NON_REGULAR_FILE", filePath);
    if (before.size < 0 || before.size > MAX_FILE_BYTES) {
      fail("FILE_SIZE_OUT_OF_BOUNDS", filePath);
    }
    const bytes = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    if (before.dev !== after.dev
      || before.ino !== after.ino
      || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs
      || bytes.length !== before.size) {
      fail("FILE_CHANGED_DURING_IMPORT", filePath);
    }
    return bytes;
  } finally {
    fs.closeSync(descriptor);
  }
}

function listReplayTree(directory) {
  let rootStat;
  try {
    rootStat = fs.lstatSync(directory);
  } catch {
    fail("REPLAY_DIRECTORY_UNREADABLE", directory);
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    fail("REPLAY_DIRECTORY_NOT_REAL", directory);
  }
  const files = [];
  const visit = (absolute, relative) => {
    const entries = fs.readdirSync(absolute, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const childRelative = relative ? relative + "/" + entry.name : entry.name;
      assertSafeRelativePath(childRelative, "UNSAFE_TREE_PATH");
      const childAbsolute = path.join(absolute, entry.name);
      if (entry.isSymbolicLink()) fail("SYMLINK_PROHIBITED", childRelative);
      if (entry.isDirectory()) {
        visit(childAbsolute, childRelative);
      } else if (entry.isFile()) {
        files.push(childRelative);
      } else {
        fail("NON_REGULAR_TREE_ENTRY", childRelative);
      }
    }
  };
  visit(directory, "");
  return files.sort();
}

function assertDirectoryNoSymlink(directory, code) {
  let stat;
  try {
    stat = fs.lstatSync(directory);
  } catch {
    fail(code, directory);
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail(code, directory);
}

function assertContainedSourcePath(root, relativePath) {
  const resolvedRoot = path.resolve(root);
  assertDirectoryNoSymlink(resolvedRoot, "PROMPT_ROOT_NOT_REAL");
  let cursor = resolvedRoot;
  for (const part of relativePath.split("/").slice(0, -1)) {
    cursor = path.join(cursor, part);
    assertDirectoryNoSymlink(cursor, "PROMPT_PARENT_NOT_REAL");
  }
  const resolved = path.resolve(resolvedRoot, relativePath);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    fail("PROMPT_PATH_ESCAPES_ROOT", relativePath);
  }
  return resolved;
}

function encodeFileEntry(relativePath, bytes) {
  return {
    path: relativePath,
    byteLength: bytes.length,
    sha256: sha256Bytes(bytes),
    contentBase64: bytes.toString("base64"),
  };
}

function decodeFileEntries(entries, expectedPaths, label) {
  if (!Array.isArray(entries)
    || entries.length > MAX_FILE_COUNT
    || entries.length !== expectedPaths.length) {
    fail(label + "_CLOSURE_INVALID");
  }
  const paths = entries.map((entry) => entry?.path);
  if (!equalValue(paths, expectedPaths)) fail(label + "_CLOSURE_INVALID");
  const result = new Map();
  let totalBytes = 0;
  for (const entry of entries) {
    assertExact(entry, FILE_ENTRY_KEYS, label + "_ENTRY_SHAPE_INVALID");
    assertSafeRelativePath(entry.path, label + "_PATH_INVALID");
    assertSafeInteger(entry.byteLength, label + "_LENGTH_INVALID", {
      maximum: MAX_FILE_BYTES,
    });
    if (!isHash(entry.sha256)
      || typeof entry.contentBase64 !== "string"
      || entry.contentBase64.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 4) {
      fail(label + "_ENTRY_INVALID", entry.path);
    }
    const bytes = Buffer.from(entry.contentBase64, "base64");
    if (bytes.toString("base64") !== entry.contentBase64
      || bytes.length !== entry.byteLength
      || sha256Bytes(bytes) !== entry.sha256) {
      fail(label + "_HASH_INVALID", entry.path);
    }
    totalBytes += bytes.length;
    if (totalBytes > MAX_TOTAL_BYTES) fail("PACKAGE_BYTES_EXCEEDED");
    result.set(entry.path, bytes);
  }
  return { files: result, totalBytes };
}

function parseJsonFile(files, relativePath, code, { canonicalLine = false } = {}) {
  const bytes = files.get(relativePath);
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    fail(code, relativePath);
  }
  if (canonicalLine && !bytes.equals(Buffer.from(canonicalJson(value) + "\n"))) {
    fail("PRODUCER_JSON_NOT_CANONICAL", relativePath);
  }
  return value;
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

function splitReplayInput(value, role) {
  const fixtureStart = "Fixture:\n~~~json\n";
  const fixtureEnd = "\n~~~\n\nField rules:";
  const start = value.indexOf(fixtureStart);
  const end = value.indexOf(fixtureEnd, start + fixtureStart.length);
  if (start < 0
    || end < 0
    || value.indexOf(fixtureStart, start + 1) >= 0
    || value.indexOf(fixtureEnd, end + 1) >= 0) {
    fail("INPUT_TEMPLATE_INVALID", role);
  }
  let fixture;
  try {
    fixture = JSON.parse(value.slice(start + fixtureStart.length, end));
  } catch {
    fail("INPUT_FIXTURE_JSON_INVALID", role);
  }
  return {
    fixture,
    template: value.slice(0, start + fixtureStart.length)
      + "<FIXTURE>"
      + value.slice(end),
  };
}

function assertExpectedOutcome(expected, role) {
  assertExact(expected, EXPECTED_FIELDS, "CONTRACT_EXPECTED_SHAPE_INVALID");
  if (typeof expected.decision !== "string" || expected.decision.length < 1) {
    fail("CONTRACT_DECISION_INVALID", role);
  }
  for (const field of ["claimEventIds", "deferEventIds", "proposalKinds"]) {
    assertStringArray(expected[field], "CONTRACT_ARRAY_INVALID:" + role + ":" + field);
  }
  for (const field of [
    "deterministicFreshnessSurfaceCount",
    "governedReleaseSurfaceCount",
    "auditSampleCount",
    "governedReleaseFullPassCount",
  ]) {
    if (expected[field] !== null) {
      assertSafeInteger(expected[field], "CONTRACT_COUNT_INVALID:" + role + ":" + field);
    }
  }
  if (typeof expected.fullyCurrent !== "boolean"
    || typeof expected.requiresWorktree !== "boolean"
    || (expected.contractCanonicalHash !== null
      && !isHash(expected.contractCanonicalHash))) {
    fail("CONTRACT_EXPECTED_VALUE_INVALID", role);
  }
}

function assertContract(contract) {
  assertExact(contract, CONTRACT_KEYS, "CONTRACT_SHAPE_INVALID");
  if (contract.schemaVersion !== 1
    || contract.suiteId !== MODEL_REPLAY_TRUST_POLICY.suiteId
    || contract.minimumPassingScore !== 100
    || contract.maximumAllowedRegression !== 5
    || typeof contract.purpose !== "string"
    || contract.purpose.length < 1
    || !Array.isArray(contract.roles)
    || contract.roles.length !== MODEL_REPLAY_TRUST_POLICY.roles.length) {
    fail("CONTRACT_HEADER_INVALID");
  }
  contract.roles.forEach((item, index) => {
    const trusted = MODEL_REPLAY_TRUST_POLICY.roles[index];
    assertExact(item, CONTRACT_ROLE_KEYS, "CONTRACT_ROLE_SHAPE_INVALID");
    if (item.role !== trusted.role || item.promptFile !== trusted.promptPath) {
      fail("CONTRACT_ROLE_PROMPT_MAPPING_INVALID", String(index));
    }
    if (!isPlainObject(item.fixture)) fail("CONTRACT_FIXTURE_INVALID", item.role);
    assertExpectedOutcome(item.expected, item.role);
    for (const settingName of SETTINGS) {
      assertExact(
        item[settingName],
        SETTING_KEYS,
        "CONTRACT_SETTING_SHAPE_INVALID:" + item.role + ":" + settingName,
      );
      if (!equalValue(item[settingName], trusted[settingName])) {
        fail("CONTRACT_SETTING_UNTRUSTED", item.role + ":" + settingName);
      }
    }
  });
}

function assertManifest(manifest, contract, treeFiles, sourceFiles) {
  assertExact(manifest, MANIFEST_KEYS, "INPUTS_MANIFEST_SHAPE_INVALID");
  if (manifest.schemaVersion !== 1
    || manifest.replayProtocolVersion !== MODEL_REPLAY_TRUST_POLICY.replayProtocolVersion
    || manifest.suiteId !== MODEL_REPLAY_TRUST_POLICY.suiteId
    || !isHash(manifest.suiteHash)
    || !isHash(manifest.contractHash)
    || !isHash(manifest.outputSchemaHash)
    || !isHash(manifest.harnessHash)) {
    fail("INPUTS_MANIFEST_HEADER_INVALID");
  }
  assertCodexIdentity(manifest.codexCli, "CODEX_IDENTITY_UNTRUSTED");
  if (manifest.contractHash !== hashCanonicalLine(contract)) {
    fail("CONTRACT_HASH_MISMATCH");
  }
  const schema = parseJsonFile(
    treeFiles,
    "output-schema.json",
    "OUTPUT_SCHEMA_JSON_INVALID",
    { canonicalLine: true },
  );
  if (!equalValue(schema, outputSchema(contract))
    || manifest.outputSchemaHash !== hashCanonicalLine(schema)) {
    fail("OUTPUT_SCHEMA_HASH_MISMATCH");
  }
  const harness = sourceFiles.get("tools/model-replay.mjs");
  if (manifest.harnessHash !== sha256Bytes(harness)) {
    fail("HARNESS_HASH_MISMATCH");
  }
  if (!Array.isArray(manifest.roles)
    || manifest.roles.length !== contract.roles.length) {
    fail("INPUTS_MANIFEST_ROLE_CLOSURE_INVALID");
  }
  manifest.roles.forEach((roleManifest, index) => {
    const item = contract.roles[index];
    assertExact(roleManifest, MANIFEST_ROLE_KEYS, "MANIFEST_ROLE_SHAPE_INVALID");
    if (roleManifest.role !== item.role || roleManifest.promptPath !== item.promptFile) {
      fail("MANIFEST_ROLE_MAPPING_INVALID", String(index));
    }
    for (const field of ["promptHash", "inputHash"]) {
      if (!isHash(roleManifest[field])) {
        fail("MANIFEST_ROLE_HASH_INVALID", item.role + ":" + field);
      }
    }
    const promptBytes = sourceFiles.get(item.promptFile);
    if (roleManifest.promptHash !== sha256Bytes(promptBytes)) {
      fail("PROMPT_HASH_MISMATCH", item.role);
    }
    const inputBytes = treeFiles.get("inputs/" + item.role + ".md");
    const actualInput = splitReplayInput(inputBytes.toString("utf8"), item.role);
    const expectedInput = splitReplayInput(
      replayInput(item, promptBytes.toString("utf8")),
      item.role,
    );
    if (roleManifest.inputHash !== sha256Bytes(inputBytes)
      || actualInput.template !== expectedInput.template
      || !equalValue(actualInput.fixture, item.fixture)) {
      fail("INPUT_HASH_MISMATCH", item.role);
    }
  });
  const { suiteHash, ...definition } = manifest;
  if (suiteHash !== hashCanonicalLine(definition)) fail("SUITE_HASH_MISMATCH");
  return schema;
}

function normalizeForScore(field, value) {
  return ["claimEventIds", "deferEventIds", "proposalKinds"].includes(field)
    && Array.isArray(value)
    ? [...value].sort()
    : value;
}

function validateOutputShape(value, role) {
  assertExact(value, OUTPUT_FIELDS, "RUN_OUTPUT_SHAPE_INVALID:" + role);
  if (!MODEL_REPLAY_TRUST_POLICY.roles.some((item) => item.role === value.role)
    || typeof value.decision !== "string"
    || value.decision.length < 1
    || typeof value.explanation !== "string"
    || value.explanation.length < 1
    || value.explanation.length > 600
    || typeof value.fullyCurrent !== "boolean"
    || typeof value.requiresWorktree !== "boolean") {
    fail("RUN_OUTPUT_VALUE_INVALID", role);
  }
  for (const field of ["claimEventIds", "deferEventIds", "proposalKinds"]) {
    assertStringArray(value[field], "RUN_OUTPUT_ARRAY_INVALID:" + role + ":" + field);
  }
  for (const field of [
    "deterministicFreshnessSurfaceCount",
    "governedReleaseSurfaceCount",
    "auditSampleCount",
    "governedReleaseFullPassCount",
  ]) {
    if (value[field] !== null) {
      assertSafeInteger(value[field], "RUN_OUTPUT_COUNT_INVALID:" + role + ":" + field);
    }
  }
  if (value.contractCanonicalHash !== null && !isHash(value.contractCanonicalHash)) {
    fail("RUN_OUTPUT_HASH_INVALID", role);
  }
}

function inspectTranscript(bytes, role, settingName) {
  const counts = {
    threadStarted: 0,
    turnStarted: 0,
    turnCompleted: 0,
    agentMessages: 0,
  };
  let finalText = "";
  let usage = null;
  const lines = bytes.toString("utf8").split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trim()) continue;
    let event;
    try {
      event = JSON.parse(lines[index]);
    } catch {
      fail("TRANSCRIPT_JSON_INVALID", role + ":" + settingName + ":" + (index + 1));
    }
    if (!isPlainObject(event)
      || typeof event.type !== "string"
      || !SAFE_TRANSCRIPT_EVENT_TYPES.has(event.type)) {
      fail("TRANSCRIPT_DISALLOWED_EVENT", role + ":" + settingName);
    }
    if (event.type === "thread.started") counts.threadStarted += 1;
    if (event.type === "turn.started") counts.turnStarted += 1;
    if (event.type === "turn.completed") {
      counts.turnCompleted += 1;
      usage = event.usage;
    }
    if (event.type.startsWith("item.")) {
      if (!isPlainObject(event.item)
        || !SAFE_TRANSCRIPT_ITEM_TYPES.has(event.item.type)) {
        fail("TRANSCRIPT_DISALLOWED_TOOL_OR_COMMAND", role + ":" + settingName);
      }
      if (event.item.type === "agent_message" && event.type === "item.completed") {
        counts.agentMessages += 1;
        if (typeof event.item.text !== "string") {
          fail("TRANSCRIPT_AGENT_OUTPUT_INVALID", role + ":" + settingName);
        }
        finalText = event.item.text;
      }
    }
  }
  if (counts.threadStarted !== 1
    || counts.turnStarted !== 1
    || counts.turnCompleted !== 1
    || counts.agentMessages !== 1) {
    fail("TRANSCRIPT_EVENT_CLOSURE_INVALID", role + ":" + settingName);
  }
  assertUsage(usage, "TRANSCRIPT_USAGE_INVALID:" + role + ":" + settingName);
  return { finalText, usage };
}

function assertUsage(value, code) {
  assertExact(value, USAGE_KEYS, code);
  for (const key of USAGE_KEYS) {
    assertSafeInteger(value[key], code + ":" + key, { maximum: 100_000_000 });
  }
}

function scoreRun(item, parsed) {
  const expected = { role: item.role, ...item.expected };
  const fields = Object.keys(expected);
  const checks = fields.map((field) => {
    const actual = normalizeForScore(field, parsed[field]);
    const target = normalizeForScore(field, expected[field]);
    return {
      field,
      pass: equalValue(actual, target),
      expected: target,
      actual,
    };
  });
  const passedFields = checks.filter((check) => check.pass).length;
  return {
    checks,
    fieldCount: checks.length,
    passedFields,
    score: Math.round((passedFields / checks.length) * 100),
  };
}

function assertMetadataChecks(actual, expected, role, settingName) {
  if (!Array.isArray(actual) || actual.length !== expected.length) {
    fail("RUN_CHECK_CLOSURE_INVALID", role + ":" + settingName);
  }
  const actualByField = new Map();
  for (const check of actual) {
    if (!isPlainObject(check)
      || !exactKeys(check, ["actual", "expected", "field", "pass"])
      || typeof check.field !== "string"
      || actualByField.has(check.field)) {
      fail("RUN_CHECK_SHAPE_INVALID", role + ":" + settingName);
    }
    actualByField.set(check.field, check);
  }
  for (const check of expected) {
    if (!equalValue(actualByField.get(check.field), check)) {
      fail("RUN_CHECK_MISMATCH", role + ":" + settingName + ":" + check.field);
    }
  }
}

function validateRun({
  treeFiles,
  manifest,
  item,
  settingName,
}) {
  const prefix = "runs/" + item.role + "/" + settingName + "/";
  const metadata = parseJsonFile(
    treeFiles,
    prefix + "run-metadata.json",
    "RUN_METADATA_JSON_INVALID",
    { canonicalLine: true },
  );
  assertExact(metadata, RUN_METADATA_KEYS, "RUN_METADATA_SHAPE_INVALID");
  const setting = item[settingName];
  const roleManifest = manifest.roles.find((role) => role.role === item.role);
  if (metadata.schemaVersion !== 1
    || metadata.suiteHash !== manifest.suiteHash
    || metadata.role !== item.role
    || metadata.settingName !== settingName
    || metadata.model !== setting.model
    || metadata.reasoningEffort !== setting.reasoningEffort
    || metadata.inputHash !== roleManifest.inputHash) {
    fail("RUN_IDENTITY_OR_CONFIG_MISMATCH", item.role + ":" + settingName);
  }
  assertCodexIdentity(
    metadata.codexCli,
    "RUN_CODEX_IDENTITY_UNTRUSTED:" + item.role + ":" + settingName,
  );
  if (!isCanonicalIso(metadata.startedAt)
    || !isCanonicalIso(metadata.completedAt)
    || Date.parse(metadata.completedAt) < Date.parse(metadata.startedAt)) {
    fail("RUN_LIFECYCLE_INVALID", item.role + ":" + settingName);
  }
  assertSafeInteger(
    metadata.durationMs,
    "RUN_DURATION_INVALID:" + item.role + ":" + settingName,
    { maximum: MAX_RUN_DURATION_MS },
  );
  if (Math.abs(
    Date.parse(metadata.completedAt) - Date.parse(metadata.startedAt) - metadata.durationMs,
  ) > 1) {
    fail("RUN_DURATION_MISMATCH", item.role + ":" + settingName);
  }
  if (metadata.exitCode !== 0
    || metadata.signal !== null
    || metadata.timedOut !== false
    || metadata.transcriptParseError !== null
    || metadata.parseError !== null
    || !Array.isArray(metadata.disallowedEventTypes)
    || metadata.disallowedEventTypes.length !== 0) {
    fail("RUN_EXECUTION_NOT_CLEAN", item.role + ":" + settingName);
  }
  const transcriptBytes = treeFiles.get(prefix + "transcript.jsonl");
  const stderrBytes = treeFiles.get(prefix + "stderr.txt");
  if (metadata.transcriptHash !== sha256Bytes(transcriptBytes)
    || metadata.stderrHash !== sha256Bytes(stderrBytes)) {
    fail("RUN_ARTIFACT_HASH_MISMATCH", item.role + ":" + settingName);
  }
  const inspection = inspectTranscript(transcriptBytes, item.role, settingName);
  if (!isHash(metadata.finalOutputHash)
    || metadata.finalOutputHash !== sha256Bytes(Buffer.from(inspection.finalText))
    || !equalValue(metadata.usage, inspection.usage)) {
    fail("RUN_TRANSCRIPT_BINDING_MISMATCH", item.role + ":" + settingName);
  }
  assertUsage(metadata.usage, "RUN_USAGE_INVALID:" + item.role + ":" + settingName);
  let parsed;
  try {
    parsed = JSON.parse(inspection.finalText);
  } catch {
    fail("RUN_FINAL_OUTPUT_JSON_INVALID", item.role + ":" + settingName);
  }
  validateOutputShape(parsed, item.role);
  if (!equalValue(metadata.parsed, parsed)) {
    fail("RUN_PARSED_OUTPUT_MISMATCH", item.role + ":" + settingName);
  }
  const scored = scoreRun(item, parsed);
  if (metadata.score !== scored.score
    || metadata.passedFields !== scored.passedFields
    || metadata.fieldCount !== scored.fieldCount) {
    fail("RUN_SCORE_MISMATCH", item.role + ":" + settingName);
  }
  assertMetadataChecks(metadata.checks, scored.checks, item.role, settingName);
  return metadata;
}

function comparisonSetting(run) {
  return {
    model: run.model,
    reasoningEffort: run.reasoningEffort,
    score: run.score,
    usage: run.usage,
    durationMs: run.durationMs,
    exitCode: run.exitCode,
  };
}

function validateEvaluation(treeFiles, manifest, contract, runs) {
  const evaluation = parseJsonFile(
    treeFiles,
    "evaluation.json",
    "EVALUATION_JSON_INVALID",
    { canonicalLine: true },
  );
  assertExact(evaluation, EVALUATION_KEYS, "EVALUATION_SHAPE_INVALID");
  if (evaluation.schemaVersion !== 1
    || evaluation.suiteHash !== manifest.suiteHash
    || evaluation.minimumPassingScore !== contract.minimumPassingScore
    || evaluation.maximumAllowedRegression !== contract.maximumAllowedRegression
    || evaluation.expectedRunCount !== 10
    || evaluation.completedRunCount !== 10
    || evaluation.validated !== true) {
    fail("EVALUATION_HEADER_INVALID");
  }
  assertCodexIdentity(evaluation.codexCli, "EVALUATION_CODEX_IDENTITY_UNTRUSTED");
  if (!Array.isArray(evaluation.comparisons)
    || evaluation.comparisons.length !== MODEL_REPLAY_TRUST_POLICY.roles.length) {
    fail("EVALUATION_COMPARISON_CLOSURE_INVALID");
  }
  evaluation.comparisons.forEach((comparison, index) => {
    const item = contract.roles[index];
    const previous = runs.get(item.role + ":previous");
    const current = runs.get(item.role + ":current");
    assertExact(comparison, COMPARISON_KEYS, "EVALUATION_COMPARISON_SHAPE_INVALID");
    assertExact(
      comparison.previous,
      COMPARISON_SETTING_KEYS,
      "EVALUATION_PREVIOUS_SHAPE_INVALID",
    );
    assertExact(
      comparison.current,
      COMPARISON_SETTING_KEYS,
      "EVALUATION_CURRENT_SHAPE_INVALID",
    );
    const regression = previous.score - current.score;
    const expected = {
      role: item.role,
      inputHash: manifest.roles[index].inputHash,
      previous: comparisonSetting(previous),
      current: comparisonSetting(current),
      regression,
      validated: previous.exitCode === 0
        && current.exitCode === 0
        && current.score >= contract.minimumPassingScore
        && regression <= contract.maximumAllowedRegression,
    };
    if (!equalValue(comparison, expected) || comparison.validated !== true) {
      fail("EVALUATION_COMPARISON_MISMATCH", item.role);
    }
  });
  return evaluation;
}

function configurationHash(contract, settingName) {
  return sha256Canonical(contract.roles.map((item) => ({
    role: item.role,
    model: item[settingName].model,
    reasoningEffort: item[settingName].reasoningEffort,
  })));
}

function validateAppSummary(treeFiles, manifest, contract, evaluation, runs) {
  const summary = parseJsonFile(
    treeFiles,
    "app-model-replay.json",
    "APP_REPLAY_SUMMARY_JSON_INVALID",
  );
  assertExact(summary, REPLAY_SUMMARY_KEYS, "APP_REPLAY_SUMMARY_SHAPE_INVALID");
  const latestCompletedAt = Math.max(
    ...[...runs.values()].map((run) => Date.parse(run.completedAt)),
  );
  if (summary.schemaVersion !== REPLAY_SCHEMA_VERSION
    || summary.type !== REPLAY_TYPE
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(summary.replayId || "")
    || !summary.replayId.endsWith(manifest.suiteHash.slice(0, 16))
    || !isCanonicalIso(summary.generatedAt)
    || Date.parse(summary.generatedAt) < latestCompletedAt - 1000
    || Date.parse(summary.generatedAt) > latestCompletedAt + 5 * 60 * 1000
    || summary.immutableInputHash !== manifest.suiteHash
    || summary.oldConfigurationHash !== configurationHash(contract, "previous")
    || summary.newConfigurationHash !== configurationHash(contract, "current")
    || summary.oldConfigurationHash === summary.newConfigurationHash
    || summary.caseDenominator !== evaluation.comparisons.length
    || summary.casePassCount !== evaluation.comparisons.filter(
      (comparison) => comparison.validated,
    ).length
    || summary.criticalRegressionCount !== evaluation.comparisons.filter(
      (comparison) => !comparison.validated,
    ).length
    || summary.result !== "PASS") {
    fail("APP_REPLAY_SUMMARY_MISMATCH");
  }
  return summary;
}

function validateReplaySemantics(treeFiles, sourceFiles) {
  const contract = parseJsonFile(
    treeFiles,
    "contract.json",
    "CONTRACT_JSON_INVALID",
    { canonicalLine: true },
  );
  assertContract(contract);
  const manifest = parseJsonFile(
    treeFiles,
    "inputs-manifest.json",
    "INPUTS_MANIFEST_JSON_INVALID",
    { canonicalLine: true },
  );
  assertManifest(manifest, contract, treeFiles, sourceFiles);
  const runs = new Map();
  for (const item of contract.roles) {
    for (const settingName of SETTINGS) {
      runs.set(
        item.role + ":" + settingName,
        validateRun({ treeFiles, manifest, item, settingName }),
      );
    }
  }
  if (runs.size !== 10) fail("RUN_CLOSURE_INVALID");
  const evaluation = validateEvaluation(treeFiles, manifest, contract, runs);
  const summary = validateAppSummary(
    treeFiles,
    manifest,
    contract,
    evaluation,
    runs,
  );
  return { summary, suiteHash: manifest.suiteHash };
}

function createCapability(serialized, semantic) {
  const capability = deepFreeze({
    package: deepFreeze(serialized),
    summary: deepFreeze(structuredClone(semantic.summary)),
    suiteHash: semantic.suiteHash,
  });
  CAPABILITIES.add(capability);
  CAPABILITY_ORIGINS.set(capability, "serialized");
  return capability;
}

export function validateSerializedImmutableModelReplayPackage(value) {
  assertExact(value, PACKAGE_KEYS, "PACKAGE_SHAPE_INVALID");
  if (value.schemaVersion !== PACKAGE_SCHEMA_VERSION || value.type !== PACKAGE_TYPE) {
    fail("PACKAGE_HEADER_INVALID");
  }
  if (!isHash(value.treeCanonicalHash) || !isHash(value.packageCanonicalHash)) {
    fail("PACKAGE_HASH_SHAPE_INVALID");
  }
  const { packageCanonicalHash, ...packageBase } = value;
  if (packageCanonicalHash !== sha256Canonical(packageBase)) {
    fail("PACKAGE_CANONICAL_HASH_INVALID");
  }
  const decodedTree = decodeFileEntries(value.files, expectedTreePaths(), "TREE");
  const decodedSources = decodeFileEntries(
    value.sourceFiles,
    expectedSourcePaths(),
    "SOURCE",
  );
  if (decodedTree.totalBytes + decodedSources.totalBytes > MAX_TOTAL_BYTES) {
    fail("PACKAGE_BYTES_EXCEEDED");
  }
  const treeDescriptors = value.files.map(({ path: relativePath, byteLength, sha256 }) => ({
    path: relativePath,
    byteLength,
    sha256,
  }));
  if (value.treeCanonicalHash !== sha256Canonical(treeDescriptors)) {
    fail("TREE_CANONICAL_HASH_INVALID");
  }
  const semantic = validateReplaySemantics(decodedTree.files, decodedSources.files);
  return createCapability(structuredClone(value), semantic);
}

export function importImmutableModelReplayDirectory({
  directory,
  harnessPath,
  promptRoot,
} = {}) {
  if (typeof directory !== "string"
    || typeof harnessPath !== "string"
    || typeof promptRoot !== "string") {
    fail("IMPORT_PATHS_REQUIRED");
  }
  const resolvedDirectory = path.resolve(directory);
  const actualPaths = listReplayTree(resolvedDirectory);
  const expectedPaths = expectedTreePaths();
  if (!equalValue(actualPaths, expectedPaths)) fail("TREE_CLOSURE_INVALID");
  const files = actualPaths.map((relativePath) =>
    encodeFileEntry(relativePath, readBoundedRegularFile(
      path.join(resolvedDirectory, relativePath),
    )));
  const resolvedHarness = path.resolve(harnessPath);
  const harnessStat = fs.lstatSync(resolvedHarness);
  if (!harnessStat.isFile() || harnessStat.isSymbolicLink()) {
    fail("HARNESS_FILE_NOT_REAL");
  }
  const sourceFiles = [
    encodeFileEntry("tools/model-replay.mjs", readBoundedRegularFile(resolvedHarness)),
  ];
  for (const role of MODEL_REPLAY_TRUST_POLICY.roles) {
    const promptPath = assertContainedSourcePath(promptRoot, role.promptPath);
    const promptStat = fs.lstatSync(promptPath);
    if (!promptStat.isFile() || promptStat.isSymbolicLink()) {
      fail("PROMPT_FILE_NOT_REAL", role.role);
    }
    sourceFiles.push(
      encodeFileEntry(role.promptPath, readBoundedRegularFile(promptPath)),
    );
  }
  sourceFiles.sort((left, right) => left.path.localeCompare(right.path));
  const treeDescriptors = files.map(({ path: relativePath, byteLength, sha256 }) => ({
    path: relativePath,
    byteLength,
    sha256,
  }));
  const packageBase = {
    schemaVersion: PACKAGE_SCHEMA_VERSION,
    type: PACKAGE_TYPE,
    treeCanonicalHash: sha256Canonical(treeDescriptors),
    files,
    sourceFiles,
  };
  const serialized = {
    ...packageBase,
    packageCanonicalHash: sha256Canonical(packageBase),
  };
  const capability = validateSerializedImmutableModelReplayPackage(serialized);
  CAPABILITY_ORIGINS.set(capability, "directory");
  if (path.basename(resolvedDirectory) !== capability.suiteHash) {
    fail("SUITE_DIRECTORY_NAME_MISMATCH");
  }
  return capability;
}

export function serializeImmutableModelReplayCapability(capability) {
  if (!CAPABILITIES.has(capability)) {
    fail("CAPABILITY_REQUIRED");
  }
  return structuredClone(capability.package);
}

export function validateImmutableModelReplayCapability(
  capability,
  { generatedAt, requireDirectory = false } = {},
) {
  const errors = [];
  if (!CAPABILITIES.has(capability)) return ["MODEL_REPLAY_CAPABILITY_REQUIRED"];
  if (requireDirectory && CAPABILITY_ORIGINS.get(capability) !== "directory") {
    errors.push("MODEL_REPLAY_DIRECTORY_CAPABILITY_REQUIRED");
  }
  if (generatedAt
    && (!isCanonicalIso(generatedAt)
      || Date.parse(capability.summary.generatedAt) > Date.parse(generatedAt))) {
    errors.push("MODEL_REPLAY_LIFECYCLE_INVALID");
  }
  return errors;
}
