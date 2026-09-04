import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

const SOURCE_ROOTS = ["src", "worker/src", "shared", "scripts"];
const SOURCE_SCAN_ROOTS = ["src", "worker/src", "shared"];
const EXCLUDED_SOURCE_DIRECTORIES = new Set(["__tests__", "build", "coverage", "dist", "generated", "test", "tests"]);
const EXTRA_SOURCE_PATHS = ["scripts/asc_update.js", "scripts/asc_privacy_audit.js"];
const SOURCE_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"]);
const REGISTRY_PATH = "catalog/stale-table-registry.json";
const SEMANTIC_COLLECTION_PATTERN = /(?:catalog|database|registry|quick.*pick|merchant|payoff|strateg|reward|offer|plan|policy|alias|category|institution|issuer|currency|pricing|tier|product|limit|cap|threshold|config|loyalty|subscription|renewal|tax|bracket|deduction|provider|model|template|cancel|boost|valuation|rotating|bank|asset|program|cash|financial|mcc|ticker|stock|fund|crypto|benefit|bonus|incentive|rule)/i;
const NON_FACTUAL_DECLARATION_PATTERN = /(?:style|layout|color|padding|margin|z.?index|width|height|runtime|cache|counter|sequence|subscriber|dependencies|internals?|empty.*state|default.*state|timeout|delay)/i;
const FACTUAL_SCALAR_NAME_PATTERN = /(?:price|pricing|apy|apr|fee|cost|amount|limit|cap|threshold|coverage|institution|audit|chat|retention|month|year|percent|currency|balance|spend|income|debt|saving|reward|offer|bonus|tax|rate)/i;
const NON_FACTUAL_SCALAR_NAME_PATTERN = /(?:timeout|delay|_ms|width|height|padding|margin|z.?index|size|length|depth|sequence|counter|cache|retry|request|per_ip|storage_key|base_id|revision|version)/i;
// Presentation geometry, gesture physics, and control-rendering switches. This is
// deliberately NOT part of NON_FACTUAL_SCALAR_NAME_PATTERN: that pattern also vetoes
// nested property claims, where names like feeGrid, apyGap or rewardRateGrid are
// genuine financial facts. This one applies to module-scope scalar declarations only.
const PRESENTATION_SCALAR_NAME_PATTERN = /(?:gap|spacing|grid|_px|velocity|dismiss.?threshold|native.?select)/i;
// Money-bearing vocabulary. A binding naming any of this is never treated as
// presentation, however the rest of its name reads, so SPEND_VELOCITY_LIMIT,
// COVERAGE_GAP_THRESHOLD and AIRLINE_FEE_CREDIT_PX stay under census governance.
const MONETARY_SCALAR_NAME_PATTERN =
  /(?:price|pricing|fee|cost|amount|credit|balance|spend|income|coverage|valuation|interest|payout|refund|discount|cash.?back|bonus|tax|(?:^|_)(?:apr|apy|rates?|limits?|caps?|points?)(?:$|_))/i;
