import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

export const SURFACE_INVENTORY_METRIC_VERSION = "catalog-semantic-entities-v9";
export const SURFACE_INVENTORY_FORMULA = "stable semantic entity paths plus exact root-row, claim-field, content-addressed policy-registry document, surface-registry pointer, and byte-addressed non-AST maintained-asset coverage-unit sets; every signal has an explicit authored coverage role, same-binding replicas require exact entity, origin, and value proof, and canonical facts, deterministic policies, replicas, derived delivery state, and assets receive exact role bindings and hashes";

export const COVERAGE_UNIT_ROLES = Object.freeze({
  ASSET: "ASSET",
  CANONICAL_DETERMINISTIC: "CANONICAL_DETERMINISTIC",
  CANONICAL_FACT: "CANONICAL_FACT",
  DERIVED: "DERIVED",
  REPLICA: "REPLICA",
});

const SOURCE_SCRIPT_KINDS = new Map([
  [".cjs", ts.ScriptKind.JS],
  [".js", ts.ScriptKind.JS],
  [".jsx", ts.ScriptKind.JSX],
  [".mjs", ts.ScriptKind.JS],
  [".ts", ts.ScriptKind.TS],
  [".tsx", ts.ScriptKind.TSX],
]);
const IDENTITY_FIELDS = [
  "id", "key", "slug", "code", "symbol", "name", "merchant", "cardName",
  "program", "issuer", "currency", "type",
];
const RECORD_FIELDS = new Set([
  "id", "name", "merchant", "cardName", "slug", "symbol", "currency", "program",
  "issuer", "source", "sourceUrl", "verifiedAt", "lastReviewed", "sourcedAt", "status",
  "apy", "rate",
]);
const SEMANTIC_WRAPPER_PATTERN = /^(?:define|create|make|build|register|load).*(?:catalog|database|registry|policy|config|offers?|rewards?|merchants?|institutions?|pricing|plans?)/i;
const DEFAULT_EXPORT_BINDING = "DEFAULT_EXPORT";
const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true });

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function readCatalogComponent(root, componentPath) {
  const absolute = path.resolve(root, componentPath);
  const relative = toPosix(path.relative(root, absolute));
  if (!relative || relative.startsWith("../") || path.isAbsolute(relative)) {
    throw new Error(`Catalog component escapes repository root: ${componentPath}`);
  }
  return { relative, source: fs.readFileSync(absolute, "utf8") };
}

function parseCatalogSourceFile(root, componentPath) {
  const { relative, source } = readCatalogComponent(root, componentPath);
  const extension = path.extname(relative).toLowerCase();
  const scriptKind = SOURCE_SCRIPT_KINDS.get(extension);
  if (scriptKind == null) throw new Error(`Expected source component, received ${relative}`);
  const sourceFile = ts.createSourceFile(
    relative,
    source,
    ts.ScriptTarget.Latest,
    false,
    scriptKind,
  );
  if (sourceFile.parseDiagnostics.length > 0) {
    const diagnostic = sourceFile.parseDiagnostics[0];
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
    throw new Error(`TypeScript parser rejected ${relative}: ${message}`);
  }
  return sourceFile;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function safeSegment(value) {
  const normalized = String(value).replace(/~/g, "~0").replace(/\//g, "~1");
  if (normalized.length <= 96) return normalized;
  return `${normalized.slice(0, 72)}~${sha256(normalized)}`;
}

function collisionRecord(type, pathValue, identity, firstRaw, duplicateRaw) {
  return {
    type,
    path: pathValue,
    identity,
    firstRawHash: sha256(String(firstRaw)),
    duplicateRawHash: sha256(String(duplicateRaw)),
  };
}

function recordSegmentCollision(seen, collisions, type, pathValue, segment, rawValue) {
  const prior = seen.get(segment);
  if (prior == null) {
    seen.set(segment, String(rawValue));
    return;
  }
  collisions.push(collisionRecord(
    prior === String(rawValue) ? type : "SEMANTIC_SEGMENT_COLLISION",
    pathValue,
    segment,
    prior,
    rawValue,
  ));
}

function literalValue(node) {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand)) {
    const number = Number(node.operand.text);
    if (node.operator === ts.SyntaxKind.MinusToken) return -number;
    if (node.operator === ts.SyntaxKind.PlusToken) return number;
  }
  if (ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

function propertyName(node, sourceFile) {
  if (!node) return null;
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
    return node.text;
  }
  if (ts.isComputedPropertyName(node)) {
    const value = literalValue(node.expression);
    return value === undefined ? printer.printNode(ts.EmitHint.Expression, node.expression, sourceFile) : String(value);
  }
  return null;
}

function unwrapExpression(node) {
  let current = node;
  while (
    ts.isParenthesizedExpression(current)
    || ts.isAsExpression(current)
    || ts.isTypeAssertionExpression(current)
    || ts.isSatisfiesExpression(current)
  ) current = current.expression;
  if (
    ts.isCallExpression(current)
    && current.arguments.length > 0
    && ts.isPropertyAccessExpression(current.expression)
    && ts.isIdentifier(current.expression.expression)
    && current.expression.expression.text === "Object"
    && ["freeze", "fromEntries"].includes(current.expression.name.text)
  ) return unwrapExpression(current.arguments[0]);
  if (
    ts.isCallExpression(current)
    && current.arguments.length > 0
    && ts.isIdentifier(current.expression)
    && SEMANTIC_WRAPPER_PATTERN.test(current.expression.text)
  ) return unwrapExpression(current.arguments[0]);
  if (
    ts.isNewExpression(current)
    && ts.isIdentifier(current.expression)
    && ["Map", "Set"].includes(current.expression.text)
    && current.arguments?.length
  ) return unwrapExpression(current.arguments[0]);
  return current;
}

function identityForObject(node, sourceFile) {
  if (!ts.isObjectLiteralExpression(node)) return null;
  for (const field of IDENTITY_FIELDS) {
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property) || propertyName(property.name, sourceFile) !== field) continue;
      const value = literalValue(unwrapExpression(property.initializer));
      if (value !== undefined && value !== null && String(value).length > 0) {
        return {
          segment: `@${field}=${safeSegment(value)}`,
          rawIdentity: `${field}=${String(value)}`,
          semantic: true,
        };
      }
    }
  }
  return null;
}

