// Read the asset inventories from their syntax, not from their formatting.
//
// The first readers were regexes anchored on how the files happen to be laid
// out today. Inserting a newline before one `catalogId` dropped Marriott's logo
// from the audit while the reader still reported a complete inventory — both
// the count and the extraction rested on the same assumption, so their
// agreement proved nothing. Changing the indentation of the bundled SVG map
// from two spaces to four returned zero entries with no completeness status at
// all. Both are valid edits, and both would silently remove a delivered asset
// from a gate that is now required to pass.
//
// So these read the declarations through the TypeScript parser the repository
// already uses. A shape this cannot resolve — a spread, a computed key, a value
// that is not a literal string — is reported as unreadable and makes the whole
// inventory incomplete. Nothing here counts entries against a second
// formatting-dependent denominator, and nothing pins today's totals.

import ts from "typescript";

function parse(fileName, text) {
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
}

/** Unwrap the wrappers a declaration may be written with, e.g. `as const`. */
function unwrap(node) {
  let current = node;
  while (current && (ts.isAsExpression(current) || ts.isParenthesizedExpression(current)
    || ts.isSatisfiesExpression?.(current) || ts.isTypeAssertionExpression?.(current))) {
    current = current.expression;
  }
  return current;
}

function findDeclaration(source, name) {
  let found = null;
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      found = unwrap(node.initializer);
    }
    if (!found) ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return found;
}

/** The string a node evaluates to, or null when it is not a plain literal. */
function literalString(node) {
  const value = unwrap(node);
  if (!value) return null;
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  return null;
}

/**
 * The URL a `new URL("...", import.meta.url).href` expression names.
 *
 * Only the literal first argument is accepted: anything computed is a value this
 * reader cannot resolve, and guessing would be the original mistake again.
 */
function assetUrlSpecifier(node) {
  let value = unwrap(node);
  if (value && ts.isPropertyAccessExpression(value)) value = unwrap(value.expression);
  if (!value || !ts.isNewExpression(value)) return literalString(node);
  if (!ts.isIdentifier(value.expression) || value.expression.text !== "URL") return null;
  return literalString(value.arguments?.[0]);
}

function propertyName(property) {
  if (!property.name) return null;
  if (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) return property.name.text;
  return null;
}

function lineOf(source, node) {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

function emptyInventory(reason) {
  return { entries: [], complete: false, unreadable: [], reason };
}

function finish(entries, unreadable, keyOf) {
  const seen = new Set();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (seen.has(key)) unreadable.push({ at: key, reason: "declared more than once" });
    seen.add(key);
  }
  return {
    entries,
    unreadable,
    complete: unreadable.length === 0,
    reason: unreadable.length === 0 ? null
      : unreadable.map((item) => `${item.at}: ${item.reason}`).join("; "),
  };
}

/** Every loyalty logo the app bundles, with the file each entry actually selects. */
export function readBundledLoyaltyLogoInventory(text, fileName = "loyaltyProgramLogoAssets.ts") {
  const source = parse(fileName, text);
  const declaration = findDeclaration(source, "BUNDLED_LOYALTY_PROGRAM_LOGOS");
  if (!declaration || !ts.isArrayLiteralExpression(declaration)) {
    return emptyInventory("BUNDLED_LOYALTY_PROGRAM_LOGOS is not an array literal in this module");
  }
  const entries = [];
  const unreadable = [];
  for (const element of declaration.elements) {
    const object = unwrap(element);
    const at = `line ${lineOf(source, element)}`;
    if (!object || !ts.isObjectLiteralExpression(object)) {
      unreadable.push({ at, reason: "entry is not an object literal" });
      continue;
    }
    let catalogId = null;
    let specifier = null;
    let rejected = false;
    for (const property of object.properties) {
      if (!ts.isPropertyAssignment(property)) {
        unreadable.push({ at, reason: "entry uses a spread or shorthand this reader cannot resolve" });
        rejected = true;
        break;
      }
      const key = propertyName(property);
      if (key === "catalogId") catalogId = literalString(property.initializer);
      if (key === "src") specifier = assetUrlSpecifier(property.initializer);
    }
    if (rejected) continue;
    if (!catalogId || !specifier) {
      unreadable.push({ at, reason: "entry has no literal catalogId and asset url" });
      continue;
    }
    entries.push({ catalogId, file: specifier.split("?")[0].split("/").pop() });
  }
  return finish(entries, unreadable, (entry) => entry.catalogId);
}

