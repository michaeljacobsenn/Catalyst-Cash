// What a staged Worker artifact is allowed to contain, and which files the
// verifier looks at.
//
// Extracted because the verifier was reading its own policy out of the staged
// manifest: which configuration to check, which suffixes to exclude from the
// content hash, which modules were required. A manifest is written by whoever
// staged the artifact, so letting it answer those questions let it point the
// checks somewhere other than the bytes the tool receives — check `checked.toml`
// while Wrangler reads `wrangler.toml`, or hide an extra executable file behind
// a caller-chosen exclusion.
//
// So the policy lives here, in code, next to the constant the invocation itself
// uses. Manifest fields are claims to be compared against this, never the
// source of it.

const CONFIG_NAME = "wrangler.toml";
const SOURCE_CONFIG = "worker/wrangler.release.toml";
const ENTRYPOINT = "index.js";
const MAIN_LINE = /^main\s*=.*$/gm;
// Reported for a reader of the manifest; the byte comparison is what enforces.
const REPORTED_SETTINGS = ["name", "main", "compatibility_date", "compatibility_flags",
  "workers_dev", "preview_urls", "upload_source_maps"];

/**
 * The trusted contract for the worker artifact.
 *
 * Built inside a function rather than exported as a frozen literal: a top-level
 * table here is discovered as a semantic surface, which this is not.
 */
export function workerArtifactContract() {
  return {
    destination: "worker",
    configName: CONFIG_NAME,
    sourceConfigPath: SOURCE_CONFIG,
    entrypoint: ENTRYPOINT,
    // Uploaded. Every one must be present.
    requiredModules: [ENTRYPOINT],
    // Emitted by the build and deliberately not uploaded.
    buildOnly: [/^index\.js\.map$/, /^README\.md$/],
    // Applied when hashing build output, so the comparison matches the way the
    // attestation hashed it. Not caller-configurable. Both build-only outputs
    // are excluded: the sourcemap embeds the output directory and the README
    // embeds the build time.
    excludeSuffixes: [".map", ".md"],
  };
}

/** Every file the artifact directory may contain, and nothing else. */
export function allowedArtifactFiles(contract = workerArtifactContract()) {
  return [...contract.requiredModules, contract.configName].sort();
}

/** Classify one build output. Unsupported output is a refusal, not a shrug. */
export function classifyBuildOutput(name, contract = workerArtifactContract()) {
  if (contract.requiredModules.includes(name)) return "UPLOAD";
  if (contract.buildOnly.some((pattern) => pattern.test(name))) return "BUILD_ONLY";
  return "UNSUPPORTED";
}

/**
 * The staged configuration: the attested one, with its entrypoint pointed at
 * the staged module. Exactly one `main` key may exist, or the transformation is
 * ambiguous and refuses.
 */
export function stagedConfigFrom(sourceToml, contract = workerArtifactContract()) {
  const matches = String(sourceToml).match(MAIN_LINE) || [];
  if (matches.length !== 1) {
    throw new Error(`CONFIG_MAIN_AMBIGUOUS: expected exactly one top-level main key, found ${matches.length}`);
  }
  return String(sourceToml).replace(MAIN_LINE, `main = "${contract.entrypoint}"`);
}

/**
 * The exact invocation, so a caller cannot quietly deploy something else.
 *
 * Lives beside the contract rather than in the artifact module so the early
 * release-binding readiness check (preflight, attester) can evaluate the same
 * argv the stage and consume guards do without importing the artifact module,
 * which itself imports the preflight.
 */
export function workerPublishArgv({ mode = "dry-run", outDir = null } = {}) {
  const argv = ["deploy", "--no-bundle", "--config", CONFIG_NAME, "--keep-vars"];
  if (mode === "dry-run") argv.push("--dry-run", "--outdir", outDir || "emitted");
  else if (mode !== "publish") throw new Error(`INVALID_PUBLISH_MODE: ${mode}`);
  return argv;
}

/** Named settings, for the manifest to show what was bound. */
export function describeConfig(toml) {
  const described = {};
  for (const key of REPORTED_SETTINGS) {
    const found = new RegExp(`^${key}\\s*=\\s*(.+)$`, "m").exec(String(toml));
    described[key] = found ? found[1].trim() : null;
  }
  return described;
}

/** The entrypoint a configuration actually names, whatever else it says. */
export function configuredEntrypoint(toml) {
  const found = /^main\s*=\s*["']([^"']+)["']\s*$/m.exec(String(toml));
  return found ? found[1] : null;
}
