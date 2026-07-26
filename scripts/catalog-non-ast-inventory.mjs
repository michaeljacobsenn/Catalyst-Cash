import fs from "node:fs";
import path from "node:path";

export const NON_AST_ASSET_REGISTRY_PATH = "catalog/non-ast-maintained-assets.json";

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, expected) {
  if (!isPlainObject(value)) return false;
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && wanted.every((key, index) => actual[index] === key);
}

function validRepositoryPath(value) {
  return typeof value === "string"
    && value.length > 0
    && value.trim() === value
    && !value.includes("\\")
    && !path.posix.isAbsolute(value)
    && !value.split("/").includes("..");
}

function escapeRegex(character) {
  return /[\\^$.*+?()[\]{}|]/.test(character) ? `\\${character}` : character;
}

export function matchesMaintainedAssetGlob(pattern, candidate) {
  if (!validRepositoryPath(pattern) || !validRepositoryPath(candidate)) return false;
  let source = "^";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "*" && pattern[index + 1] === "*") {
      if (pattern[index + 2] === "/") {
        source += "(?:.*/)?";
        index += 2;
      } else {
        source += ".*";
        index += 1;
      }
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else {
      source += escapeRegex(character);
    }
  }
  return new RegExp(`${source}$`).test(candidate);
}

function readRegistry(root, errors) {
  const absolute = path.join(root, NON_AST_ASSET_REGISTRY_PATH);
  if (!fs.existsSync(absolute)) {
    errors.push(`Required ${NON_AST_ASSET_REGISTRY_PATH} is missing`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(absolute, "utf8"));
  } catch (error) {
    errors.push(`${NON_AST_ASSET_REGISTRY_PATH} is not valid JSON: ${error.message}`);
    return null;
  }
}

