#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLED_SOURCE_PATH = path.join(ROOT, "src/modules/tabs/renewals/helpers.ts");
const CATALOG_PATHS = Object.freeze([
  path.join(ROOT, "public/data/catalog.json"),
  path.join(ROOT, "site/data/catalog.json"),
]);

function literalName(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isIdentifier(node)) return node.text;
  return null;
}

function literalValue(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  return null;
}

export function extractCancellationLinksSource(sourceText, fileName = "helpers.ts") {
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const declarations = new Map();
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      declarations.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  const object = declarations.get("CANCELLATION_LINKS");
  if (!object || !ts.isObjectLiteralExpression(object)) {
    throw new Error("Bundled source must declare CANCELLATION_LINKS as an object literal");
  }
  const links = {};
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) {
      throw new Error("CANCELLATION_LINKS may contain only literal property assignments");
    }
    const key = literalName(property.name);
    const value = literalValue(property.initializer);
    if (typeof key !== "string" || typeof value !== "string") {
      throw new Error("CANCELLATION_LINKS keys and values must be string literals");
    }
    if (Object.hasOwn(links, key)) {
      throw new Error("Duplicate cancellation-link key: " + key);
    }
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error("Cancellation link is not a URL: " + key);
    }
    if (
      url.protocol !== "https:"
      || url.username
      || url.password
      || (url.port && url.port !== "443")
    ) {
      throw new Error("Cancellation link must be credential-free HTTPS on the default port: " + key);
    }
    links[key] = url.toString();
  }
  if (Object.keys(links).length < 100) {
    throw new Error("Cancellation-link source unexpectedly contains fewer than 100 aliases");
  }

  const schemaVersion = literalValue(declarations.get("CANCELLATION_LINKS_PAYLOAD_SCHEMA_VERSION"));
  const version = literalValue(declarations.get("CANCELLATION_LINKS_PAYLOAD_VERSION"));
  const generatedAt = literalValue(declarations.get("CANCELLATION_LINKS_PAYLOAD_GENERATED_AT"));
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error("Cancellation-link schema version must be a positive integer");
  }
  if (typeof version !== "string" || !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(version)) {
    throw new Error("Cancellation-link payload version is invalid");
  }
  if (typeof generatedAt !== "string" || !Number.isFinite(new Date(generatedAt).getTime())) {
    throw new Error("Cancellation-link generatedAt is invalid");
  }
  return { schemaVersion, version, generatedAt, links };
}

export function renderCancellationLinksCatalog(catalog, source) {
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
    throw new Error("Published catalog must be an object");
  }
  return {
    ...catalog,
    version: source.version,
    generatedAt: source.generatedAt,
    CANCELLATION_LINKS: source.links,
  };
}

function stableJson(value) {
  return JSON.stringify(value, null, 2) + "\n";
}

export function writeCatalogAtomically(filePath, content) {
  const target = path.resolve(filePath);
  const parent = path.dirname(target);
  const parentStat = fs.lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    throw new Error("Catalog parent must be a regular directory");
  }
  const currentStat = fs.lstatSync(target);
  if (!currentStat.isFile() || currentStat.isSymbolicLink()) {
    throw new Error("Catalog target must be a regular non-symlink file");
  }
  const temporaryPath = path.join(
    parent,
    "." + path.basename(target) + "." + process.pid + "." + crypto.randomUUID() + ".tmp",
  );
  let descriptor = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", currentStat.mode & 0o777);
    fs.writeFileSync(descriptor, content, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, target);
    const directoryDescriptor = fs.openSync(parent, "r");
    try {
      fs.fsyncSync(directoryDescriptor);
    } finally {
      fs.closeSync(directoryDescriptor);
    }
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    throw error;
  }
}

export function buildCancellationLinksCatalogOutputs(root = ROOT) {
  const sourcePath = path.join(root, path.relative(ROOT, BUNDLED_SOURCE_PATH));
  const source = extractCancellationLinksSource(fs.readFileSync(sourcePath, "utf8"), sourcePath);
  const outputs = CATALOG_PATHS.map((defaultPath) => {
    const filePath = path.join(root, path.relative(ROOT, defaultPath));
    const current = fs.readFileSync(filePath, "utf8");
    const catalog = JSON.parse(current);
    return {
      filePath,
      current,
      output: stableJson(renderCancellationLinksCatalog(catalog, source)),
    };
  });
  if (outputs[0].output !== outputs[1].output) {
    throw new Error("Public and site catalog mirrors diverge outside the cancellation-link surface");
  }
  return { source, outputs };
}

export function runCancellationLinksSync({ root = ROOT, checkOnly = false } = {}) {
  const { source, outputs } = buildCancellationLinksCatalogOutputs(root);
  const stale = outputs.filter((entry) => entry.current !== entry.output);
  if (checkOnly && stale.length > 0) {
    throw new Error(
      "Cancellation-link catalog mirrors are stale: "
      + stale.map((entry) => path.relative(root, entry.filePath)).join(", ")
      + ". Run npm run catalog:cancellation-links:sync.",
    );
  }
  if (!checkOnly) {
    for (const entry of stale) writeCatalogAtomically(entry.filePath, entry.output);
  }
  return {
    checkOnly,
    aliasCount: Object.keys(source.links).length,
    changedPaths: stale.map((entry) => path.relative(root, entry.filePath)),
    version: source.version,
    generatedAt: source.generatedAt,
  };
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const unknown = process.argv.slice(2).filter((argument) => argument !== "--check");
    if (unknown.length > 0) throw new Error("Unknown argument: " + unknown[0]);
    const result = runCancellationLinksSync({ checkOnly: process.argv.includes("--check") });
    console.log(
      (result.checkOnly ? "Validated " : "Synchronized ")
      + result.aliasCount
      + " cancellation-link aliases at "
      + result.version
      + (result.changedPaths.length > 0 ? " in " + result.changedPaths.join(", ") : " with no replica changes"),
    );
  } catch (error) {
    console.error(error?.stack || error);
    process.exitCode = 1;
  }
}