const FACTUAL_SCALAR_VALUE_PATTERN = /(?:[$€£]\s*\d|\d[\d,]*(?:\.\d+)?\s*(?:%|\+|days?|months?|years?|institutions?|audits?|chats?)\b)/i;
const SEMANTIC_BOOLEAN_NAME_PATTERN = /(?:allow|enable|disable|public|official|supported|eligible|available|required|feature|policy|catalog|offer|reward|plan|pricing|merchant|institution)/i;
const SEMANTIC_WRAPPER_PATTERN = /^(?:define|create|make|build|register|load).*(?:catalog|database|registry|policy|config|offers?|rewards?|merchants?|institutions?|pricing|plans?)/i;
const DEFAULT_EXPORT_BINDING = "DEFAULT_EXPORT";
const NESTED_FACTUAL_TOPIC_PATTERN = /(?:privacy|private|security|secure|encrypt|sell|share|provider|model|plaid|bank|institution|plan|tier|free|pro|subscription|audit|chat|retention|reward|offer|bonus|fee|cost|price|eligible|eligibility|available|coverage|limit|competitor|merchant|catalog|data)/i;
const NESTED_FACTUAL_ASSERTION_PATTERN = /\b(?:is|are|will|can|cannot|never|always|includes?|supports?|covers?|allows?|keeps?|stays?|stores?|sends?|shares?|sells?|requires?|costs?|charges?|offers?|provides?)\b/i;
const NESTED_FACTUAL_SHORT_CLAIM_PATTERN = /\b(?:no|free|unlimited|up to|starting at|at least|at most|only)\b/i;
const NESTED_BOOLEAN_CONTEXT_PATTERN = /(?:public|official|eligible|insured|regulated|taxable)/i;
const NESTED_FACTUAL_CALL_PATTERN = /(?:publish|update|set.*(?:copy|description|subtitle|headline|metadata|notice|disclosure|privacy|terms)|render.*(?:copy|notice|disclosure)|offer|reward|pricing|benefit)/i;
const NESTED_NON_FACTUAL_CALL_PATTERN = /(?:assert|debug|error|fail|invalid|log|parse|stringify|throw|validate|warn)/i;
const NESTED_CLAIM_BINDING_PREFIX = "NESTED_CLAIM_";
const MAX_NESTED_LOCATOR_LENGTH = 4096;
const astPrinter = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true });
const EXEMPTION_MAX_AGE_DAYS = Object.freeze({
  "algorithmic-runtime": 180,
  "presentation-only": 180,
  "protocol-schema": 180,
  "static-workflow": 180,
  "test-demo-fixture": 90,
});
const ENTRY_KINDS = new Set(["table", "claim"]);
const EXEMPTION_OWNERS = new Set([
  "application-platform",
  "catalog-control",
  "product-operations",
  "security-and-privacy",
]);
const EXEMPTION_REVIEWERS = new Set([
  "application-platform-reviewer",
  "catalog-control-reviewer",
  "product-operations-reviewer",
  "security-and-privacy-reviewer",
]);
const EXEMPTION_APPROVERS = new Set([
  "application-platform-approver",
  "catalog-control-approver",
  "product-operations-approver",
  "security-and-privacy-approver",
]);
const BASE_ENTRY_KEYS = new Set([
  "binding",
  "disposition",
  "kind",
  "locator",
  "path",
  "reason",
  "reviewedAt",
  "scope",
]);
const OWNED_ENTRY_KEYS = new Set([...BASE_ENTRY_KEYS, "canonicalSignal", "coverageRole", "surface"]);
const COVERAGE_ROLES = new Set([
  "ASSET",
  "CANONICAL_DETERMINISTIC",
  "CANONICAL_FACT",
  "DERIVED",
  "REPLICA",
]);
const EXEMPT_ENTRY_KEYS = new Set([
  ...BASE_ENTRY_KEYS,
  "approvedAt",
  "approvedBy",
  "exemptionClass",
  "expiresAt",
  "owner",
  "reviewedBy",
]);
const HIGH_RISK_FINANCIAL_FACT_PATTERN = /(?:public.?offers?|welcome.?bonus|signup.?bonus|reward.?rates?|annual.?fees?|cash.?back|spend.?requirements?|points?|valuations?|tax.?(?:bracket|deduction|rate)|\bapy\b|\bapr\b|interest.?rates?|coverage.?limits?|eligibility|eligible)/i;
const INTERNAL_PROTOCOL_BINDING_PATTERN = /(?:_KEY|_EVENT|_STATUS|_FORM|_PAGE|_PX|SPACING|GAP|CONTRACT|SOURCE_.*_KEYS)$/i;
const PUBLISHED_EXTERNAL_CLAIM_PATTERN = /(?:privacy|we do not|we never|does not sell|third.party|openai|plaid|fdic|insured|app store|catalyst (?:is|offers|provides|includes)|free plan|pro plan)/i;
const VALUE_AWARE_FINANCIAL_PATTERN = /(?:\bno state income tax\b|\b(?:apr|apy|annual fee|cash back|points?|welcome bonus|signup bonus|offer|eligib\w*|tax bracket|deduction)\b[\s\S]{0,120}(?:[$€£]?\d|free|none)|(?:[$€£]\s*\d|\d+(?:\.\d+)?%)[\s\S]{0,120}\b(?:apr|apy|fee|reward|bonus|offer|tax|spend|price|cost)\b)/i;
const VALUE_AWARE_CAPABILITY_PATTERN = /(?:\bonly takes?\s+\d+\s+minutes?\b|\b\d+\s+minutes?\b[\s\S]{0,80}\b(?:setup|connect|audit|import)|auto[ -]?import|export[\s\S]{0,80}\b(?:csv|pdf|json)\b|\b(?:free|pro)\b[\s\S]{0,100}\b(?:days?|weeks?|months?|card|auto-renew|plan|limit|price)\b|\bno (?:card|auto-renewal|annual fee)\b)/i;
const KNOWN_PRODUCT_BEHAVIOR_BINDINGS = new Set([
  "DAILY_CHECK_IN_OPTIONS",
  "FREE_GATE_TYPES",
  "NET_WORTH_SNAPSHOT_LIMIT",
  "PAGE_CONFIG",
  "TERMINAL_INCENTIVE_STATUSES",
  "TRIAL_OFFER_PAGE",
]);
const KNOWN_USER_VISIBLE_DEMO_BINDINGS = new Set([
  "DEMO_FEATURE_OUTLINE",
  "DEMO_PERSONA",
  "DEMO_PHASE_TOUR",
  "DEMO_SCENARIO_SUMMARIES",
]);
const KNOWN_PUBLISHED_CAPABILITY_BINDINGS = new Set(["COACHMARKS", "GUIDE_PATHS"]);
const EXEMPTION_CLASSES = new Set([
  "algorithmic-runtime",
  "presentation-only",
  "protocol-schema",
  "static-workflow",
  "test-demo-fixture",
]);

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function relativePath(root, filePath) {
  return toPosix(path.relative(root, filePath));
}

function walkFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory() && !EXCLUDED_SOURCE_DIRECTORIES.has(entry.name)) files.push(...walkFiles(absolute));
    else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) files.push(absolute);
  }
  return files;
}

function sourceFiles(root) {
  const directoryFiles = SOURCE_SCAN_ROOTS.flatMap((relative) => walkFiles(path.join(root, relative)));
  const extraFiles = EXTRA_SOURCE_PATHS
    .map((relative) => path.join(root, relative))
    .filter((file) => fs.existsSync(file));
  return [...new Set([...directoryFiles, ...extraFiles])]
    .filter((file) => {
      const relative = relativePath(root, file);
      return !/\.(?:test|spec)\.[^.]+$/.test(relative) && !relative.endsWith(".d.ts");
    })
    .sort();
}

function scriptKind(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".ts") return ts.ScriptKind.TS;
  if (extension === ".tsx") return ts.ScriptKind.TSX;
  if (extension === ".jsx") return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function parseSource(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(filePath),
  );
  if (sourceFile.parseDiagnostics.length > 0) {
    const diagnostic = sourceFile.parseDiagnostics[0];
    throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, " "));
  }
  return sourceFile;
}

function unwrapExpression(node) {
  let current = node;
  while (
    current && (
      ts.isParenthesizedExpression(current)
      || ts.isAsExpression(current)
      || ts.isTypeAssertionExpression(current)
      || ts.isSatisfiesExpression(current)
    )
  ) current = current.expression;
  return current;
}

function topLevelDeclarations(sourceFile) {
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
    } else if (ts.isExportAssignment(statement) && statement.isExportEquals !== true) {
      declarations.set(DEFAULT_EXPORT_BINDING, statement.expression);
    }
  }
  return declarations;
}

function mutableTopLevelBindings(sourceFile) {
  const mutable = new Set();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) !== 0) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) mutable.add(declaration.name.text);
    }
  }
  return mutable;
}