function validatePatternList(value, field, errors) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${field} must be a non-empty array`);
    return [];
  }
  const patterns = [];
  const seen = new Set();
  for (const [index, pattern] of value.entries()) {
    if (!validRepositoryPath(pattern)) {
      errors.push(`${field}[${index}] must be a safe repository-relative glob`);
      continue;
    }
    if (seen.has(pattern)) errors.push(`${field} duplicates ${pattern}`);
    seen.add(pattern);
    patterns.push(pattern);
  }
  return patterns;
}

function validateRegistry(registry, errors) {
  if (!exactKeys(registry, ["coveredElsewhere", "groups", "registryVersion", "scanRoots", "schemaVersion"])) {
    errors.push("non-AST asset registry must contain exactly coveredElsewhere, groups, registryVersion, scanRoots, schemaVersion");
    return { coveredElsewhere: [], groups: [], scanRoots: [] };
  }
  if (registry.schemaVersion !== 1) errors.push("non-AST asset registry schemaVersion must be 1");
  if (typeof registry.registryVersion !== "string" || !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(registry.registryVersion)) {
    errors.push("non-AST asset registry registryVersion must use YYYY-MM-DD.N");
  }

  const scanRoots = validatePatternList(registry.scanRoots, "scanRoots", errors);
  const groups = [];
  const ids = new Set();
  const signals = new Set();
  if (!Array.isArray(registry.groups) || registry.groups.length === 0) {
    errors.push("non-AST asset registry groups must be a non-empty array");
  } else {
    for (const [index, group] of registry.groups.entries()) {
      const field = `groups[${index}]`;
      const keys = ["id", "include", "signal", "surfaceId", ...(group?.exclude == null ? [] : ["exclude"])];
      if (!exactKeys(group, keys)) {
        errors.push(`${field} must contain exactly ${keys.join(", ")}`);
        continue;
      }
      if (typeof group.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(group.id)) {
        errors.push(`${field}.id must use lower-kebab-case`);
      }
      if (ids.has(group.id)) errors.push(`${field}.id duplicates ${group.id}`);
      ids.add(group.id);
      if (group.signal !== `asset-group:${group.id}`) {
        errors.push(`${field}.signal must equal asset-group:${group.id}`);
      }
      if (signals.has(group.signal)) errors.push(`${field}.signal duplicates ${group.signal}`);
      signals.add(group.signal);
      if (typeof group.surfaceId !== "string" || !/^[A-Z][A-Z0-9_]{2,95}$/.test(group.surfaceId)) {
        errors.push(`${field}.surfaceId must be an uppercase catalog surface id`);
      }
      const include = validatePatternList(group.include, `${field}.include`, errors);
      const exclude = group.exclude == null
        ? []
        : validatePatternList(group.exclude, `${field}.exclude`, errors);
      groups.push({ ...group, include, exclude });
    }
  }

  const coveredElsewhere = [];
  if (!Array.isArray(registry.coveredElsewhere)) {
    errors.push("non-AST asset registry coveredElsewhere must be an array");
  } else {
    for (const [index, coverage] of registry.coveredElsewhere.entries()) {
      const field = `coveredElsewhere[${index}]`;
      if (!exactKeys(coverage, ["coverage", "include", "reason"])) {
        errors.push(`${field} must contain exactly coverage, include, reason`);
        continue;
      }
      const include = validatePatternList(coverage.include, `${field}.include`, errors);
      for (const key of ["coverage", "reason"]) {
        if (typeof coverage[key] !== "string" || coverage[key].trim() !== coverage[key] || coverage[key].length < 12) {
          errors.push(`${field}.${key} must be a substantive trimmed string`);
        }
      }
      coveredElsewhere.push({ ...coverage, include });
    }
  }
  return { coveredElsewhere, groups, scanRoots };
}

function addDirectoryFiles(root, absolute, files, errors) {
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))) {
    const child = path.join(absolute, entry.name);
    const relative = toPosix(path.relative(root, child));
    if (entry.isSymbolicLink()) {
      errors.push(`NON_AST_SYMLINK_NOT_ALLOWED ${relative}`);
    } else if (entry.isDirectory()) {
      addDirectoryFiles(root, child, files, errors);
    } else if (entry.isFile()) {
      files.add(relative);
    } else {
      errors.push(`NON_AST_UNSUPPORTED_FILE_TYPE ${relative}`);
    }
  }
}

function enumerateScanRoots(root, scanRoots, errors) {
  const files = new Set();
  for (const relative of scanRoots) {
    const absolute = path.resolve(root, relative);
    const resolvedRelative = toPosix(path.relative(root, absolute));
    if (!resolvedRelative || resolvedRelative.startsWith("../") || path.isAbsolute(resolvedRelative)) {
      errors.push(`NON_AST_SCAN_ROOT_ESCAPE ${relative}`);
      continue;
    }
    if (!fs.existsSync(absolute)) {
      errors.push(`NON_AST_SCAN_ROOT_MISSING ${relative}`);
      continue;
    }
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) {
      errors.push(`NON_AST_SYMLINK_NOT_ALLOWED ${relative}`);
    } else if (stat.isDirectory()) {
      addDirectoryFiles(root, absolute, files, errors);
    } else if (stat.isFile()) {
      files.add(resolvedRelative);
    } else {
      errors.push(`NON_AST_UNSUPPORTED_FILE_TYPE ${relative}`);
    }
  }
  return [...files].sort((left, right) => left.localeCompare(right));
}

function matchesRule(rule, file) {
  return rule.include.some((pattern) => matchesMaintainedAssetGlob(pattern, file))
    && !(rule.exclude || []).some((pattern) => matchesMaintainedAssetGlob(pattern, file));
}

function requirePatternHits(patterns, files, field, errors) {
  for (const pattern of patterns) {
    if (!files.some((file) => matchesMaintainedAssetGlob(pattern, file))) {
      errors.push(`NON_AST_STALE_PATTERN ${field} ${pattern}`);
    }
  }
}

export function discoverNonAstMaintainedAssets(root) {
  const errors = [];
  const registry = readRegistry(root, errors);
  if (!registry) return { assets: [], errors, groups: [], registry: null };
  const policy = validateRegistry(registry, errors);
  const files = enumerateScanRoots(root, policy.scanRoots, errors);
  for (const [index, group] of policy.groups.entries()) {
    requirePatternHits(group.include, files, `groups[${index}].include`, errors);
  }
  for (const [index, coverage] of policy.coveredElsewhere.entries()) {
    requirePatternHits(coverage.include, files, `coveredElsewhere[${index}].include`, errors);
  }

  const groupFiles = new Map(policy.groups.map((group) => [group.id, []]));
  const assets = [];
  for (const file of files) {
    const matchingGroups = policy.groups.filter((group) => matchesRule(group, file));
    const matchingCoverage = policy.coveredElsewhere.filter((coverage) =>
      coverage.include.some((pattern) => matchesMaintainedAssetGlob(pattern, file)));
    if (matchingGroups.length + matchingCoverage.length === 0) {
      errors.push(`UNOWNED_NON_AST_MAINTAINED_ASSET ${file}`);
      continue;
    }
    if (matchingGroups.length + matchingCoverage.length > 1) {
      errors.push(`AMBIGUOUS_NON_AST_MAINTAINED_ASSET ${file}`);
      continue;
    }
    if (matchingGroups.length === 1) {
      const group = matchingGroups[0];
      groupFiles.get(group.id).push(file);
      assets.push({ path: file, signal: group.signal, surfaceId: group.surfaceId });
    }
  }

  const groups = policy.groups.map((group) => ({
    id: group.id,
    signal: group.signal,
    surfaceId: group.surfaceId,
    files: groupFiles.get(group.id).sort((left, right) => left.localeCompare(right)),
  }));
  for (const group of groups) {
    if (group.files.length === 0) errors.push(`EMPTY_NON_AST_ASSET_GROUP ${group.id}`);
  }
  return {
    assets: assets.sort((left, right) => left.path.localeCompare(right.path)),
    errors: [...new Set(errors)].sort((left, right) => left.localeCompare(right)),
    groups,
    registry,
  };
}
