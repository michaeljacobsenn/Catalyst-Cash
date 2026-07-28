import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { discoverNonAstMaintainedAssets } from "./catalog-non-ast-inventory.mjs";
import { discoverSemanticTables } from "./catalog-semantic-table-registry.mjs";
import { buildSurfaceInventoryMetrics } from "./catalog-surface-inventory.mjs";

const METADATA_KEYS = new Set([
  "version", "catalogVersion", "schemaVersion", "generatedAt", "reviewedAt",
  "catalogReviewedAt", "signature", "metadata",
]);
const SOURCE_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"]);
const MODULE_NAME_PATTERN = /(?:Catalog|Database|Registry)$/i;
const COLLECTION_DECLARATION_PATTERN = /^(?:export\s+)?(?:const|let|var)\s+([A-Z][A-Z0-9_]*)(?:\s*:\s*[^=\n]+)?\s*=\s*(?:\[|\{|Object\.freeze\s*\(\s*(?:\[|\{)|Object\.fromEntries\s*\(|new\s+(?:Map|Set)\s*\()/gm;
const IMPORT_PATTERN = /(?:\bimport\s*(?:[^"'`]*?\s+from\s*)?|\bexport\s+[^"'`]*?\s+from\s*|\bimport\s*\(|\brequire\s*\()\s*["'`]([^"'`]+)["'`]/g;
const REQUIRED_MODULE_ROOTS = [
  "src/modules/issuerBoosts.ts",
  "src/modules/negotiation.js",
];
const REQUIRED_INPUT_ROOTS = [
  "catalog/evidence/source-coverage-baseline.json",
  "catalog/non-ast-maintained-assets.json",
  "catalog/stale-table-registry.json",
  "scripts/card-art/sources.json",
  "scripts/loyalty-logos/sources.json",
];
const RESOLUTION_EXTENSIONS = [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".json"];

export function toPosix(value) {
  return value.split(path.sep).join("/");
}

function relativePath(root, filePath) {
  return toPosix(path.relative(root, filePath));
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function ownDataKeys(payload) {
  return isPlainObject(payload)
    ? Object.keys(payload).filter((key) => !METADATA_KEYS.has(key))
    : [];
}

function walkFiles(directory, predicate) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(absolute, predicate));
    else if (entry.isFile() && predicate(absolute)) files.push(absolute);
  }
  return files;
}

function findDelimitedBlock(source, bindingName, open, close) {
  const bindingIndex = source.search(new RegExp(`\\b${bindingName}\\s*=`));
  if (bindingIndex < 0) return null;
  const openIndex = source.indexOf(open, bindingIndex);
  if (openIndex < 0) return null;
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let index = openIndex; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'" || character === "`") {
      quote = character;
      continue;
    }
    if (character === open) depth += 1;
    else if (character === close && --depth === 0) return source.slice(openIndex + 1, index);
  }
  return null;
}

function quotedStringValues(block) {
  return typeof block === "string"
    ? [...block.matchAll(/["']([A-Z][A-Z0-9_]*)["']/g)].map((match) => match[1])
    : [];
}

function isCatalogCollectionName(name, filePath) {
  if (/(?:CATALOG|DATABASE|REGISTRY)/.test(name)) return true;
  if (/^VALUATIONS(?:_|$)/.test(name)) return true;
  if (/^PUBLIC_[A-Z0-9_]*(?:OFFERS|BONUSES|INCENTIVES)(?:_|$)/.test(name)) return true;
  if (/^POPULAR_(?:STOCKS|FUNDS|CRYPTO)$/.test(name)) return true;
  if (["CARD_PRODUCT_VISUAL_THEMES", "BUNDLED_LOYALTY_PROGRAM_LOGOS", "BUNDLED_IDLE_CASH_RATE_POLICY", "CANCELLATION_LINKS", "CARD_ART_MANIFEST"].includes(name)) return true;
  return name === "BASELINE" && path.basename(filePath).startsWith("merchantMap.");
}

function addSignal(signals, signal, origin) {
  if (!signals.has(signal)) signals.set(signal, new Set());
  signals.get(signal).add(origin);
}

function discoverMirroredPayload(root, relativePaths, signals, errors) {
  const payloads = [];
  for (const relative of relativePaths) {
    const absolute = path.join(root, relative);
    if (!fs.existsSync(absolute)) {
      errors.push(`Required catalog payload is missing: ${relative}`);
      continue;
    }
    try {
      const payload = readJson(absolute);
      if (!isPlainObject(payload)) {
        errors.push(`${relative} must contain a JSON object`);
        continue;
      }
      const keys = ownDataKeys(payload).sort();
      payloads.push({ relative, keys });
      for (const key of keys) addSignal(signals, `payload:${key}`, relative);
    } catch (error) {
      errors.push(`${relative} is not valid JSON: ${error.message}`);
    }
  }
  const baseline = payloads[0];
  for (const candidate of payloads.slice(1)) {
    if (JSON.stringify(candidate.keys) !== JSON.stringify(baseline.keys)) {
      errors.push(`${candidate.relative} catalog surface keys do not match ${baseline.relative}`);
    }
  }
}

function discoverPayloadSignals(root, signals, errors) {
  discoverMirroredPayload(root, ["public/data/catalog.json", "site/data/catalog.json"], signals, errors);
  discoverMirroredPayload(root, ["public/data/merchants.json", "site/data/merchants.json"], signals, errors);
  const known = new Set(["catalog.json", "merchants.json"]);
  const extra = new Set();
  for (const directory of ["public/data", "site/data"]) {
    const absolute = path.join(root, directory);
    if (!fs.existsSync(absolute)) continue;
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".json") && !known.has(entry.name)) extra.add(entry.name);
    }
  }
  for (const name of [...extra].sort()) {
    discoverMirroredPayload(root, [`public/data/${name}`, `site/data/${name}`], signals, errors);
  }

  const sectionsDirectory = path.join(root, "catalog/sections");
  if (!fs.existsSync(sectionsDirectory)) errors.push("Required catalog/sections directory is missing");
  else {
    for (const file of walkFiles(sectionsDirectory, (candidate) => candidate.endsWith(".json"))) {
      const relative = relativePath(root, file);
      const key = path.basename(file, ".json").replace(/[^a-zA-Z0-9]+/g, "_").toUpperCase();
      addSignal(signals, `payload:${key}`, relative);
    }
  }

  const declarations = [
    ["src/modules/ota.js", "CATALOG_ENDPOINT_PAYLOAD_KEYS", "[", "]"],
    ["shared/otaDataSections.js", "OTA_DATA_SECTION_KEYS", "{", "}"],
  ];
  for (const [relative, binding, open, close] of declarations) {
    const absolute = path.join(root, relative);
    if (!fs.existsSync(absolute)) {
      errors.push(`Required catalog declaration is missing: ${relative}`);
      continue;
    }
    const block = findDelimitedBlock(fs.readFileSync(absolute, "utf8"), binding, open, close);
    if (block == null) errors.push(`Could not parse ${binding} from ${relative}`);
    else for (const key of quotedStringValues(block)) addSignal(signals, `payload:${key}`, relative);
  }

  const publicCatalogPath = path.join(root, "public/data/catalog.json");
  if (fs.existsSync(publicCatalogPath)) {
    try {
      const rewards = readJson(publicCatalogPath)?.REWARDS_CATALOG;
      if (isPlainObject(rewards) && Object.values(rewards).some((rules) =>
        isPlainObject(rules) && (Number(rules.rotating) > 0 || isPlainObject(rules.rotatingCalendar)))) {
        addSignal(signals, "logical:ROTATING_CATEGORIES", "public/data/catalog.json#REWARDS_CATALOG");
      }
    } catch {
      // Mirrored-payload validation reports the invalid JSON path.
    }
  }
}

function discoverSourceSignals(root, signals, errors) {
  for (const relativeRoot of ["src/modules", "worker/src", "shared"]) {
    const files = walkFiles(path.join(root, relativeRoot), (file) => SOURCE_EXTENSIONS.has(path.extname(file)));
    for (const file of files) {
      const relative = relativePath(root, file);
      if (/\.(?:test|spec)\.[^.]+$/.test(relative) || relative.endsWith(".d.ts")) continue;
      const baseName = path.basename(file, path.extname(file));
      if (MODULE_NAME_PATTERN.test(baseName)) addSignal(signals, `module:${relative}`, relative);
      const source = fs.readFileSync(file, "utf8");
      COLLECTION_DECLARATION_PATTERN.lastIndex = 0;
      for (const match of source.matchAll(COLLECTION_DECLARATION_PATTERN)) {
        if (isCatalogCollectionName(match[1], file)) {
          addSignal(signals, `collection:${relative}#${match[1]}`, relative);
        }
      }
    }
  }
  for (const relative of REQUIRED_MODULE_ROOTS) {
    if (!fs.existsSync(path.join(root, relative))) errors.push(`Required catalog module root is missing: ${relative}`);
    else addSignal(signals, `module:${relative}`, relative);
  }
}

function discoverInputSignals(root, signals, errors) {
  const discovered = walkFiles(path.join(root, "scripts"), (file) => path.basename(file) === "sources.json")
    .map((file) => relativePath(root, file));
  for (const relative of REQUIRED_INPUT_ROOTS) {
    if (!fs.existsSync(path.join(root, relative))) errors.push(`Required catalog input root is missing: ${relative}`);
  }
  for (const relative of [...new Set([...discovered, ...REQUIRED_INPUT_ROOTS])].sort()) {
    if (fs.existsSync(path.join(root, relative))) addSignal(signals, `input:${relative}`, relative);
  }
  const claimsRelative = "catalog/evidence/published-factual-claims.json";
  const claimsAbsolute = path.join(root, claimsRelative);
  if (!fs.existsSync(claimsAbsolute)) {
    errors.push("Required published factual claims manifest is missing");
  } else {
    try {
      const manifest = readJson(claimsAbsolute);
      if (!Array.isArray(manifest.signalIds) || manifest.signalIds.length !== 2) {
        errors.push("Published factual claims manifest must declare exactly two signalIds");
      } else {
        for (const signal of manifest.signalIds) {
          if (!/^input:catalog\/evidence\/published-factual-claims\.json#(?:productClaims|competitorClaims)$/.test(signal)) {
            errors.push(`Unsupported published factual claims signal ${String(signal)}`);
            continue;
          }
          addSignal(signals, signal, signal.slice("input:".length));
        }
      }
    } catch (error) {
      errors.push(`${claimsRelative} is not valid JSON: ${error.message}`);
    }
  }
}

function discoverWranglerConfigSignals(root, signals, errors) {
  const relative = "worker/wrangler.toml";
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) {
    errors.push("Required worker/wrangler.toml is missing");
    return;
  }
  let section = "";
  const seen = new Set();
  for (const rawLine of fs.readFileSync(absolute, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    const sectionMatch = /^\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (sectionMatch) {
      section = sectionMatch[1].trim();
      continue;
    }
    if (!(section === "vars" || /^env\.[^.]+\.vars$/.test(section))) continue;
    const assignment = /^([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (!assignment) continue;
    const selector = "[" + section + "]." + assignment[1];
    if (seen.has(selector)) errors.push(`Duplicate Wrangler config variable ${selector}`);
    seen.add(selector);
    addSignal(signals, "config:" + relative + "#" + selector, relative + "#" + selector);
  }
}

export function discoverCatalogSignals(root) {
  const signals = new Map();
  const errors = [];
  discoverPayloadSignals(root, signals, errors);
  discoverSourceSignals(root, signals, errors);
  discoverInputSignals(root, signals, errors);
  discoverWranglerConfigSignals(root, signals, errors);
  const nonAst = discoverNonAstMaintainedAssets(root);
  errors.push(...nonAst.errors);
  for (const group of nonAst.groups) {
    for (const file of group.files) addSignal(signals, group.signal, file);
  }
  const semantic = discoverSemanticTables(root);
  errors.push(...semantic.errors);
  const ownedSemanticSurfaces = new Set();
  for (const table of semantic.tables) {
    if (table.disposition !== "owned") continue;
    addSignal(signals, table.signal, table.path);
    ownedSemanticSurfaces.add(table.surface);
  }
  for (const surfaceId of [...ownedSemanticSurfaces].sort()) {
    addSignal(
      signals,
      `semantic-registry:${surfaceId}`,
      "catalog/stale-table-registry.json",
    );
  }
  return {
    errors,
    nonAstAssetGroups: nonAst.groups,
    nonAstAssets: nonAst.assets,
    semanticTables: semantic.tables,
    exemptionDebts: semantic.exemptionDebts,
    signals: new Map([...signals.entries()].sort(([left], [right]) => left.localeCompare(right))),
  };
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function resolveRelativeImport(root, importer, specifier) {
  const requested = path.resolve(path.dirname(importer), specifier);
  const candidates = [requested];
  const extension = path.extname(requested);
  if (!extension) {
    for (const candidateExtension of RESOLUTION_EXTENSIONS) candidates.push(requested + candidateExtension);
    for (const candidateExtension of RESOLUTION_EXTENSIONS) candidates.push(path.join(requested, "index" + candidateExtension));
  } else if ([".js", ".jsx"].includes(extension)) {
    candidates.push(requested.slice(0, -extension.length) + ".ts");
    candidates.push(requested.slice(0, -extension.length) + ".tsx");
  }
  const resolved = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
  if (!resolved) return null;
  const relative = relativePath(root, resolved);
  return relative.startsWith("../") || path.isAbsolute(relative) ? null : resolved;
}

function stripSourceComments(source) {
  let output = "";
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (lineComment) {
      if (character === "\n") {
        lineComment = false;
        output += character;
      } else output += " ";
      continue;
    }

    if (blockComment) {
      if (character === "*" && next === "/") {
        blockComment = false;
        output += "  ";
        index += 1;
      } else output += character === "\n" ? "\n" : " ";
      continue;
    }

    if (quote) {
      output += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }

    if (character === "\"" || character === "'" || character === "`") {
      quote = character;
      output += character;
      continue;
    }

    if (character === "/" && next === "/") {
      lineComment = true;
      output += "  ";
      index += 1;
      continue;
    }

    if (character === "/" && next === "*") {
      blockComment = true;
      output += "  ";
      index += 1;
      continue;
    }

    output += character;
  }

  return output;
}

function extractRelativeImports(source) {
  IMPORT_PATTERN.lastIndex = 0;
  return [...stripSourceComments(source).matchAll(IMPORT_PATTERN)]
    .map((match) => match[1])
    .filter((specifier) => specifier.startsWith("."));
}

function ownerBySignal(contract, discovery) {
  const owners = new Map();
  for (const surface of contract.surfaces) {
    for (const signal of surface.signals) owners.set(signal, surface.id);
  }
  for (const semantic of discovery?.semanticTables || []) {
    if (semantic.disposition !== "owned") continue;
    if (!owners.has(semantic.signal)) owners.set(semantic.signal, semantic.surface);
  }
  return owners;
}

function roleBySignal(contract, discovery) {
  const roles = new Map();
  for (const surface of contract.surfaces) {
    for (const signal of surface.signals) roles.set(signal, surface.signalRoles?.[signal] || null);
  }
  for (const semantic of discovery?.semanticTables || []) {
    if (semantic.disposition !== "owned") continue;
    const declared = {
      role: semantic.coverageRole,
      ...(semantic.canonicalSignal ? { canonicalSignal: semantic.canonicalSignal } : {}),
    };
    if (!roles.has(semantic.signal)) roles.set(semantic.signal, declared);
  }
  return roles;
}

function addGraphMembership(map, key, owner, rootSignal, extra = {}) {
  if (!map.has(key)) map.set(key, { ...extra, owners: new Set(), rootSignals: new Set() });
  const record = map.get(key);
  record.owners.add(owner);
  record.rootSignals.add(rootSignal);
  return record;
}

export function buildCatalogComponentGraph(root, contract, discovery) {
  const errors = [];
  const owners = ownerBySignal(contract, discovery);
  const roles = roleBySignal(contract, discovery);
  const semanticBySignal = new Map(
    (discovery.semanticTables || []).map((entry) => [entry.signal, entry]),
  );
  const components = new Map();
  const imports = new Map();
  const visited = new Set();

  function visit(absolute, owner, rootSignal) {
    const relative = relativePath(root, absolute);
    addGraphMembership(components, relative, owner, rootSignal, { sha256: sha256File(absolute) });
    const visitKey = `${owner}\u0000${rootSignal}\u0000${relative}`;
    if (visited.has(visitKey) || !SOURCE_EXTENSIONS.has(path.extname(absolute))) return;
    visited.add(visitKey);
    for (const specifier of extractRelativeImports(fs.readFileSync(absolute, "utf8"))) {
      const resolved = resolveRelativeImport(root, absolute, specifier);
      if (!resolved) {
        errors.push(`UNRESOLVED_RELATIVE_IMPORT ${relative} -> ${specifier}`);
        continue;
      }
      const target = relativePath(root, resolved);
      addGraphMembership(imports, `${relative}\u0000${target}`, owner, rootSignal, { from: relative, to: target });
      visit(resolved, owner, rootSignal);
    }
  }

  const signalRecords = [];
  for (const [signal, originSet] of discovery.signals) {
    const owner = owners.get(signal);
    const semantic = semanticBySignal.get(signal);
    const roleSpec = roles.get(signal);
    if (!owner) {
      errors.push(`UNOWNED_ROOT ${signal}`);
      continue;
    }
    if (!roleSpec?.role) {
      errors.push(`UNCLASSIFIED_SIGNAL_ROLE ${signal}`);
      continue;
    }
    const origins = [];
    for (const origin of [...originSet].sort()) {
      const relative = origin.split("#", 1)[0];
      const absolute = path.resolve(root, relative);
      if (!relative || relative.startsWith("../") || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
        errors.push(`UNRESOLVED_ROOT ${signal} -> ${origin}`);
        continue;
      }
      const sha256 = sha256File(absolute);
      origins.push({
        origin,
        path: relative,
        sha256,
        ...(semantic?.kind === "claim" && semantic.locator ? { locator: semantic.locator } : {}),
      });
      visit(absolute, owner, signal);
    }
    signalRecords.push({
      signal,
      owner,
      coverageRole: roleSpec.role,
      ...(roleSpec.canonicalSignal ? { canonicalSignal: roleSpec.canonicalSignal } : {}),
      origins,
    });
  }

  const normalizeMembership = (record) => ({
    ...record,
    owners: [...record.owners].sort(),
    rootSignals: [...record.rootSignals].sort(),
  });
  const graph = {
    errors: [...new Set(errors)].sort(),
    signals: signalRecords.sort((left, right) => left.signal.localeCompare(right.signal)),
    components: [...components.entries()]
      .map(([componentPath, record]) => ({ path: componentPath, ...normalizeMembership(record) }))
      .sort((left, right) => left.path.localeCompare(right.path)),
    imports: [...imports.values()]
      .map(normalizeMembership)
      .sort((left, right) => left.from.localeCompare(right.from) || left.to.localeCompare(right.to)),
  };
  graph.inventory = buildSurfaceInventoryMetrics({ root, contract, graph });
  graph.errors = [...new Set([...graph.errors, ...graph.inventory.errors])].sort();
  return graph;
}