// A module-scope scalar is suppressed only when it is unmistakably presentation or
// transient session state. A binding that names a high-risk financial fact is never
// suppressed, whatever else its name contains, so a constant like GAP_CARD_REWARD_RATE
// or REWARD_RATE_GRID stays under census governance.
function isSuppressedRuntimeScalar(binding, value, mutableBindings) {
  if (HIGH_RISK_FINANCIAL_FACT_PATTERN.test(binding) || MONETARY_SCALAR_NAME_PATTERN.test(binding)) return false;
  // Only a mutable boolean is a session flag. A mutable number or string can hold a
  // lazily initialised or cached external fact, so those stay discoverable.
  if (mutableBindings.has(binding)) return typeof value === "boolean";
  return PRESENTATION_SCALAR_NAME_PATTERN.test(binding);
}

function resolvesToCollection(node, declarations, seen = new Set()) {
  const current = unwrapExpression(node);
  if (!current) return false;
  if (
    ts.isArrayLiteralExpression(current)
    || ts.isObjectLiteralExpression(current)
    || ts.isEnumDeclaration(current)
  ) return true;
  if (ts.isConditionalExpression(current)) {
    return resolvesToCollection(current.whenTrue, declarations, new Set(seen))
      || resolvesToCollection(current.whenFalse, declarations, new Set(seen));
  }
  if (
    ts.isNewExpression(current)
    && ts.isIdentifier(current.expression)
    && ["Map", "Set"].includes(current.expression.text)
  ) return true;
  if (
    ts.isCallExpression(current)
    && ts.isPropertyAccessExpression(current.expression)
    && ts.isIdentifier(current.expression.expression)
    && current.expression.expression.text === "Object"
    && ["freeze", "fromEntries"].includes(current.expression.name.text)
  ) {
    return current.expression.name.text === "fromEntries"
      || resolvesToCollection(current.arguments[0], declarations, seen);
  }
  if (
    ts.isCallExpression(current)
    && ts.isIdentifier(current.expression)
    && SEMANTIC_WRAPPER_PATTERN.test(current.expression.text)
  ) {
    return current.arguments.length === 0
      || current.arguments.some((argument) => resolvesToCollection(argument, declarations, new Set(seen)));
  }
  if (ts.isIdentifier(current) && declarations.has(current.text) && !seen.has(current.text)) {
    seen.add(current.text);
    return resolvesToCollection(declarations.get(current.text), declarations, seen);
  }
  return false;
}

function scalarLiteral(node, declarations, seen = new Set()) {
  const current = unwrapExpression(node);
  if (!current) return undefined;
  if (ts.isStringLiteralLike(current) || ts.isNoSubstitutionTemplateLiteral(current)) return current.text;
  if (ts.isNumericLiteral(current)) return Number(current.text);
  if (current.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (current.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(current) && ts.isNumericLiteral(current.operand)) {
    const value = Number(current.operand.text);
    return current.operator === ts.SyntaxKind.MinusToken ? -value : value;
  }
  if (ts.isIdentifier(current) && declarations.has(current.text) && !seen.has(current.text)) {
    seen.add(current.text);
    return scalarLiteral(declarations.get(current.text), declarations, seen);
  }
  if (ts.isTemplateExpression(current)) {
    let value = current.head.text;
    for (const span of current.templateSpans) {
      const expression = scalarLiteral(span.expression, declarations, new Set(seen));
      if (!["string", "number", "boolean"].includes(typeof expression)) return undefined;
      value += String(expression) + span.literal.text;
    }
    return value;
  }
  if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = scalarLiteral(current.left, declarations, new Set(seen));
    const right = scalarLiteral(current.right, declarations, new Set(seen));
    if (!["string", "number"].includes(typeof left) || !["string", "number"].includes(typeof right)) return undefined;
    return typeof left === "string" || typeof right === "string" ? String(left) + String(right) : left + right;
  }
  if (ts.isConditionalExpression(current)) {
    const whenTrue = scalarLiteral(current.whenTrue, declarations, new Set(seen));
    const whenFalse = scalarLiteral(current.whenFalse, declarations, new Set(seen));
    return typeof whenTrue === typeof whenFalse ? whenTrue : undefined;
  }
  return undefined;
}

function valueAwareExemptionRiskCodes(binding, initializer, sourceFile) {
  const text = initializer.getText(sourceFile);
  const codes = [];
  if (VALUE_AWARE_FINANCIAL_PATTERN.test(text)) codes.push("HIGH_RISK_FINANCIAL_VALUE");
  if (VALUE_AWARE_CAPABILITY_PATTERN.test(text) || KNOWN_PUBLISHED_CAPABILITY_BINDINGS.has(binding)) {
    codes.push("PUBLISHED_CAPABILITY_VALUE");
  }
  if (KNOWN_PRODUCT_BEHAVIOR_BINDINGS.has(binding)) codes.push("PRODUCT_BEHAVIOR_POLICY");
  if (KNOWN_USER_VISIBLE_DEMO_BINDINGS.has(binding)) codes.push("USER_VISIBLE_DEMO_CLAIM");
  if (binding === "US_STATES" && /no state income tax/i.test(text)) codes.push("TAX_POLICY_VALUE");
  return [...new Set(codes)].sort();
}

function collectionHasSemanticContent(initializer, sourceFile) {
  const text = initializer.getText(sourceFile);
  return text.length <= 32_000 && SEMANTIC_COLLECTION_PATTERN.test(text);
}

function isLiteralValueNode(node) {
  return (
    ts.isStringLiteralLike(node)
    || ts.isNoSubstitutionTemplateLiteral(node)
    || ts.isTemplateExpression(node)
    || ts.isJsxText(node)
    || ts.isNumericLiteral(node)
    || node.kind === ts.SyntaxKind.TrueKeyword
    || node.kind === ts.SyntaxKind.FalseKeyword
  );
}

function nodeIsPropertyName(node) {
  const parent = node.parent;
  return Boolean(parent) && (
    (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent))
      && parent.name === node
    || ts.isJsxAttribute(parent) && parent.name === node
    || ts.isImportDeclaration(parent) && parent.moduleSpecifier === node
    || ts.isExportDeclaration(parent) && parent.moduleSpecifier === node
  );
}