function arrayElementIdentity(node, index, sourceFile) {
  const current = unwrapExpression(node);
  const objectIdentity = identityForObject(current, sourceFile);
  if (objectIdentity) return objectIdentity;
  if (ts.isArrayLiteralExpression(current) && current.elements.length > 0) {
    const first = literalValue(unwrapExpression(current.elements[0]));
    if (first !== undefined && first !== null) {
      return {
        segment: `@key=${safeSegment(first)}`,
        rawIdentity: `key=${String(first)}`,
        semantic: true,
      };
    }
  }
  const value = literalValue(current);
  if (value !== undefined) {
    return {
      segment: `@value=${safeSegment(value)}`,
      rawIdentity: `value=${String(value)}`,
      semantic: false,
    };
  }
  return {
    segment: `@index=${index}`,
    rawIdentity: `index=${index}`,
    semantic: false,
  };
}

function astObjectLooksLikeRecord(node, sourceFile) {
  return ts.isObjectLiteralExpression(node) && node.properties.some((property) =>
    property.name && RECORD_FIELDS.has(propertyName(property.name, sourceFile)));
}

const STATIC_VALUE_UNRESOLVED = Symbol("STATIC_VALUE_UNRESOLVED");

function staticAstValue(node, sourceFile, declarations, resolving = new Set(), builtins = null) {
  const current = unwrapExpression(node);
  const literal = literalValue(current);
  if (literal !== undefined) return literal;
  if (ts.isIdentifier(current)) {
    if (builtins?.has(current.text)) return builtins.get(current.text);
    if (!declarations.has(current.text) || resolving.has(current.text)) return STATIC_VALUE_UNRESOLVED;
    const nextResolving = new Set(resolving);
    nextResolving.add(current.text);
    return staticAstValue(declarations.get(current.text), sourceFile, declarations, nextResolving, builtins);
  }
  if (ts.isArrayLiteralExpression(current)) {
    const values = [];
    for (const element of current.elements) {
      if (ts.isSpreadElement(element)) {
        const spread = staticAstValue(element.expression, sourceFile, declarations, resolving, builtins);
        if (!Array.isArray(spread)) return STATIC_VALUE_UNRESOLVED;
        values.push(...spread);
        continue;
      }
      const value = staticAstValue(element, sourceFile, declarations, resolving, builtins);
      if (value === STATIC_VALUE_UNRESOLVED) return STATIC_VALUE_UNRESOLVED;
      values.push(value);
    }
    return values;
  }
  if (ts.isObjectLiteralExpression(current)) {
    const value = {};
    for (const property of current.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spread = staticAstValue(property.expression, sourceFile, declarations, resolving, builtins);
        if (!spread || typeof spread !== "object" || Array.isArray(spread)) return STATIC_VALUE_UNRESOLVED;
        Object.assign(value, spread);
        continue;
      }
      if (ts.isPropertyAssignment(property)) {
        const key = propertyName(property.name, sourceFile);
        const child = staticAstValue(property.initializer, sourceFile, declarations, resolving, builtins);
        if (key === null || child === STATIC_VALUE_UNRESOLVED) return STATIC_VALUE_UNRESOLVED;
        value[key] = child;
        continue;
      }
      if (ts.isShorthandPropertyAssignment(property)) {
        const child = staticAstValue(property.name, sourceFile, declarations, resolving, builtins);
        if (child === STATIC_VALUE_UNRESOLVED) return STATIC_VALUE_UNRESOLVED;
        value[property.name.text] = child;
        continue;
      }
      return STATIC_VALUE_UNRESOLVED;
    }
    return value;
  }
  return STATIC_VALUE_UNRESOLVED;
}

function astEntityValueHash(node, sourceFile, declarations, resolving) {
  const value = staticAstValue(node, sourceFile, declarations, resolving);
  return value === STATIC_VALUE_UNRESOLVED
    ? sha256(canonicalAst(unwrapExpression(node), sourceFile))
    : sha256(stableJson(value));
}

