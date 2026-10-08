import ts from "typescript";

const CATALOG = "src/modules/publicWelcomeBonusCatalog.js";
const BINDING = "BUNDLED_PUBLIC_WELCOME_BONUSES";
const RETIRED = "RETIRED_PUBLIC_WELCOME_BONUS_IDS";

function initializer(source, binding) {
  const matches = source.statements.flatMap(statement => ts.isVariableStatement(statement)
    ? [...statement.declarationList.declarations].filter(declaration =>
      ts.isIdentifier(declaration.name) && declaration.name.text === binding)
    : []);
  if (matches.length !== 1 || !matches[0].initializer) throw new Error("WELCOME_BINDING_NOT_UNIQUE " + binding);
  return matches[0].initializer;
}

function stringValue(node) {
  if (!node || !ts.isStringLiteral(node)) throw new Error("WELCOME_LITERAL_REQUIRED");
  return node.text;
}

function rowIdentity(row, origin) {
  if (!ts.isObjectLiteralExpression(row)) throw new Error("WELCOME_ROW_LITERAL_REQUIRED");
  const properties = new Map();
  for (const property of row.properties) {
    if (ts.isSpreadAssignment(property)) throw new Error("WELCOME_ROW_SPREAD_FORBIDDEN");
    if (!ts.isPropertyAssignment(property)) throw new Error("WELCOME_ROW_PROPERTY_REQUIRED");
    const name = property.name.getText().replace(/^["']|["']$/g, "");
    if (properties.has(name)) throw new Error("WELCOME_DUPLICATE_PROPERTY " + name);
    properties.set(name, property.initializer);
  }
  return {
    origin,
    id: stringValue(properties.get("id")),
    supersedesId: properties.has("supersedesId") ? stringValue(properties.get("supersedesId")) : null,
  };
}

// Read only the composed catalog's literal identity links, never a date-filtered
// runtime getter. Unknown spreads, imports, calls and cycles fail closed.
export function readWelcomeBonusIdentityLinks(readFile) {
  const files = new Map();
  const visited = new Set();
  const visit = (origin, binding) => {
    const key = origin + "#" + binding;
    if (visited.has(key)) throw new Error("WELCOME_BINDING_CYCLE_OR_DUPLICATE " + key);
    visited.add(key);
    const bytes = readFile(origin);
    const source = ts.createSourceFile(origin, bytes.toString("utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    if (source.parseDiagnostics.length) throw new Error("WELCOME_PARSE_ERROR " + origin);
    files.set(origin, bytes);
    const array = initializer(source, binding);
    if (!ts.isArrayLiteralExpression(array)) throw new Error("WELCOME_ARRAY_LITERAL_REQUIRED");
    const imports = new Map();
    for (const statement of source.statements.filter(ts.isImportDeclaration)) {
      if (!ts.isStringLiteral(statement.moduleSpecifier)) throw new Error("WELCOME_IMPORT_LITERAL_REQUIRED");
      const specifier = statement.moduleSpecifier.text;
      const names = statement.importClause?.namedBindings;
      if (!names || !ts.isNamedImports(names)) continue;
      for (const name of names.elements) {
        const local = name.name.text;
        if (imports.has(local)) throw new Error("WELCOME_IMPORT_DUPLICATE " + local);
        imports.set(local, { binding: name.propertyName?.text || local, specifier });
      }
    }
    return array.elements.flatMap(element => {
      if (!ts.isSpreadElement(element)) return [rowIdentity(element, origin)];
      if (!ts.isIdentifier(element.expression)) throw new Error("WELCOME_SPREAD_IDENTIFIER_REQUIRED");
      const imported = imports.get(element.expression.text);
      if (!imported || !/^\.\/publicWelcomeBonus[A-Za-z0-9]+Data\.js$/.test(imported.specifier)) {
        throw new Error("WELCOME_SPREAD_IMPORT_UNRECOGNIZED");
      }
      return visit("src/modules/" + imported.specifier.slice(2), imported.binding);
    });
  };
  const rows = visit(CATALOG, BINDING);
  const source = ts.createSourceFile(CATALOG, files.get(CATALOG).toString("utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const retiredInitializer = initializer(source, RETIRED);
  if (!ts.isCallExpression(retiredInitializer) || retiredInitializer.expression.getText(source) !== "Object.freeze"
    || retiredInitializer.arguments.length !== 1 || !ts.isArrayLiteralExpression(retiredInitializer.arguments[0])) {
    throw new Error("WELCOME_RETIRED_LITERAL_REQUIRED");
  }
  const retiredIds = retiredInitializer.arguments[0].elements.map(stringValue);
  if (new Set(retiredIds).size !== retiredIds.length || new Set(rows.map(row => row.id)).size !== rows.length) {
    throw new Error("WELCOME_ID_DUPLICATE");
  }
  return { rows, retiredIds, files };
}

function signalOrigin(summary, listing) {
  const signal = summary.surfaces.find(surface => surface.id === listing.surfaceId)
    ?.inventoryMetric?.signals?.find(candidate => candidate.signal === listing.signal);
  const origin = signal?.origins?.find(candidate => candidate.origin === listing.origin);
  return { signal, origin };
}

function canonicalRowExists(summary, id, origin) {
  return summary.surfaces.find(surface => surface.id === "PUBLIC_WELCOME_BONUSES")
    ?.inventoryMetric?.coverageUnits?.some(unit => unit.role === "CANONICAL_FACT"
      && unit.origin === origin && unit.entityPath === "$/@id=" + id
      && unit.signal.startsWith("table:") && unit.signal.endsWith("#BUNDLED_PUBLIC_WELCOME_BONUSES"));
}

function replacementExists(links, summary, listing) {
  const successors = links.rows.filter(row => row.supersedesId === listing.recordId);
  return links.retiredIds.includes(listing.recordId)
    && !links.rows.some(row => row.id === listing.recordId)
    && successors.length === 1 && successors[0].id === listing.successorId
    && canonicalRowExists(summary, listing.successorId, listing.origin);
}

// Supplemental authority is entity-only. The existing canonical tombstone
// mapping and successor addition must already have passed the immutable validator.
export function validateExactDerivedListing({ listing, artifact, sourceSummary, targetSummary, targetLinks, currentSummary, currentLinks }) {
  const errors = [];
  const source = signalOrigin(sourceSummary, listing);
  const target = signalOrigin(targetSummary, listing);
  const current = signalOrigin(currentSummary, listing);
  if (source.signal?.coverageRole !== "DERIVED" || target.signal?.coverageRole !== "DERIVED"
    || current.signal?.coverageRole !== "DERIVED" || !source.origin || !target.origin || !current.origin) {
    errors.push("LISTING_DERIVED_ORIGIN_REQUIRED");
  }
  if (!source.origin?.entityIds?.includes(listing.entityPath)) errors.push("LISTING_SOURCE_ABSENT");
  if (target.origin?.entityIds?.includes(listing.entityPath) || current.origin?.entityIds?.includes(listing.entityPath)) {
    errors.push("LISTING_STILL_PRESENT");
  }
  if (listing.entityPath !== "$module/declaration=BUNDLED_PUBLIC_WELCOME_BONUSES/@id=" + listing.recordId) {
    errors.push("LISTING_ID_PATH_MISMATCH");
  }
  const tombstone = artifact.identityMappings.some(mapping =>
    mapping.reasons.includes("RECORD_TOMBSTONE") && mapping.source.role === "CANONICAL_FACT"
    && mapping.target.role === "CANONICAL_FACT" && mapping.source.surfaceId === listing.surfaceId
    && mapping.target.surfaceId === listing.surfaceId && mapping.source.origin === listing.origin
    && mapping.target.origin === listing.origin
    && mapping.source.signal === "table:" + listing.origin + "#BUNDLED_PUBLIC_WELCOME_BONUSES"
    && mapping.target.signal === "table:" + listing.origin + "#RETIRED_PUBLIC_WELCOME_BONUS_IDS"
    && mapping.source.entityPath === "$/@id=" + listing.recordId
    && mapping.target.entityPath === "$/@value=" + listing.recordId);
  const addition = artifact.additions.some(entry => entry.target.role === "CANONICAL_FACT"
    && entry.target.surfaceId === listing.surfaceId && entry.target.origin === listing.origin
    && entry.target.signal === "table:" + listing.origin + "#BUNDLED_PUBLIC_WELCOME_BONUSES"
    && entry.target.entityPath === "$/@id=" + listing.successorId);
  if (!tombstone || !addition) errors.push("LISTING_ADOPTED_REPLACEMENT_REQUIRED");
  if (!replacementExists(targetLinks, targetSummary, listing) || !replacementExists(currentLinks, currentSummary, listing)) {
    errors.push("LISTING_CURRENT_AND_HISTORICAL_SUCCESSOR_REQUIRED");
  }
  return errors;
}