function directPropertyContext(node, sourceFile) {
  let expression = node;
  while (
    expression.parent
    && (
      ts.isParenthesizedExpression(expression.parent)
      || ts.isAsExpression(expression.parent)
      || ts.isTypeAssertionExpression(expression.parent)
      || ts.isSatisfiesExpression(expression.parent)
      || ts.isPrefixUnaryExpression(expression.parent)
    )
  ) expression = expression.parent;
  const parent = expression.parent;
  if (parent && ts.isPropertyAssignment(parent) && unwrapExpression(parent.initializer) === unwrapExpression(expression)) {
    return parent.name.getText(sourceFile);
  }
  if (parent && ts.isJsxExpression(parent) && parent.expression === expression) {
    const attribute = parent.parent;
    if (attribute && ts.isJsxAttribute(attribute)) return attribute.name.getText(sourceFile);
  }
  return "";
}

function enclosingCallArgument(node, sourceFile) {
  let current = node;
  for (let depth = 0; current.parent && depth < 8; depth += 1, current = current.parent) {
    if (ts.isFunctionLike(current.parent)) break;
    if (ts.isCallExpression(current.parent)) {
      const index = current.parent.arguments.findIndex((argument) =>
        argument === current || argument.pos <= node.pos && argument.end >= node.end);
      if (index >= 0) {
        return {
          callee: current.parent.expression.getText(sourceFile),
          index,
        };
      }
    }
  }
  return null;
}

function isInsideJsx(node) {
  let current = node.parent;
  while (current) {
    if (
      ts.isJsxElement(current)
      || ts.isJsxSelfClosingElement(current)
      || ts.isJsxFragment(current)
      || ts.isJsxAttribute(current)
    ) return true;
    if (ts.isFunctionLike(current) || ts.isStatement(current)) return false;
    current = current.parent;
  }
  return false;
}

function literalCandidateValue(node, sourceFile) {
  if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isJsxText(node)) return node.text.replace(/\s+/g, " ").trim();
  if (ts.isNumericLiteral(node)) {
    return node.parent && ts.isPrefixUnaryExpression(node.parent)
      && node.parent.operator === ts.SyntaxKind.MinusToken
      ? -Number(node.text)
      : Number(node.text);
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isTemplateExpression(node)) return node.getText(sourceFile);
  return undefined;
}

function nestedNodeIsFactual(node, sourceFile) {
  if (!isLiteralValueNode(node) || nodeIsPropertyName(node)) return false;
  const value = literalCandidateValue(node, sourceFile);
  const propertyName = directPropertyContext(node, sourceFile);
  const call = enclosingCallArgument(node, sourceFile);
  const jsx = isInsideJsx(node);
  if (typeof value === "number") {
    return Boolean(propertyName)
      && FACTUAL_SCALAR_NAME_PATTERN.test(propertyName)
      && !NON_FACTUAL_SCALAR_NAME_PATTERN.test(propertyName);
  }
  if (typeof value === "boolean") {
    return Boolean(propertyName)
      && NESTED_BOOLEAN_CONTEXT_PATTERN.test(propertyName)
      && !NON_FACTUAL_SCALAR_NAME_PATTERN.test(propertyName);
  }
  if (!nonBlank(value)) return false;
  const quantitative = FACTUAL_SCALAR_VALUE_PATTERN.test(value);
  const topicClaim = NESTED_FACTUAL_TOPIC_PATTERN.test(value)
    && (
      NESTED_FACTUAL_ASSERTION_PATTERN.test(value)
      || NESTED_FACTUAL_SHORT_CLAIM_PATTERN.test(value)
    );
  if (propertyName) {
    return quantitative
      || topicClaim
      || (
        FACTUAL_SCALAR_NAME_PATTERN.test(propertyName)
        && !NON_FACTUAL_SCALAR_NAME_PATTERN.test(propertyName)
        && NESTED_FACTUAL_TOPIC_PATTERN.test(value)
      );
  }
  if (jsx) return quantitative || topicClaim;
  if (call) {
    return !NESTED_NON_FACTUAL_CALL_PATTERN.test(call.callee)
      && NESTED_FACTUAL_CALL_PATTERN.test(call.callee)
      && (quantitative || topicClaim);
  }
  return topicClaim;
}

function sourceOccurrences(source, locator) {
  if (!locator) return 0;
  return source.split(locator).length - 1;
}

function uniqueTextWindow(text, source) {
  if (!text) return "";
  if (text.length <= MAX_NESTED_LOCATOR_LENGTH && sourceOccurrences(source, text) === 1) return text;
  const sizes = [256, 512, 1024, 2048, MAX_NESTED_LOCATOR_LENGTH];
  for (const size of sizes) {
    if (text.length < size) continue;
    const maximumStart = text.length - size;
    const starts = [...new Set([
      0,
      Math.floor(maximumStart / 4),
      Math.floor(maximumStart / 2),
      Math.floor(maximumStart * 3 / 4),
      maximumStart,
    ])];
    for (const start of starts) {
      const window = text.slice(start, start + size);
      if (sourceOccurrences(source, window) === 1) return window;
    }
  }
  return "";
}

function uniqueLocatorNode(node, sourceFile) {
  let current = node;
  while (current && current !== sourceFile) {
    const locator = uniqueTextWindow(current.getText(sourceFile), sourceFile.text);
    if (locator) return { node: current, locator };
    current = current.parent;
  }
  return null;
}

function nestedClaimLocatorKey(relative, locator) {
  return toPosix(relative) + "\u0000" + locator;
}

function registryNestedClaimBindings(registry) {
  const bindings = new Map();
  const collisions = new Set();
  if (!Array.isArray(registry?.entries)) return bindings;
  for (const entry of registry.entries) {
    if (
      !isPlainObject(entry)
      || (entry.kind || "table") !== "claim"
      || entry.scope !== "auto"
      || !nonBlank(entry.path)
      || !nonBlank(entry.binding)
      || !entry.binding.startsWith(NESTED_CLAIM_BINDING_PREFIX)
      || !nonEmptyLocator(entry.locator)
    ) continue;
    const key = nestedClaimLocatorKey(entry.path, entry.locator);
    if (collisions.has(key)) continue;
    const prior = bindings.get(key);
    if (prior && prior !== entry.binding) {
      bindings.delete(key);
      collisions.add(key);
      continue;
    }
    bindings.set(key, entry.binding);
  }
  return bindings;
}