function collectAstEntityIds(
  node,
  sourceFile,
  currentPath = "$",
  ids = new Set(),
  allowRecordStop = false,
  identityCollisions = [],
  declarations = new Map(),
  resolving = new Set(),
  entityValueHashes = new Map(),
) {
  const current = unwrapExpression(node);
  if (ts.isIdentifier(current) && declarations.has(current.text) && !resolving.has(current.text)) {
    const nextResolving = new Set(resolving);
    nextResolving.add(current.text);
    return collectAstEntityIds(
      declarations.get(current.text),
      sourceFile,
      currentPath,
      ids,
      allowRecordStop,
      identityCollisions,
      declarations,
      nextResolving,
      entityValueHashes,
    );
  }
  ids.add(currentPath);
  entityValueHashes.set(currentPath, astEntityValueHash(current, sourceFile, declarations, resolving));
  if (ts.isObjectLiteralExpression(current)) {
    if (allowRecordStop && astObjectLooksLikeRecord(current, sourceFile)) return ids;
    let spreadIndex = 0;
    const seenKeys = new Map();
    for (const property of current.properties) {
      if (ts.isPropertyAssignment(property)) {
        const rawKey = propertyName(property.name, sourceFile) || `@property=${property.pos}`;
        const key = safeSegment(rawKey);
        recordSegmentCollision(
          seenKeys,
          identityCollisions,
          "DUPLICATE_OBJECT_KEY",
          currentPath,
          key,
          rawKey,
        );
        collectAstEntityIds(
          property.initializer,
          sourceFile,
          `${currentPath}/${key}`,
          ids,
          true,
          identityCollisions,
          declarations,
          resolving,
          entityValueHashes,
        );
      } else if (ts.isShorthandPropertyAssignment(property)) {
        const key = safeSegment(property.name.text);
        recordSegmentCollision(
          seenKeys,
          identityCollisions,
          "DUPLICATE_OBJECT_KEY",
          currentPath,
          key,
          property.name.text,
        );
        ids.add(`${currentPath}/${key}`);
        entityValueHashes.set(
          `${currentPath}/${key}`,
          astEntityValueHash(property.name, sourceFile, declarations, resolving),
        );
      } else if (ts.isSpreadAssignment(property)) {
        collectAstEntityIds(
          property.expression,
          sourceFile,
          `${currentPath}/@spread=${spreadIndex}`,
          ids,
          false,
          identityCollisions,
          declarations,
          resolving,
          entityValueHashes,
        );
        spreadIndex += 1;
      } else {
        const rawKey = propertyName(property.name, sourceFile) || `@member=${property.pos}`;
        const key = safeSegment(rawKey);
        recordSegmentCollision(
          seenKeys,
          identityCollisions,
          "DUPLICATE_OBJECT_KEY",
          currentPath,
          key,
          rawKey,
        );
        ids.add(`${currentPath}/${key}`);
        entityValueHashes.set(
          `${currentPath}/${key}`,
          astEntityValueHash(property, sourceFile, declarations, resolving),
        );
      }
    }
  } else if (ts.isArrayLiteralExpression(current)) {
    const duplicates = new Map();
    current.elements.forEach((element, index) => {
      if (ts.isSpreadElement(element)) {
        collectAstEntityIds(
          element.expression,
          sourceFile,
          `${currentPath}/@spread=${index}`,
          ids,
          false,
          identityCollisions,
          declarations,
          resolving,
          entityValueHashes,
        );
        return;
      }
      const identity = arrayElementIdentity(element, index, sourceFile);
      const prior = duplicates.get(identity.segment);
      const occurrence = prior?.count || 0;
      if (prior && (identity.semantic || prior.semantic || prior.rawIdentity !== identity.rawIdentity)) {
        identityCollisions.push(collisionRecord(
          prior.rawIdentity === identity.rawIdentity
            ? "DUPLICATE_SEMANTIC_IDENTITY"
            : "SEMANTIC_SEGMENT_COLLISION",
          currentPath,
          identity.segment,
          prior.rawIdentity,
          identity.rawIdentity,
        ));
      }
      duplicates.set(identity.segment, {
        count: occurrence + 1,
        rawIdentity: prior?.rawIdentity || identity.rawIdentity,
        semantic: prior?.semantic || identity.semantic,
      });
      const segment = occurrence === 0 ? identity.segment : `${identity.segment}#${occurrence + 1}`;
      collectAstEntityIds(
        element,
        sourceFile,
        `${currentPath}/${segment}`,
        ids,
        true,
        identityCollisions,
        declarations,
        resolving,
        entityValueHashes,
      );
    });
  } else if (ts.isConditionalExpression(current)) {
    collectAstEntityIds(
      current.whenTrue,
      sourceFile,
      `${currentPath}/@branch=true`,
      ids,
      false,
      identityCollisions,
      declarations,
      resolving,
      entityValueHashes,
    );
    collectAstEntityIds(
      current.whenFalse,
      sourceFile,
      `${currentPath}/@branch=false`,
      ids,
      false,
      identityCollisions,
      declarations,
      resolving,
      entityValueHashes,
    );
  } else if (ts.isEnumDeclaration(current)) {
    const seenMembers = new Map();
    current.members.forEach((member, index) => {
      const rawName = propertyName(member.name, sourceFile) || `@member=${index}`;
      const segment = safeSegment(rawName);
      recordSegmentCollision(
        seenMembers,
        identityCollisions,
        "DUPLICATE_ENUM_MEMBER",
        currentPath,
        segment,
        rawName,
      );
      ids.add(`${currentPath}/@member=${segment}`);
      entityValueHashes.set(
        `${currentPath}/@member=${segment}`,
        astEntityValueHash(member, sourceFile, declarations, resolving),
      );
    });
  }
  return ids;
}

function jsonIdentity(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  for (const field of IDENTITY_FIELDS) {
    const candidate = value[field];
    if (["string", "number", "boolean"].includes(typeof candidate) && String(candidate).length > 0) {
      return {
        segment: `@${field}=${safeSegment(candidate)}`,
        rawIdentity: `${field}=${String(candidate)}`,
        semantic: true,
      };
    }
  }
  return null;
}

function jsonObjectLooksLikeRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).some((key) => RECORD_FIELDS.has(key));
}

function collectJsonEntityIds(
  value,
  currentPath = "$",
  ids = new Set(),
  allowRecordStop = false,
  identityCollisions = [],
  entityValueHashes = new Map(),
) {
  ids.add(currentPath);
  entityValueHashes.set(currentPath, sha256(stableJson(value)));
  if (allowRecordStop && jsonObjectLooksLikeRecord(value)) return ids;
  if (Array.isArray(value)) {
    const duplicates = new Map();
    value.forEach((item, index) => {
      let identity = jsonIdentity(item);
      if (!identity && (["string", "number", "boolean"].includes(typeof item) || item === null)) {
        identity = {
          segment: `@value=${safeSegment(item)}`,
          rawIdentity: `value=${String(item)}`,
          semantic: false,
        };
      }
      if (!identity) {
        identity = {
          segment: `@index=${index}`,
          rawIdentity: `index=${index}`,
          semantic: false,
        };
      }
      const prior = duplicates.get(identity.segment);
      const occurrence = prior?.count || 0;
      if (prior && (identity.semantic || prior.semantic || prior.rawIdentity !== identity.rawIdentity)) {
        identityCollisions.push(collisionRecord(
          prior.rawIdentity === identity.rawIdentity
            ? "DUPLICATE_SEMANTIC_IDENTITY"
            : "SEMANTIC_SEGMENT_COLLISION",
          currentPath,
          identity.segment,
          prior.rawIdentity,
          identity.rawIdentity,
        ));
      }
      duplicates.set(identity.segment, {
        count: occurrence + 1,
        rawIdentity: prior?.rawIdentity || identity.rawIdentity,
        semantic: prior?.semantic || identity.semantic,
      });
      const segment = occurrence === 0 ? identity.segment : `${identity.segment}#${occurrence + 1}`;
      collectJsonEntityIds(
        item,
        `${currentPath}/${segment}`,
        ids,
        true,
        identityCollisions,
        entityValueHashes,
      );
    });
  } else if (value && typeof value === "object") {
    const seenKeys = new Map();
    for (const rawKey of Object.keys(value).sort()) {
      const key = safeSegment(rawKey);
      recordSegmentCollision(
        seenKeys,
        identityCollisions,
        "DUPLICATE_OBJECT_KEY",
        currentPath,
        key,
        rawKey,
      );
      collectJsonEntityIds(
        value[rawKey],
        `${currentPath}/${key}`,
        ids,
        true,
        identityCollisions,
        entityValueHashes,
      );
    }
  }
  return ids;
}