/**
 * The bundled SVG map, keyed by the brand-asset kind the registry itself binds
 * each map to rather than by a naming convention.
 */
export function readBundledSvgInventory(text, fileName = "index.ts") {
  const source = parse(fileName, text);
  const registry = findDeclaration(source, "brandAssetRegistry");
  if (!registry || !ts.isObjectLiteralExpression(registry)) {
    return { ...emptyInventory("brandAssetRegistry is not an object literal in this module"), assets: {} };
  }
  const assets = {};
  const entries = [];
  const unreadable = [];
  for (const property of registry.properties) {
    if (!ts.isPropertyAssignment(property) || !propertyName(property)) {
      unreadable.push({ at: "brandAssetRegistry", reason: "a kind is declared in a shape this reader cannot resolve" });
      continue;
    }
    const kind = propertyName(property);
    assets[kind] = {};
    const target = unwrap(property.initializer);
    const map = ts.isIdentifier(target) ? findDeclaration(source, target.text) : target;
    if (!map || !ts.isObjectLiteralExpression(map)) {
      unreadable.push({ at: kind, reason: "the map bound to this kind is not an object literal" });
      continue;
    }
    for (const asset of map.properties) {
      const at = `${kind} line ${lineOf(source, asset)}`;
      if (!ts.isPropertyAssignment(asset) || !propertyName(asset)) {
        unreadable.push({ at, reason: "asset is declared in a shape this reader cannot resolve" });
        continue;
      }
      const specifier = assetUrlSpecifier(asset.initializer);
      if (!specifier) {
        unreadable.push({ at: `${at} (${propertyName(asset)})`, reason: "asset url is not a literal" });
        continue;
      }
      const file = specifier.split("/").pop();
      assets[kind][propertyName(asset)] = file;
      entries.push({ kind, identifier: propertyName(asset), file });
    }
  }
  return { ...finish(entries, unreadable, (entry) => `${entry.kind}:${entry.identifier}`), assets };
}

/** The bundled loyalty catalog, with the logo URL each program advertises. */
export function readBundledLoyaltyCatalogInventory(text, fileName = "loyaltyProgramCatalog.js") {
  const source = parse(fileName, text);
  const declaration = findDeclaration(source, "BUNDLED_LOYALTY_PROGRAMS");
  if (!declaration || !ts.isArrayLiteralExpression(declaration)) {
    return emptyInventory("BUNDLED_LOYALTY_PROGRAMS is not an array literal in this module");
  }
  const entries = [];
  const unreadable = [];
  for (const element of declaration.elements) {
    const object = unwrap(element);
    const at = `line ${lineOf(source, element)}`;
    if (!object || !ts.isObjectLiteralExpression(object)) {
      unreadable.push({ at, reason: "entry is not an object literal" });
      continue;
    }
    let id = null;
    let logoUrl = null;
    let hasLogoProperty = false;
    for (const property of object.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const key = propertyName(property);
      if (key === "id") id = literalString(property.initializer);
      if (key === "logoUrl") {
        hasLogoProperty = true;
        logoUrl = literalString(property.initializer);
      }
    }
    if (!id) {
      unreadable.push({ at, reason: "entry has no literal id" });
      continue;
    }
    if (hasLogoProperty && logoUrl == null) {
      unreadable.push({ at: id, reason: "logoUrl is not a literal string" });
      continue;
    }
    entries.push({ id, logoUrl });
  }
  return finish(entries, unreadable, (entry) => entry.id);
}