function stableObjectIdentity(objectLiteral, sourceFile) {
  if (!ts.isObjectLiteralExpression(objectLiteral)) return "";
  const identityNames = /^(?:id|key|code|slug|name|title|type|kind|category|provider|issuer|symbol)$/i;
  for (const property of objectLiteral.properties) {
    if (!ts.isPropertyAssignment(property) || !property.name || !identityNames.test(property.name.getText(sourceFile))) continue;
    const value = unwrapExpression(property.initializer);
    if (ts.isStringLiteralLike(value) || ts.isNumericLiteral(value)) {
      return property.name.getText(sourceFile) + "=" + value.text;
    }
  }
  return "";
}

function compactAstIdentity(node, sourceFile) {
  const canonical = astPrinter.printNode(ts.EmitHint.Unspecified, node, sourceFile);
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

function semanticAnchor(node, sourceFile) {
  const parts = [];
  let current = node;
  while (current.parent && current.parent !== sourceFile) {
    const parent = current.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
      parts.push("variable:" + parent.name.text);
    } else if (
      (ts.isFunctionDeclaration(parent) || ts.isMethodDeclaration(parent) || ts.isClassDeclaration(parent))
      && parent.name
    ) {
      parts.push(ts.SyntaxKind[parent.kind] + ":" + parent.name.getText(sourceFile));
    } else if (ts.isPropertyAssignment(parent) && parent.name) {
      const objectIdentity = stableObjectIdentity(parent.parent, sourceFile);
      parts.push("property:" + parent.name.getText(sourceFile) + (objectIdentity ? "/object:" + objectIdentity : ""));
    } else if (ts.isJsxAttribute(parent)) {
      parts.push("jsx-attribute:" + parent.name.getText(sourceFile));
    } else if (ts.isJsxElement(parent) || ts.isJsxSelfClosingElement(parent)) {
      const opening = ts.isJsxElement(parent) ? parent.openingElement : parent;
      const tag = opening.tagName.getText(sourceFile);
      const identityAttribute = opening.attributes.properties.find((attribute) =>
        ts.isJsxAttribute(attribute)
        && /^(?:id|key|name|data-testid|aria-label)$/.test(attribute.name.getText(sourceFile))
        && attribute.initializer);
      const identity = identityAttribute ? "/" + identityAttribute.getText(sourceFile) : "";
      parts.push("jsx:" + tag + identity);
    } else if (ts.isCallExpression(parent)) {
      const argumentIndex = parent.arguments.findIndex((argument) =>
        argument === current || argument.pos <= node.pos && argument.end >= node.end);
      if (argumentIndex >= 0) {
        parts.push("call:" + parent.expression.getText(sourceFile) + "/arg:" + argumentIndex);
      }
    } else if (ts.isIfStatement(parent) && parent.expression) {
      parts.push("if:" + compactAstIdentity(parent.expression, sourceFile));
    } else if (ts.isConditionalExpression(parent) && parent.condition) {
      parts.push("conditional:" + compactAstIdentity(parent.condition, sourceFile));
    } else if (ts.isCaseClause(parent) || ts.isDefaultClause(parent)) {
      parts.push(ts.isCaseClause(parent)
        ? "case:" + compactAstIdentity(parent.expression, sourceFile)
        : "case:default");
    }
    current = parent;
  }
  return parts.reverse().join("/");
}

function semanticChildren(node) {
  const children = [];
  ts.forEachChild(node, (child) => {
    children.push(child);
  });
  return children;
}

function structuralClaimPath(node, sourceFile) {
  const indexes = [];
  let current = node;
  while (current.parent && current.parent !== sourceFile) {
    const parent = current.parent;
    const children = semanticChildren(parent);
    const index = children.indexOf(current);
    indexes.push(index < 0 ? "x" : String(index));
    if (
      ts.isVariableDeclaration(parent)
      || ts.isFunctionDeclaration(parent)
      || ts.isMethodDeclaration(parent)
      || ts.isClassDeclaration(parent)
    ) break;
    current = parent;
  }
  return indexes.reverse().join(".");
}

function nestedClaimIdentity(node, sourceFile) {
  const propertyName = directPropertyContext(node, sourceFile);
  const call = enclosingCallArgument(node, sourceFile);
  const role = propertyName
    ? "property:" + propertyName
    : call
      ? "call:" + call.callee + "/arg:" + call.index
      : isInsideJsx(node)
        ? "jsx-content"
        : ts.SyntaxKind[node.kind];
  return semanticAnchor(node, sourceFile)
    + "|" + role
    + "|" + ts.SyntaxKind[node.kind]
    + "|ast:" + structuralClaimPath(node, sourceFile);
}

function protectDeclarationDependencies(initializer, declarations, protectedInitializers, seen = new Set()) {
  if (!initializer || protectedInitializers.has(initializer)) return;
  protectedInitializers.add(initializer);
  function visit(node) {
    if (ts.isIdentifier(node) && declarations.has(node.text) && !seen.has(node.text)) {
      const nextSeen = new Set(seen);
      nextSeen.add(node.text);
      protectDeclarationDependencies(declarations.get(node.text), declarations, protectedInitializers, nextSeen);
    }
    ts.forEachChild(node, visit);
  }
  visit(initializer);
}