function findBindingInitializer(sourceFile, binding) {
  const initializers = [];
  const pending = [sourceFile];
  while (pending.length > 0) {
    const node = pending.pop();
    if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.name.text === binding
      && node.initializer
    ) initializers.push(node.initializer);
    if (ts.isEnumDeclaration(node) && node.name.text === binding) initializers.push(node);
    if (
      binding === DEFAULT_EXPORT_BINDING
      && ts.isExportAssignment(node)
      && node.isExportEquals !== true
    ) initializers.push(node.expression);
    ts.forEachChild(node, (child) => { pending.push(child); });
  }
  if (initializers.length !== 1) {
    throw new Error(`Expected exactly one initializer for ${sourceFile.fileName}#${binding}, found ${initializers.length}`);
  }
  return initializers[0];
}

function canonicalAst(node, sourceFile) {
  return printer.printNode(ts.EmitHint.Unspecified, node, sourceFile);
}

function sourceDeclarations(sourceFile) {
  const declarations = new Map();
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          declarations.set(declaration.name.text, declaration.initializer);
        }
      }
    } else if (ts.isEnumDeclaration(statement)) {
      declarations.set(statement.name.text, statement);
    }
  }
  return declarations;
}

export function readStaticCatalogBinding({ root, componentPath, binding }) {
  const sourceFile = parseCatalogSourceFile(root, componentPath);
  const initializer = findBindingInitializer(sourceFile, binding);
  const value = staticAstValue(
    initializer,
    sourceFile,
    sourceDeclarations(sourceFile),
    new Set(),
    new Map([["Infinity", Number.POSITIVE_INFINITY]]),
  );
  if (value === STATIC_VALUE_UNRESOLVED) {
    throw new Error(`Catalog binding is not statically evaluable: ${componentPath}#${binding}`);
  }
  return value;
}

function sourceBindingSelection(root, componentPath, binding) {
  const sourceFile = parseCatalogSourceFile(root, componentPath);
  const initializer = findBindingInitializer(sourceFile, binding);
  const declarations = sourceDeclarations(sourceFile);
  const identityCollisions = [];
  const entityValueHashes = new Map();
  const entityIds = [...collectAstEntityIds(
    initializer,
    sourceFile,
    "$",
    new Set(),
    false,
    identityCollisions,
    declarations,
    new Set(),
    entityValueHashes,
  )].sort();
  return {
    entityIds,
    entityValueHashes: Object.fromEntries(entityValueHashes),
    identityCollisions,
    valueHash: sha256(canonicalAst(initializer, sourceFile)),
  };
}

function sourceModuleSelection(root, componentPath) {
  const sourceFile = parseCatalogSourceFile(root, componentPath);
  const declarations = sourceDeclarations(sourceFile);
  const entityIds = new Set(["$module"]);
  const identityCollisions = [];
  sourceFile.statements.forEach((statement, index) => {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const declarationPath = `$module/declaration=${safeSegment(declaration.name.text)}`;
        entityIds.add(declarationPath);
        if (declaration.initializer) {
          collectAstEntityIds(
            declaration.initializer,
            sourceFile,
            declarationPath,
            entityIds,
            false,
            identityCollisions,
            declarations,
          );
        }
      }
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      entityIds.add(`$module/declaration=${safeSegment(statement.name.text)}`);
    } else if (ts.isEnumDeclaration(statement)) {
      collectAstEntityIds(
        statement,
        sourceFile,
        `$module/declaration=${safeSegment(statement.name.text)}`,
        entityIds,
        false,
        identityCollisions,
        declarations,
      );
    } else if (ts.isExportAssignment(statement)) {
      collectAstEntityIds(
        statement.expression,
        sourceFile,
        `$module/export=${index}`,
        entityIds,
        false,
        identityCollisions,
        declarations,
      );
    }
  });
  return {
    entityIds: [...entityIds].sort(),
    identityCollisions,
    valueHash: sha256(printer.printFile(sourceFile)),
  };
}

function jsonSelection(root, componentPath, selector, allowWholeDocument) {
  const { source } = readCatalogComponent(root, componentPath);
  const payload = JSON.parse(source);
  const selected = payload && typeof payload === "object" && !Array.isArray(payload) && Object.hasOwn(payload, selector)
    ? payload[selector]
    : allowWholeDocument
      ? payload
      : undefined;
  if (selected === undefined) throw new Error(`Could not locate JSON selector ${selector} in ${componentPath}`);
  const identityCollisions = [];
  const entityValueHashes = new Map();
  return {
    entityIds: [...collectJsonEntityIds(
      selected,
      "$",
      new Set(),
      false,
      identityCollisions,
      entityValueHashes,
    )].sort(),
    entityValueHashes: Object.fromEntries(entityValueHashes),
    identityCollisions,
    valueHash: sha256(stableJson(selected)),
  };
}

function wholeJsonSelection(root, componentPath) {
  const { source } = readCatalogComponent(root, componentPath);
  const payload = JSON.parse(source);
  const selected = path.basename(componentPath) === "sources.json"
    && payload
    && typeof payload === "object"
    && !Array.isArray(payload)
    && payload.sources
    && typeof payload.sources === "object"
    && !Array.isArray(payload.sources)
      ? payload.sources
      : payload;
  const identityCollisions = [];
  const entityValueHashes = new Map();
  return {
    entityIds: [...collectJsonEntityIds(
      selected,
      "$",
      new Set(),
      false,
      identityCollisions,
      entityValueHashes,
    )].sort(),
    entityValueHashes: Object.fromEntries(entityValueHashes),
    identityCollisions,
    valueHash: sha256(stableJson(selected)),
  };
}

function contentAddressedPolicyRegistrySelection(root, componentPath) {
  const { source } = readCatalogComponent(root, componentPath);
  const payload = JSON.parse(source);
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.entries)) {
    throw new Error(`Policy registry must contain an entries array: ${componentPath}`);
  }
  const entityIds = ["$/entries", "$/schemaVersion"];
  return {
    entityIds,
    entityValueHashes: {
      "$/entries": sha256(stableJson(payload.entries)),
      "$/schemaVersion": sha256(stableJson(payload.schemaVersion)),
    },
    identityCollisions: [],
    valueHash: sha256(stableJson(payload)),
  };
}

function semanticRegistrySelection(root, componentPath, surfaceId) {
  const { source } = readCatalogComponent(root, componentPath);
  const payload = JSON.parse(source);
  if (!Array.isArray(payload?.entries)) {
    throw new Error("Semantic registry must contain entries");
  }
  const entries = payload.entries
    .filter((entry) => entry?.disposition === "owned" && entry?.surface === surfaceId)
    .sort((left, right) =>
      String(left.path || "").localeCompare(String(right.path || ""))
      || String(left.binding || "").localeCompare(String(right.binding || ""))
      || String(left.kind || "table").localeCompare(String(right.kind || "table")));
  if (entries.length === 0) {
    throw new Error(`Semantic registry surface ${surfaceId} has no owned entries`);
  }
  const entityPath = `$semantic-registry/${safeSegment(surfaceId)}`;
  return {
    entityIds: [entityPath],
    entityValueHashes: {
      [entityPath]: sha256(stableJson(entries)),
    },
    identityCollisions: [],
    valueHash: sha256(stableJson(entries)),
  };
}

function stripTomlComment(value) {
  let quote = "";
  let escaped = false;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote && character === "\\") {
      escaped = true;
      continue;
    }
    if (character === quote) {
      quote = "";
      continue;
    }
    if (!quote && (character === "\"" || character === "'")) {
      quote = character;
      continue;
    }
    if (!quote && character === "#") return value.slice(0, index).trim();
  }
  return value.trim();
}

function tomlConfigSelection(root, componentPath, selector) {
  const match = /^\[([^\]]+)\]\.([A-Z][A-Z0-9_]*)$/.exec(selector);
  if (!match) throw new Error(`Invalid TOML config selector ${selector}`);
  const [, expectedSection, expectedKey] = match;
  const { source } = readCatalogComponent(root, componentPath);
  let section = "";
  const matches = [];
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    const sectionMatch = /^\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (sectionMatch) {
      section = sectionMatch[1].trim();
      continue;
    }
    if (section !== expectedSection || !line || line.startsWith("#")) continue;
    const assignment = /^([A-Z][A-Z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (assignment && assignment[1] === expectedKey) matches.push(stripTomlComment(assignment[2]));
  }
  if (matches.length !== 1 || !matches[0]) {
    throw new Error(`Expected exactly one TOML value for ${selector} in ${componentPath}, found ${matches.length}`);
  }
  return {
    entityIds: [`$config/${safeSegment(selector)}`],
    identityCollisions: [],
    valueHash: sha256(stableJson(matches[0])),
  };
}

function declaredClaimCoverageSelection(root, componentPath, selector) {
  const { source } = readCatalogComponent(root, componentPath);
  const payload = JSON.parse(source);
  const surfaceId = selector === "productClaims"
    ? "PUBLISHED_PRODUCT_AND_POLICY_CLAIMS"
    : selector === "competitorClaims"
      ? "COMPETITOR_REFERENCE_CLAIMS"
      : "";
  if (!surfaceId) throw new Error("Unsupported declared claim selector " + selector);
  const coverage = payload?.coverageUnits?.[surfaceId];
  if (!coverage || !Array.isArray(coverage.coverageUnitIds)) {
    throw new Error("Missing declared coverage set for " + surfaceId);
  }
  const ids = [...coverage.coverageUnitIds];
  if (new Set(ids).size !== ids.length || [...ids].sort().some((value, index) => value !== ids[index])) {
    throw new Error("Declared coverage IDs must be sorted and unique for " + surfaceId);
  }
  const coverageHash = sha256(stableJson(ids));
  if (coverage.coverageUnitCount !== ids.length || coverage.coverageUnitHash !== coverageHash) {
    throw new Error("Declared coverage count/hash mismatch for " + surfaceId);
  }
  return {
    entityIds: ids.map((id) => "$declared/" + safeSegment(id)),
    coverageUnitIds: ids,
    identityCollisions: [],
    valueHash: sha256(stableJson({
      coverage,
      claimShards: payload.claimShards,
      appStoreClaims: selector === "productClaims" ? payload.appStoreClaims : undefined,
    })),
  };
}

function literalClaimSelection(root, componentPath, binding, locator) {
  if (typeof locator !== "string" || locator.length === 0) {
    return sourceBindingSelection(root, componentPath, binding);
  }
  const { source } = readCatalogComponent(root, componentPath);
  const occurrences = source.split(locator).length - 1;
  if (occurrences !== 1) throw new Error(`Claim locator for ${binding} resolved ${occurrences} times`);
  return {
    entityIds: [`$claim/${safeSegment(binding)}`],
    identityCollisions: [],
    valueHash: sha256(JSON.stringify(locator)),
  };
}

function signalBinding(signal) {
  const separator = signal.lastIndexOf("#");
  return separator >= 0 ? signal.slice(separator + 1) : "";
}

function selectSignalOrigin(root, signal, originRecord) {
  const separator = signal.indexOf(":");
  const kind = separator >= 0 ? signal.slice(0, separator) : "";
  const name = separator >= 0 ? signal.slice(separator + 1) : signal;
  const componentPath = originRecord.path;
  const extension = path.extname(componentPath).toLowerCase();
  const originSelectorIndex = originRecord.origin.indexOf("#");
  const originSelector = originSelectorIndex >= 0
    ? originRecord.origin.slice(originSelectorIndex + 1)
    : "";

  if (kind === "input") {
    if (componentPath === "catalog/stale-table-registry.json") {
      return contentAddressedPolicyRegistrySelection(root, componentPath);
    }
    if (componentPath === "catalog/evidence/published-factual-claims.json" && originSelector) {
      return declaredClaimCoverageSelection(root, componentPath, originSelector);
    }
    return extension === ".json"
      ? wholeJsonSelection(root, componentPath)
      : sourceModuleSelection(root, componentPath);
  }
  if (kind === "semantic-registry") {
    return semanticRegistrySelection(root, componentPath, name);
  }
  if (kind === "asset-group") {
    const bytes = fs.readFileSync(path.join(root, componentPath));
    return {
      entityIds: [`$asset/${safeSegment(componentPath)}`],
      identityCollisions: [],
      valueHash: sha256(bytes),
    };
  }
  if (kind === "module") return sourceModuleSelection(root, componentPath);
  if (kind === "collection" || kind === "table") {
    return sourceBindingSelection(root, componentPath, signalBinding(signal));
  }
  if (kind === "claim") {
    return literalClaimSelection(root, componentPath, signalBinding(signal), originRecord.locator);
  }
  if (kind === "config") {
    return tomlConfigSelection(root, componentPath, signalBinding(signal));
  }
  if (kind === "logical") {
    if (!originSelector) {
      return extension === ".json"
        ? wholeJsonSelection(root, componentPath)
        : sourceModuleSelection(root, componentPath);
    }
    return extension === ".json"
      ? jsonSelection(root, componentPath, originSelector, false)
      : sourceBindingSelection(root, componentPath, originSelector);
  }
  if (kind === "payload") {
    if (extension === ".json") {
      return jsonSelection(root, componentPath, name, componentPath.startsWith("catalog/sections/"));
    }
    const sourceFile = parseCatalogSourceFile(root, componentPath);
    const literals = [];
    const pending = [sourceFile];
    while (pending.length > 0) {
      const node = pending.pop();
      if (ts.isStringLiteralLike(node) && node.text === name) literals.push(node);
      ts.forEachChild(node, (child) => { pending.push(child); });
    }
    if (literals.length < 1) throw new Error(`Could not locate static literal ${name} in ${componentPath}`);
    return {
      entityIds: [`$payload/${safeSegment(name)}`],
      identityCollisions: [],
      valueHash: sha256(JSON.stringify(name)),
    };
  }
  throw new Error(`Unsupported catalog signal kind ${kind || "MISSING"}: ${signal}`);
}