function automaticNestedFactualClaims(filePath, sourceFile, protectedInitializers, stableBindings = new Map()) {
  const relativeIdentity = toPosix(filePath);
  const claims = [];
  const errors = [];
  const bindings = new Map();
  function visit(node) {
    if (protectedInitializers.has(node)) return;
    if (nestedNodeIsFactual(node, sourceFile)) {
      const located = uniqueLocatorNode(node, sourceFile);
      const diagnostic = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      if (!located) {
        errors.push("AMBIGUOUS_NESTED_FACTUAL_CLAIM line " + (diagnostic.line + 1));
        return;
      }
      const digest = crypto.createHash("sha256")
        .update(relativeIdentity + "|" + nestedClaimIdentity(node, sourceFile))
        .digest("hex")
        .slice(0, 20)
        .toUpperCase();
      const generatedBinding = NESTED_CLAIM_BINDING_PREFIX + digest;
      const binding = stableBindings.get(nestedClaimLocatorKey(relativeIdentity, located.locator))
        || generatedBinding;
      const prior = bindings.get(binding);
      if (prior && prior !== located.locator) {
        errors.push("NESTED_FACTUAL_CLAIM_ID_COLLISION " + binding);
        return;
      }
      bindings.set(binding, located.locator);
      claims.push({
        binding,
        kind: "claim",
        locator: located.locator,
        diagnosticLine: diagnostic.line + 1,
      });
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  const unique = new Map();
  for (const claim of claims) {
    const key = claim.binding + "|" + claim.locator;
    if (!unique.has(key)) unique.set(key, claim);
  }
  return { claims: [...unique.values()], errors };
}

function automaticSemanticDeclarationsInFile(filePath, stablePath = filePath, stableBindings = new Map()) {
  const sourceFile = parseSource(filePath);
  const declarations = topLevelDeclarations(sourceFile);
  const mutableBindings = mutableTopLevelBindings(sourceFile);
  const candidates = [];
  const semanticPath = SEMANTIC_COLLECTION_PATTERN.test(path.basename(filePath));
  const protectedInitializers = new Set();
  for (const [binding, initializer] of declarations) {
    if (resolvesToCollection(initializer, declarations)) {
      if (
        !NON_FACTUAL_DECLARATION_PATTERN.test(binding)
        && (
          binding === DEFAULT_EXPORT_BINDING && semanticPath
          || SEMANTIC_COLLECTION_PATTERN.test(binding)
          || collectionHasSemanticContent(initializer, sourceFile)
        )
      ) {
        candidates.push({
          binding,
          kind: "table",
          exemptionRiskCodes: valueAwareExemptionRiskCodes(binding, initializer, sourceFile),
        });
        protectDeclarationDependencies(initializer, declarations, protectedInitializers);
      }
      continue;
    }
    const value = scalarLiteral(initializer, declarations);
    if (
      ["number", "string", "boolean"].includes(typeof value)
      && !isSuppressedRuntimeScalar(binding, value, mutableBindings)
      && !NON_FACTUAL_SCALAR_NAME_PATTERN.test(binding)
      && (
        FACTUAL_SCALAR_NAME_PATTERN.test(binding)
        || (typeof value === "string" && FACTUAL_SCALAR_VALUE_PATTERN.test(value))
        || (typeof value === "boolean" && SEMANTIC_BOOLEAN_NAME_PATTERN.test(binding))
      )
    ) {
      candidates.push({
        binding,
        kind: "claim",
        exemptionRiskCodes: valueAwareExemptionRiskCodes(binding, initializer, sourceFile),
      });
      protectDeclarationDependencies(initializer, declarations, protectedInitializers);
    }
  }
  const nested = automaticNestedFactualClaims(stablePath, sourceFile, protectedInitializers, stableBindings);
  candidates.push(...nested.claims);
  return { declarations: [...declarations.keys()], candidates, errors: nested.errors };
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function declarationKey(relative, binding) {
  return `${relative}#${binding}`;
}

function registryKey(kind, relative, binding) {
  return `${kind}:${relative}#${binding}`;
}

function signalFor(kind, relative, binding) {
  return `${kind}:${relative}#${binding}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function nonBlank(value) {
  return typeof value === "string" && value.trim() === value && value.length > 0;
}

function nonEmptyLocator(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isoDateValue(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return Number.NaN;
  return Date.parse(value + "T00:00:00.000Z");
}

function exemptionCurrentnessImpact(entry, kind, automatic) {
  const subject = [entry.path, entry.binding, entry.locator].filter(Boolean).join(" ");
  const valueRiskCodes = automatic?.exemptionRiskCodes || [];
  const highRiskFinancial = valueRiskCodes.some((code) =>
    ["HIGH_RISK_FINANCIAL_VALUE", "TAX_POLICY_VALUE"].includes(code))
    || (
      !INTERNAL_PROTOCOL_BINDING_PATTERN.test(entry.binding || "")
      && HIGH_RISK_FINANCIAL_FACT_PATTERN.test(subject)
    );
  const publishedOrExternalClaim = kind === "claim"
    && (
      /^scripts\/(?:asc_update|asc_privacy_audit)\.js$/.test(entry.path || "")
      || PUBLISHED_EXTERNAL_CLAIM_PATTERN.test(subject)
      || valueRiskCodes.some((code) =>
        ["PUBLISHED_CAPABILITY_VALUE", "PRODUCT_BEHAVIOR_POLICY", "USER_VISIBLE_DEMO_CLAIM"].includes(code))
    );
  return {
    blocksCurrentness: highRiskFinancial || publishedOrExternalClaim,
    highRiskFinancial,
    publishedOrExternalClaim,
    valueRiskCodes,
  };
}

function readRegistry(root, errors) {
  const absolute = path.join(root, REGISTRY_PATH);
  try {
    const registry = JSON.parse(fs.readFileSync(absolute, "utf8"));
    if (!isPlainObject(registry)) throw new Error("root must be an object");
    return registry;
  } catch (error) {
    errors.push(`${REGISTRY_PATH} is not valid JSON: ${error.message}`);
    return null;
  }
}

function discoverDeclarations(root, errors, stableBindings = new Map()) {
  const declarations = new Map();
  const automaticCandidates = new Map();
  for (const absolute of sourceFiles(root)) {
    const relative = relativePath(root, absolute);
    let discovered;
    try {
      discovered = automaticSemanticDeclarationsInFile(absolute, relative, stableBindings);
    } catch (error) {
      errors.push(`SEMANTIC_AST_PARSE_ERROR ${relative}: ${error.message}`);
      continue;
    }
    for (const issue of discovered.errors || []) errors.push(issue + " " + relative);
    for (const binding of discovered.declarations) {
      declarations.set(declarationKey(relative, binding), { path: relative, binding });
    }
    for (const candidate of discovered.candidates) {
      automaticCandidates.set(declarationKey(relative, candidate.binding), {
        path: relative,
        binding: candidate.binding,
        kind: candidate.kind,
        ...(candidate.locator ? { locator: candidate.locator } : {}),
        ...(candidate.diagnosticLine ? { diagnosticLine: candidate.diagnosticLine } : {}),
        ...(candidate.exemptionRiskCodes?.length
          ? { exemptionRiskCodes: candidate.exemptionRiskCodes }
          : {}),
      });
    }
  }
  return { declarations, automaticCandidates };
}

function validateEntry(entry, index, declarations, autoCandidates, root, errors, asOf) {
  const field = `stale-table-registry.entries[${index}]`;
  if (!isPlainObject(entry)) {
    errors.push(`${field} must be an object`);
    return null;
  }
  const kind = entry.kind || "table";
  const allowedKeys = entry.disposition === "exempt" ? EXEMPT_ENTRY_KEYS : OWNED_ENTRY_KEYS;
  for (const key of Object.keys(entry)) {
    if (!allowedKeys.has(key)) errors.push(`${field}.${key} is unknown for ${entry.disposition || "unknown"} entries`);
  }
  for (const key of ["path", "binding", "scope", "disposition", "reason", "reviewedAt"]) {
    if (!nonBlank(entry[key])) errors.push(`${field}.${key} must be a non-blank trimmed string`);
  }
  if (!ENTRY_KINDS.has(kind)) errors.push(`${field}.kind must be one of ${[...ENTRY_KINDS].join(", ")}`);
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(entry.binding || "")) {
    errors.push(`${field}.binding must be a JavaScript identifier`);
  }
  if (!SOURCE_ROOTS.some((sourceRoot) => entry.path === sourceRoot || entry.path.startsWith(`${sourceRoot}/`))) {
    errors.push(`${field}.path must be inside ${SOURCE_ROOTS.join(", ")}`);
  }
  if (entry.scope !== "auto" && entry.scope !== "manual") errors.push(`${field}.scope must be auto or manual`);
  if (entry.disposition !== "owned" && entry.disposition !== "exempt") {
    errors.push(`${field}.disposition must be owned or exempt`);
  }
  if ((entry.reason || "").length < 24) errors.push(`${field}.reason must explain the upkeep boundary`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewedAt || "")) {
    errors.push(`${field}.reviewedAt must be an ISO date`);
  }

  const declaration = declarationKey(entry.path, entry.binding);
  const absolute = path.join(root, entry.path || "");
  const hasLocator = Object.hasOwn(entry, "locator");
  if (kind === "table" && hasLocator) errors.push(`${field}.locator is only allowed for claim entries`);
  if (kind === "claim" && hasLocator && !nonEmptyLocator(entry.locator)) {
    errors.push(`${field}.locator must contain non-whitespace text`);
  }
  if (kind === "claim" && hasLocator && fs.existsSync(absolute)) {
    const occurrences = fs.readFileSync(absolute, "utf8").split(entry.locator).length - 1;
    if (occurrences !== 1) {
      errors.push(`STALE_CLAIM_REGISTRY ${entry.path}#${entry.binding} locator resolved ${occurrences} times`);
    }
  } else if (!declarations.has(declaration)) {
    errors.push(`STALE_TABLE_REGISTRY_STALE ${declaration} no longer resolves to a top-level declaration`);
  }

  const automatic = autoCandidates.get(declaration);
  if (entry.scope === "auto" && !automatic) {
    errors.push(`SEMANTIC_REGISTRY_SCOPE ${declaration} is marked auto but no longer matches AST discovery`);
  }
  if (entry.scope === "auto" && automatic && automatic.kind !== kind) {
    errors.push(`SEMANTIC_REGISTRY_KIND ${declaration} expected ${automatic.kind} but registry has ${kind}`);
  }
  if (entry.scope === "auto" && automatic?.locator && entry.locator !== automatic.locator) {
    errors.push(`SEMANTIC_REGISTRY_LOCATOR ${declaration} no longer matches the AST claim locator`);
  }
  if (entry.scope === "manual" && automatic) {
    errors.push(`SEMANTIC_REGISTRY_SCOPE ${declaration} matches AST discovery and must use scope auto`);
  }

  let currentnessImpact = {
    blocksCurrentness: false,
    highRiskFinancial: false,
    publishedOrExternalClaim: false,
    valueRiskCodes: [],
  };
  if (entry.disposition === "owned") {
    if (!nonBlank(entry.surface)) errors.push(`${field}.surface is required for owned entries`);
    if (!COVERAGE_ROLES.has(entry.coverageRole)) {
      errors.push(`${field}.coverageRole must be one of ${[...COVERAGE_ROLES].join(", ")}`);
    }
    if (entry.coverageRole === "ASSET") {
      errors.push(`${field}.coverageRole ASSET is invalid for AST semantic entries`);
    }
    if (entry.coverageRole === "REPLICA") {
      const expectedCanonicalSignal = `collection:${entry.path}#${entry.binding}`;
      if (kind !== "table" || entry.canonicalSignal !== expectedCanonicalSignal) {
        errors.push(`${field}.canonicalSignal must be ${expectedCanonicalSignal} for same-binding table replicas`);
      }
    } else if (entry.canonicalSignal != null) {
      errors.push(`${field}.canonicalSignal is only allowed for REPLICA entries`);
    }
    for (const key of ["approvedAt", "approvedBy", "exemptionClass", "expiresAt", "owner", "reviewedBy"]) {
      if (entry[key] != null) errors.push(`${field}.${key} is not allowed for owned entries`);
    }
  } else {
    if (!EXEMPTION_CLASSES.has(entry.exemptionClass)) {
      errors.push(`${field}.exemptionClass must be one of ${[...EXEMPTION_CLASSES].join(", ")}`);
    }
    if (!EXEMPTION_OWNERS.has(entry.owner)) {
      errors.push(`${field}.owner must be one of ${[...EXEMPTION_OWNERS].join(", ")}`);
    }
    if (!EXEMPTION_REVIEWERS.has(entry.reviewedBy)) {
      errors.push(`${field}.reviewedBy must be one of ${[...EXEMPTION_REVIEWERS].join(", ")}`);
    }
    if (!EXEMPTION_APPROVERS.has(entry.approvedBy)) {
      errors.push(`${field}.approvedBy must be one of ${[...EXEMPTION_APPROVERS].join(", ")}`);
    }
    for (const key of ["approvedAt", "expiresAt"]) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(entry[key] || "")) errors.push(`${field}.${key} must be an ISO date`);
    }
    const approved = isoDateValue(entry.approvedAt);
    const reviewed = isoDateValue(entry.reviewedAt);
    const expires = isoDateValue(entry.expiresAt);
    const reference = isoDateValue(asOf);
    const maximumAge = kind === "claim"
      ? 30
      : EXEMPTION_MAX_AGE_DAYS[entry.exemptionClass] || 90;
    if (Number.isFinite(approved) && Number.isFinite(reviewed) && approved > reviewed) {
      errors.push(`SEMANTIC_EXEMPTION_APPROVAL_ORDER ${declaration} approvedAt is after reviewedAt`);
    }
    if (Number.isFinite(reviewed) && Number.isFinite(reference) && reviewed > reference) {
      errors.push(`SEMANTIC_EXEMPTION_FUTURE_REVIEW ${declaration} ${entry.reviewedAt}`);
    }
    if (Number.isFinite(approved) && Number.isFinite(reference) && approved > reference) {
      errors.push(`SEMANTIC_EXEMPTION_FUTURE_APPROVAL ${declaration} ${entry.approvedAt}`);
    }
    if (Number.isFinite(expires) && Number.isFinite(reference) && expires <= reference) {
      errors.push(`SEMANTIC_EXEMPTION_EXPIRED ${declaration} ${entry.expiresAt}`);
    }
    if (Number.isFinite(approved) && Number.isFinite(expires)) {
      const lifetimeDays = (expires - approved) / 86_400_000;
      if (lifetimeDays <= 0 || lifetimeDays > maximumAge) {
        errors.push(`SEMANTIC_EXEMPTION_TTL_INVALID ${declaration} ${lifetimeDays}d exceeds ${maximumAge}d`);
      }
    }
    currentnessImpact = exemptionCurrentnessImpact(entry, kind, automatic);
    if (currentnessImpact.valueRiskCodes.length > 0) {
      errors.push(
        `VALUE_AWARE_SEMANTIC_EXEMPTION_FORBIDDEN ${declaration} `
        + currentnessImpact.valueRiskCodes.join(","),
      );
    }
    if (currentnessImpact.highRiskFinancial) {
      errors.push(`HIGH_RISK_FINANCIAL_FACT_MAY_NOT_BE_EXEMPT ${declaration}`);
    } else if (currentnessImpact.blocksCurrentness) {
      errors.push(`SEMANTIC_EXEMPTION_CURRENTNESS_DEBT ${declaration}`);
    }
  }
  return {
    ...entry,
    kind,
    ...(entry.disposition === "exempt" ? { currentnessImpact } : {}),
    key: registryKey(kind, entry.path, entry.binding),
    declaration,
    signal: signalFor(kind, entry.path, entry.binding),
  };
}