function entityPathDepth(entityId) {
  return String(entityId).split("/").filter(Boolean).length;
}

function rootCoverageEntityIds(entityIds) {
  const normalized = [...new Set(entityIds)].sort();
  const nonRoot = normalized.filter((entityId) => !["$", "$module"].includes(entityId));
  const candidates = nonRoot.length > 0 ? nonRoot : normalized;
  const minimumDepth = Math.min(...candidates.map(entityPathDepth));
  return candidates.filter((entityId) => entityPathDepth(entityId) === minimumDepth);
}

function coverageUnit(signal, origin, entityPath) {
  const descriptor = stableJson([signal, origin, entityPath]);
  return {
    id: "cu:" + sha256(descriptor),
    signal,
    origin,
    entityPath,
  };
}

const COVERAGE_ROLE_VALUES = new Set(Object.values(COVERAGE_UNIT_ROLES));

function sameBindingReplicaPair(replicaSignal, canonicalSignal) {
  const replica = /^table:(.+#.+)$/.exec(replicaSignal);
  const canonical = /^collection:(.+#.+)$/.exec(canonicalSignal || "");
  return Boolean(replica && canonical && replica[1] === canonical[1]);
}

function assignCoverageRoles(surface, rawUnits, errors) {
  const units = rawUnits.map((unit) => ({
    ...unit,
    declaredRole: unit.coverageRole,
    semanticIdentityHash: sha256(stableJson([
      unit.coverageRole === COVERAGE_UNIT_ROLES.REPLICA ? unit.canonicalSignal : unit.signal,
      unit.entityPath,
    ])),
  }));
  const unitsBySignal = new Map();
  for (const unit of units) {
    const list = unitsBySignal.get(unit.signal) || [];
    list.push(unit);
    unitsBySignal.set(unit.signal, list);
    if (!COVERAGE_ROLE_VALUES.has(unit.coverageRole)) {
      errors.push(`COVERAGE_UNIT_ROLE_UNRESOLVED ${surface.id} ${unit.id}`);
      continue;
    }
    if (unit.coverageRole === COVERAGE_UNIT_ROLES.REPLICA) continue;
    unit.role = unit.coverageRole;
    unit.canonicalUnitId = [
      COVERAGE_UNIT_ROLES.CANONICAL_FACT,
      COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC,
    ].includes(unit.role) ? unit.id : null;
  }

  for (const [replicaSignal, replicaUnits] of unitsBySignal) {
    if (replicaUnits[0]?.coverageRole !== COVERAGE_UNIT_ROLES.REPLICA) continue;
    const canonicalSignal = replicaUnits[0].canonicalSignal;
    const canonicalUnits = unitsBySignal.get(canonicalSignal) || [];
    const canonicalRole = canonicalUnits[0]?.coverageRole;
    if (!sameBindingReplicaPair(replicaSignal, canonicalSignal)) {
      errors.push(`REPLICA_BINDING_MISMATCH ${surface.id} ${replicaSignal} ${canonicalSignal || "MISSING"}`);
    }
    if (!canonicalRole || canonicalRole === COVERAGE_UNIT_ROLES.REPLICA) {
      errors.push(`REPLICA_CANONICAL_ROLE_INVALID ${surface.id} ${replicaSignal} ${canonicalSignal || "MISSING"}`);
    }
    const canonicalByEntityPath = new Map();
    for (const canonical of canonicalUnits) {
      const matches = canonicalByEntityPath.get(canonical.entityPath) || [];
      matches.push(canonical);
      canonicalByEntityPath.set(canonical.entityPath, matches);
    }
    const replicaPaths = replicaUnits.map((unit) => unit.entityPath).sort();
    const canonicalPaths = canonicalUnits.map((unit) => unit.entityPath).sort();
    if (stableJson(replicaPaths) !== stableJson(canonicalPaths)) {
      errors.push(`REPLICA_ENTITY_SET_MISMATCH ${surface.id} ${replicaSignal} ${canonicalSignal || "MISSING"}`);
    }
    for (const unit of replicaUnits) {
      unit.role = COVERAGE_UNIT_ROLES.REPLICA;
      unit.canonicalUnitId = null;
      const matches = canonicalByEntityPath.get(unit.entityPath) || [];
      if (matches.length !== 1) {
        errors.push(`REPLICA_CANONICAL_TARGET_MISSING ${surface.id} ${unit.id}`);
        continue;
      }
      const canonical = matches[0];
      if (unit.origin !== canonical.origin) {
        errors.push(`REPLICA_ORIGIN_MISMATCH ${surface.id} ${unit.id} ${canonical.id}`);
        continue;
      }
      if (unit.valueHash !== canonical.valueHash) {
        errors.push(`REPLICA_VALUE_MISMATCH ${surface.id} ${unit.id} ${canonical.id}`);
        continue;
      }
      unit.canonicalUnitId = canonical.id;
      unit.semanticIdentityHash = canonical.semanticIdentityHash;
    }
  }
  for (const unit of units) {
    delete unit.coverageRole;
    if (!unit.role) errors.push(`COVERAGE_UNIT_ROLE_UNRESOLVED ${surface.id} ${unit.id}`);
    if (unit.role === COVERAGE_UNIT_ROLES.REPLICA && !unit.canonicalUnitId) {
      errors.push(`REPLICA_CANONICAL_TARGET_MISSING ${surface.id} ${unit.id}`);
    }
  }
  return units.sort((left, right) => left.id.localeCompare(right.id));
}

function exactCoverageUnits(signal, origins, errors) {
  const units = origins.flatMap((origin) =>
    Array.isArray(origin.declaredCoverageUnitIds)
      ? origin.declaredCoverageUnitIds.map((id) => ({
        id,
        signal,
        origin: origin.origin,
        entityPath: "$declared/" + id,
        valueHash: origin.entityValueHashes?.[`$declared/${id}`] || origin.valueHash,
      }))
      : rootCoverageEntityIds(origin.entityIds)
        .map((entityPath) => ({
          ...coverageUnit(signal, origin.origin, entityPath),
          valueHash: origin.entityValueHashes?.[entityPath] || origin.valueHash,
        })));
  const seen = new Map();
  for (const unit of units) {
    const prior = seen.get(unit.id);
    const descriptor = stableJson([unit.signal, unit.origin, unit.entityPath]);
    if (prior && prior !== descriptor) {
      errors.push(`COVERAGE_UNIT_ID_COLLISION ${unit.id}`);
    }
    seen.set(unit.id, descriptor);
  }
  return units.sort((left, right) => left.id.localeCompare(right.id));
}

function aggregateHash(records, fields) {
  const normalized = records.map((record) => fields.map((field) => record[field])).sort();
  return sha256(stableJson(normalized));
}

export function buildSurfaceInventoryMetrics({ root, contract, graph }) {
  const errors = [];
  const components = (graph?.components || []).map((component) => ({
    path: component.path,
    sha256: component.sha256,
  })).sort((left, right) => left.path.localeCompare(right.path));

  const signalMetrics = new Map();
  for (const signalRecord of graph?.signals || []) {
    const origins = [];
    for (const originRecord of signalRecord.origins || []) {
      try {
        const selection = selectSignalOrigin(root, signalRecord.signal, originRecord);
        if (!Array.isArray(selection.entityIds) || selection.entityIds.length < 1) {
          throw new Error("semantic selection produced no entity paths");
        }
        const identityCollisions = (selection.identityCollisions || [])
          .map((collision) => ({ ...collision }))
          .sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
        for (const collision of identityCollisions) {
          errors.push(
            `SEMANTIC_IDENTITY_COLLISION ${signalRecord.signal} -> ${originRecord.origin}: ${collision.type} ${collision.path} ${collision.identity}`,
          );
        }
        origins.push({
          origin: originRecord.origin,
          path: originRecord.path,
          entityCount: selection.entityIds.length,
          entityIds: selection.entityIds,
          identityCollisionCount: identityCollisions.length,
          identityCollisionHash: sha256(stableJson(identityCollisions)),
          identityCollisions,
          ...(selection.coverageUnitIds
            ? { declaredCoverageUnitIds: selection.coverageUnitIds }
            : {}),
          entityValueHashes: selection.entityValueHashes || {},
          valueHash: selection.valueHash,
        });
      } catch (error) {
        errors.push(`CATALOG_SIGNAL_PARSE_ERROR ${signalRecord.signal} -> ${originRecord.origin}: ${error.message}`);
      }
    }
    const entityIds = origins.flatMap((origin) =>
      origin.entityIds.map((entityId) => `${origin.origin}::${entityId}`)).sort();
    if (origins.length === 0 || entityIds.length < 1) {
      errors.push(`INVALID_SIGNAL_ENTITY_INVENTORY ${signalRecord.signal}: ${entityIds.length}`);
    }
    const identityCollisions = origins.flatMap((origin) =>
      origin.identityCollisions.map((collision) => ({
        origin: origin.origin,
        ...collision,
      }))).sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
    const coverageUnits = exactCoverageUnits(signalRecord.signal, origins, errors)
      .map((unit) => ({
        ...unit,
        coverageRole: signalRecord.coverageRole,
        ...(signalRecord.canonicalSignal ? { canonicalSignal: signalRecord.canonicalSignal } : {}),
      }));
    const coverageUnitIds = coverageUnits.map((unit) => unit.id);
    if (coverageUnitIds.length < 1) {
      errors.push(`INVALID_SIGNAL_COVERAGE_UNIT_INVENTORY ${signalRecord.signal}: 0`);
    }
    signalMetrics.set(signalRecord.signal, {
      signal: signalRecord.signal,
      owner: signalRecord.owner,
      coverageRole: signalRecord.coverageRole,
      ...(signalRecord.canonicalSignal ? { canonicalSignal: signalRecord.canonicalSignal } : {}),
      entityCount: entityIds.length,
      entityHash: sha256(stableJson(entityIds)),
      identityCollisionCount: identityCollisions.length,
      identityCollisionHash: sha256(stableJson(identityCollisions)),
      coverageUnitCount: coverageUnitIds.length,
      coverageUnitHash: sha256(stableJson(coverageUnitIds)),
      coverageUnitIds,
      coverageUnits,
      valueHash: aggregateHash(origins, ["origin", "valueHash"]),
      origins: origins.sort((left, right) => left.origin.localeCompare(right.origin)),
    });
  }

  const surfaces = [];
  for (const surface of contract?.surfaces || []) {
    const signals = (graph?.signals || [])
      .filter((record) => record.owner === surface.id)
      .map((record) => signalMetrics.get(record.signal))
      .filter(Boolean)
      .sort((left, right) => left.signal.localeCompare(right.signal));
    const componentPaths = (graph?.components || [])
      .filter((component) => Array.isArray(component.owners) && component.owners.includes(surface.id))
      .map((component) => component.path)
      .sort();
    const entityIds = signals.flatMap((signal) =>
      signal.origins.flatMap((origin) =>
        origin.entityIds.map((entityId) => `${signal.signal}::${origin.origin}::${entityId}`))).sort();
    if (entityIds.length < 1) errors.push(`INVALID_SURFACE_ENTITY_INVENTORY ${surface.id}: 0`);
    const identityCollisions = signals.flatMap((signal) =>
      signal.origins.flatMap((origin) =>
        origin.identityCollisions.map((collision) => ({
          signal: signal.signal,
          origin: origin.origin,
          ...collision,
        })))).sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
    const coverageUnits = assignCoverageRoles(
      surface,
      signals.flatMap((signal) => signal.coverageUnits),
      errors,
    );
    const coverageUnitIds = coverageUnits.map((unit) => unit.id);
    if (new Set(coverageUnitIds).size !== coverageUnitIds.length) {
      errors.push(`DUPLICATE_SURFACE_COVERAGE_UNIT ${surface.id}`);
    }
    if (coverageUnitIds.length < 1) errors.push(`INVALID_SURFACE_COVERAGE_UNIT_INVENTORY ${surface.id}: 0`);
    const factUnitIds = coverageUnits
      .filter((unit) => unit.role === COVERAGE_UNIT_ROLES.CANONICAL_FACT)
      .map((unit) => unit.id);
    const assetUnitIds = coverageUnits
      .filter((unit) => unit.role === COVERAGE_UNIT_ROLES.ASSET)
      .map((unit) => unit.id);
    const deterministicUnitIds = coverageUnits
      .filter((unit) => unit.role === COVERAGE_UNIT_ROLES.CANONICAL_DETERMINISTIC)
      .map((unit) => unit.id);
    const derivedUnitIds = coverageUnits
      .filter((unit) => unit.role === COVERAGE_UNIT_ROLES.DERIVED)
      .map((unit) => unit.id);
    const replicaUnitIds = coverageUnits
      .filter((unit) => unit.role === COVERAGE_UNIT_ROLES.REPLICA)
      .map((unit) => unit.id);
    const roleCounts = Object.fromEntries(
      Object.values(COVERAGE_UNIT_ROLES).sort()
        .map((role) => [role, coverageUnits.filter((unit) => unit.role === role).length]),
    );
    const roleBindingHash = sha256(stableJson(coverageUnits.map((unit) => [
      unit.id,
      unit.signal,
      unit.declaredRole,
      unit.role,
      unit.canonicalSignal || null,
      unit.canonicalUnitId,
      unit.semanticIdentityHash,
    ])));
    surfaces.push({
      id: surface.id,
      inventoryCount: entityIds.length,
      entityCount: entityIds.length,
      entityHash: sha256(stableJson(entityIds)),
      identityCollisionCount: identityCollisions.length,
      identityCollisionHash: sha256(stableJson(identityCollisions)),
      coverageUnitCount: coverageUnitIds.length,
      coverageUnitHash: sha256(stableJson(coverageUnitIds)),
      coverageUnitIds,
      coverageUnits,
      factUnitCount: factUnitIds.length,
      factUnitHash: sha256(stableJson(factUnitIds)),
      factUnitIds,
      deterministicUnitCount: deterministicUnitIds.length,
      deterministicUnitHash: sha256(stableJson(deterministicUnitIds)),
      deterministicUnitIds,
      derivedUnitCount: derivedUnitIds.length,
      derivedUnitHash: sha256(stableJson(derivedUnitIds)),
      derivedUnitIds,
      replicaUnitCount: replicaUnitIds.length,
      replicaUnitHash: sha256(stableJson(replicaUnitIds)),
      replicaUnitIds,
      roleCounts,
      roleBindingHash,
      assetUnitCount: assetUnitIds.length,
      assetUnitHash: sha256(stableJson(assetUnitIds)),
      assetUnitIds,
      valueHash: aggregateHash(signals, ["signal", "valueHash"]),
      signalCount: signals.length,
      componentCount: componentPaths.length,
      componentPaths,
      signals,
    });
  }

  const sortedSurfaces = surfaces.sort((left, right) => left.id.localeCompare(right.id));
  const identityCollisionCount = sortedSurfaces
    .reduce((total, surface) => total + surface.identityCollisionCount, 0);
  const identityCollisionHash = aggregateHash(
    sortedSurfaces,
    ["id", "identityCollisionCount", "identityCollisionHash"],
  );
  const coverageUnitIds = sortedSurfaces.flatMap((surface) =>
    surface.coverageUnitIds.map((id) => surface.id + "::" + id)).sort();
  const factUnitIds = sortedSurfaces.flatMap((surface) =>
    surface.factUnitIds.map((id) => surface.id + "::" + id)).sort();
  const deterministicUnitIds = sortedSurfaces.flatMap((surface) =>
    surface.deterministicUnitIds.map((id) => surface.id + "::" + id)).sort();
  const derivedUnitIds = sortedSurfaces.flatMap((surface) =>
    surface.derivedUnitIds.map((id) => surface.id + "::" + id)).sort();
  const replicaUnitIds = sortedSurfaces.flatMap((surface) =>
    surface.replicaUnitIds.map((id) => surface.id + "::" + id)).sort();
  const assetUnitIds = sortedSurfaces.flatMap((surface) =>
    surface.assetUnitIds.map((id) => surface.id + "::" + id)).sort();
  const roleCounts = Object.fromEntries(
    Object.values(COVERAGE_UNIT_ROLES).sort()
      .map((role) => [role, sortedSurfaces
        .reduce((total, surface) => total + surface.roleCounts[role], 0)]),
  );
  const roleBindingHash = aggregateHash(sortedSurfaces, ["id", "roleBindingHash"]);
  return {
    metricVersion: SURFACE_INVENTORY_METRIC_VERSION,
    formula: SURFACE_INVENTORY_FORMULA,
    inventoryHash: aggregateHash(
      sortedSurfaces,
      ["id", "entityHash", "valueHash", "identityCollisionHash", "coverageUnitHash", "roleBindingHash"],
    ),
    coverageUnitCount: coverageUnitIds.length,
    coverageUnitHash: sha256(stableJson(coverageUnitIds)),
    factUnitCount: factUnitIds.length,
    factUnitHash: sha256(stableJson(factUnitIds)),
    deterministicUnitCount: deterministicUnitIds.length,
    deterministicUnitHash: sha256(stableJson(deterministicUnitIds)),
    derivedUnitCount: derivedUnitIds.length,
    derivedUnitHash: sha256(stableJson(derivedUnitIds)),
    replicaUnitCount: replicaUnitIds.length,
    replicaUnitHash: sha256(stableJson(replicaUnitIds)),
    roleCounts,
    roleBindingHash,
    assetUnitCount: assetUnitIds.length,
    assetUnitHash: sha256(stableJson(assetUnitIds)),
    identityCollisionCount,
    identityCollisionHash,
    reachabilityHash: sha256(stableJson(components.map((component) => component.path))),
    errors: [...new Set(errors)].sort(),
    surfaces: sortedSurfaces,
    components,
  };
}