export function discoverSemanticTables(root, { asOf = new Date().toISOString().slice(0, 10) } = {}) {
  const errors = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) errors.push("semantic registry asOf must be an ISO date");
  const registry = readRegistry(root, errors);
  if (!registry) return { errors, tables: [] };
  const stableBindings = registryNestedClaimBindings(registry);
  const { declarations, automaticCandidates: autoCandidates } = discoverDeclarations(root, errors, stableBindings);
  if (registry.schemaVersion !== 5) errors.push("stale-table-registry schemaVersion must be 5");
  if (!Array.isArray(registry.entries)) {
    errors.push("stale-table-registry entries must be an array");
    return { errors, tables: [] };
  }

  const tables = [];
  const registered = new Set();
  const registeredAutomaticDeclarations = new Set();
  registry.entries.forEach((entry, index) => {
    const table = validateEntry(entry, index, declarations, autoCandidates, root, errors, asOf);
    if (!table) return;
    if (registered.has(table.key)) errors.push(`Duplicate stale-table registry entry ${table.key}`);
    registered.add(table.key);
    if (table.scope === "auto") registeredAutomaticDeclarations.add(table.declaration);
    const absolute = path.join(root, table.path);
    tables.push({
      path: table.path,
      binding: table.binding,
      kind: table.kind,
      signal: table.signal,
      scope: table.scope,
      disposition: table.disposition,
      ...(table.surface ? {
        surface: table.surface,
        coverageRole: table.coverageRole,
        ...(table.canonicalSignal ? { canonicalSignal: table.canonicalSignal } : {}),
      } : {}),
      ...(table.exemptionClass ? {
        exemptionClass: table.exemptionClass,
        owner: table.owner,
        reviewedBy: table.reviewedBy,
        approvedBy: table.approvedBy,
        approvedAt: table.approvedAt,
        expiresAt: table.expiresAt,
        currentnessImpact: table.currentnessImpact,
      } : {}),
      ...(table.locator ? { locator: table.locator } : {}),
      declaration: table.declaration,
      reason: table.reason,
      reviewedAt: table.reviewedAt,
      ...(fs.existsSync(absolute) ? { sha256: sha256File(absolute) } : {}),
    });
  });

  for (const [declaration, candidate] of autoCandidates) {
    if (!registeredAutomaticDeclarations.has(declaration)) {
      errors.push(`UNCLASSIFIED_SEMANTIC_${candidate.kind.toUpperCase()} ${declaration}`);
    }
  }
  return {
    errors: [...new Set(errors)].sort(),
    candidates: [...autoCandidates.values()].sort((left, right) =>
      left.path.localeCompare(right.path)
      || left.binding.localeCompare(right.binding)
      || left.kind.localeCompare(right.kind)),
    exemptionDebts: tables
      .filter((entry) => entry.disposition === "exempt")
      .map((entry) => ({
        declaration: entry.declaration,
        exemptionClass: entry.exemptionClass,
        expiresAt: entry.expiresAt,
        owner: entry.owner,
        reviewedBy: entry.reviewedBy,
        approvedBy: entry.approvedBy,
        currentnessImpact: entry.currentnessImpact,
      }))
      .sort((left, right) => left.declaration.localeCompare(right.declaration)),
    tables: tables.sort((left, right) =>
      left.path.localeCompare(right.path)
      || left.binding.localeCompare(right.binding)
      || left.kind.localeCompare(right.kind)),
  };
}
