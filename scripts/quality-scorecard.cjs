#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ts = require("typescript");

// shared/ ships in both the app bundle and the Worker, so it is production code
// and is governed by the same blocking rules as src and worker.
const ROOTS = ["src", "worker", "shared"];
const CODE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx"]);
const IGNORED_PATH_PARTS = [".wrangler/tmp", "node_modules", "dist"];

// Blocking thresholds. Global repository counts are deliberately absent: they are
// coarse (worker/src/index.test.js alone is ~10k lines) and a shared bucket lets
// unrelated growth block a legitimate split. File size is enforced per changed
// production file instead, against an immutable base.
const THRESHOLDS = {
  maxExplicitAny: 0,
  maxUnownedTodoMarkers: 0,
  maxHackXxxMarkers: 0,
  maxUnjustifiedSuppressions: 0,
};

// A production file at or below this many lines may not cross it when changed;
// one already above it may not grow when changed.
const PRODUCTION_FILE_LINE_LIMIT = 500;

// Explicit, justified, expiring exceptions to the per-file size rule. Each entry
// must land in the same change it excuses. Shape:
//   { path, reason, approvedByClaim, expiresAt }  // expiresAt is an ISO date
// approvedByClaim is an audit-trail label written by whoever added the entry. This
// tool cannot authenticate it, and does not treat it as authority: the real control
// is that the entry is visible in the diff and must be reviewed like any other code.
const FILE_SIZE_EXCEPTIONS = [];

function isCodeFile(filePath) {
  return CODE_EXTENSIONS.has(path.extname(filePath));
}

const FINDER_DUPLICATE_PATTERN = / [2-9]\.[^/]+$/;

function shouldIgnorePath(filePath) {
  const normalized = filePath.split(path.sep).join("/");
  if (IGNORED_PATH_PARTS.some((part) => normalized.includes(part))) return true;
  return FINDER_DUPLICATE_PATTERN.test(normalized);
}

function walk(dir, files = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const absolute = path.join(dir, entry.name);
    if (shouldIgnorePath(absolute)) continue;
    if (entry.isDirectory()) walk(absolute, files);
    else if (entry.isFile() && isCodeFile(absolute)) files.push(absolute);
  }
  return files;
}

function countMatches(text, pattern) {
  const matches = text.match(pattern);
  return matches ? matches.length : 0;
}

// Anchored to a real test suffix. A loose /\.test\./ match would let a production
// module named foo.test.impl.ts opt out of every blocking rule.
const TEST_FILE_PATTERN = /\.test\.(?:js|jsx|ts|tsx|mjs|cjs)$/;

function isTestPath(filePath) {
  const normalized = filePath.split(path.sep).join("/");
  return TEST_FILE_PATTERN.test(path.basename(normalized)) || /(?:^|\/)__tests__\//.test(normalized);
}

function countExplicitAnyTypes(filePath, text) {
  const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  let total = 0;
  function visit(node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) total += 1;
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return total;
}

// A TODO or FIXME is owned when it names an owner in parentheses, cites an issue,
// or links out. HACK and XXX are never acceptable in production code.
const TODO_LINE_PATTERN = /^.*\b(?:TODO|FIXME)\b.*$/gm;
const TODO_OWNERSHIP_PATTERN = /\b(?:TODO|FIXME)\b\s*(?:\([^)]{2,}\)|\[[^\]]{2,}\])|#\d+|https?:\/\/\S+/;
const HACK_MARKER_PATTERN = /\bHACK\b|\bXXX\b/g;

// A suppression must say why: prose after the directive, an issue, or a link.
const SUPPRESSION_LINE_PATTERN = /^.*(?:@ts-ignore|@ts-expect-error|eslint-disable[a-z-]*).*$/gm;
const SUPPRESSION_JUSTIFICATION_PATTERN = /#\d+|https?:\/\/\S+/;

function suppressionIsJustified(line) {
  if (SUPPRESSION_JUSTIFICATION_PATTERN.test(line)) return true;
  const afterDirective = line.replace(
    /^[\s\S]*?(?:@ts-ignore|@ts-expect-error|eslint-disable[a-z-]*)\s*/,
    "",
  );
  // Drop any leading eslint rule list so the reason itself is what is measured.
  const withoutRules = afterDirective.replace(/^[@a-z0-9/_-]+(?:\s*,\s*[@a-z0-9/_-]+)*/i, "");
  const reason = withoutRules.replace(/[\s\-—–:*/]+/g, " ").trim();
  return reason.length >= 8;
}

function collectMarkerFindings(relativePath, text, metrics) {
  for (const line of text.match(TODO_LINE_PATTERN) || []) {
    if (TODO_OWNERSHIP_PATTERN.test(line)) metrics.ownedTodoMarkers += 1;
    else {
      metrics.unownedTodoMarkers += 1;
      metrics.findings.push({ kind: "unowned-todo", path: relativePath, line: line.trim().slice(0, 160) });
    }
  }
  const hackCount = countMatches(text, HACK_MARKER_PATTERN);
  if (hackCount > 0) {
    metrics.hackXxxMarkers += hackCount;
    metrics.findings.push({ kind: "hack-or-xxx", path: relativePath, count: hackCount });
  }
  for (const line of text.match(SUPPRESSION_LINE_PATTERN) || []) {
    if (suppressionIsJustified(line)) metrics.justifiedSuppressions += 1;
    else {
      metrics.unjustifiedSuppressions += 1;
      metrics.findings.push({ kind: "unjustified-suppression", path: relativePath, line: line.trim().slice(0, 160) });
    }
  }
}

function emptySizeBuckets() {
  return { over500: 0, over800: 0, over1000: 0, over1500: 0 };
}

function addToBuckets(buckets, lines) {
  if (lines > 500) buckets.over500 += 1;
  if (lines > 800) buckets.over800 += 1;
  if (lines > 1000) buckets.over1000 += 1;
  if (lines > 1500) buckets.over1500 += 1;
}

function createMetrics(files) {
  const metrics = {
    totalFiles: files.length,
    prodFiles: 0,
    testFiles: 0,
    production: { sizeBuckets: emptySizeBuckets(), hotspots: [] },
    test: { sizeBuckets: emptySizeBuckets(), hotspots: [] },
    explicitAny: 0,
    justifiedSuppressions: 0,
    unjustifiedSuppressions: 0,
    bannerComments: 0,
    ownedTodoMarkers: 0,
    unownedTodoMarkers: 0,
    hackXxxMarkers: 0,
    findings: [],
  };

  for (const filePath of files) {
    const text = fs.readFileSync(filePath, "utf8");
    const lines = countLines(text);
    const relativePath = path.relative(process.cwd(), filePath);
    const isTestFile = isTestPath(filePath);
    const bucket = isTestFile ? metrics.test : metrics.production;

    if (isTestFile) metrics.testFiles += 1;
    else metrics.prodFiles += 1;

    addToBuckets(bucket.sizeBuckets, lines);
    bucket.hotspots.push({ path: relativePath, lines });

    if (isTestFile) continue;

    if (/\.(ts|tsx)$/.test(filePath)) metrics.explicitAny += countExplicitAnyTypes(filePath, text);
    metrics.bannerComments += countMatches(text, /^\s*(?:\/\/|\/\*+|\*)\s*[═-]{6,}/gm);
    collectMarkerFindings(relativePath, text, metrics);
  }

  for (const group of [metrics.production, metrics.test]) {
    group.hotspots.sort((left, right) => right.lines - left.lines);
    group.hotspots = group.hotspots.slice(0, 10);
  }
  metrics.testToProdRatio = metrics.prodFiles > 0
    ? Number((metrics.testFiles / metrics.prodFiles).toFixed(2))
    : 0;

  return metrics;
}

function gitRaw(args) {
  // core.quotePath would C-escape any non-ASCII path, which then fails to match a
  // real file on disk and would silently drop that file from the size rule.
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 1024 * 1024 * 128,
  });
}

function git(args) {
  return gitRaw(args).trim();
}

function gitNulList(args) {
  return gitRaw(args).split("\0").filter(Boolean);
}

// The per-file rule is only as trustworthy as its base. It accepts an explicit
// --base or a CI-supplied base ref, and never silently falls back to a local
// origin/main that may be stale: a stale base would attribute unrelated history
// to the current change, or miss growth entirely.
function resolveBaseRef(explicitBase) {
  const candidate = explicitBase
    || process.env.SCORECARD_BASE_REF
    || (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null);
  if (!candidate) return null;
  let resolved;
  try {
    resolved = git(["rev-parse", "--verify", `${candidate}^{commit}`]);
  } catch {
    return null;
  }
  try {
    // Only a real merge base is an honest base. An unrelated commit would
    // misattribute history, so it is refused rather than silently accepted.
    return { ref: candidate, commit: git(["merge-base", "HEAD", resolved]) };
  } catch {
    return null;
  }
}

// Both sides of the comparison must count the same way. Reading the base blob
// through a trimming helper dropped leading and trailing blank lines and needed a
// compensating +1, which let a file without a trailing newline gain a free line and
// falsely blocked files with trailing blank lines.
function countLines(text) {
  if (text === "") return 0;
  // Byte-faithful: a newline-terminated file has exactly as many lines as it has
  // newlines. Counting split("\n").length instead would treat the terminator as an
  // extra empty line, which lets a file add a line while deleting its final newline
  // and keep the same number.
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

function countLinesAt(commit, relativePath) {
  try {
    return countLines(gitRaw(["show", `${commit}:${relativePath}`]));
  } catch {
    return null; // absent at base: a newly added file
  }
}

function activeExceptionFor(relativePath, today) {
  return FILE_SIZE_EXCEPTIONS.find((exception) =>
    exception.path === relativePath
    && typeof exception.reason === "string" && exception.reason.trim().length >= 12
    && typeof exception.approvedByClaim === "string" && exception.approvedByClaim.trim().length > 0
    && /^\d{4}-\d{2}-\d{2}$/.test(exception.expiresAt || "")
    && exception.expiresAt > today) || null;
}

// Per-file size rule, evaluated only for production files this change actually touches.
function evaluateProductionFileSizes(baseCommit, today, allowedMissingBase = false) {
  if (!baseCommit) {
    return {
      evaluated: false,
      allowedMissingBase,
      reason: "NO_TRUSTED_BASE (pass --base=<ref> or set SCORECARD_BASE_REF; "
        + "--allow-missing-base skips the rule for a local run)",
      changedFiles: 0,
      regressions: [],
      exercisedExceptions: [],
    };
  }
  // Maps each changed path to the path it should be measured against at the base.
  // A rename keeps its source path, so moving a large file is not mistaken for
  // creating one, and growth across a rename is still caught.
  let changed;
  try {
    changed = new Map();
    const fields = gitNulList(["diff", "--name-status", "--find-renames", "-z", baseCommit, "--"]);
    for (let index = 0; index < fields.length;) {
      const status = fields[index];
      if (/^[RC]/.test(status)) {
        changed.set(fields[index + 2], fields[index + 1]);
        index += 3;
      } else {
        changed.set(fields[index + 1], fields[index + 1]);
        index += 2;
      }
    }
    // A brand new oversized file is a regression whether or not it is staged yet.
    for (const untracked of gitNulList(["ls-files", "--others", "--exclude-standard", "-z"])) {
      if (!changed.has(untracked)) changed.set(untracked, untracked);
    }
  } catch {
    return { evaluated: false, allowedMissingBase, reason: "DIFF_FAILED", changedFiles: 0, regressions: [], exercisedExceptions: [] };
  }
  const regressions = [];
  const exercisedExceptions = [];
  let considered = 0;
  for (const [relativePath, basePath] of changed) {
    if (!isCodeFile(relativePath) || isTestPath(relativePath) || shouldIgnorePath(relativePath)) continue;
    if (!ROOTS.some((root) => relativePath === root || relativePath.startsWith(`${root}/`))) continue;
    if (!fs.existsSync(relativePath)) continue; // deleted files cannot regress
    considered += 1;
    const currentLines = countLines(fs.readFileSync(relativePath, "utf8"));
    const baseLines = countLinesAt(baseCommit, basePath);
    let violation = null;
    if (baseLines === null) {
      if (currentLines > PRODUCTION_FILE_LINE_LIMIT) {
        violation = { kind: "NEW_FILE_OVER_LIMIT", baseLines: 0, currentLines };
      }
    } else if (baseLines <= PRODUCTION_FILE_LINE_LIMIT && currentLines > PRODUCTION_FILE_LINE_LIMIT) {
      violation = { kind: "CROSSED_LIMIT", baseLines, currentLines };
    } else if (baseLines > PRODUCTION_FILE_LINE_LIMIT && currentLines > baseLines) {
      violation = { kind: "GREW_WHILE_OVER_LIMIT", baseLines, currentLines };
    }
    if (!violation) continue;
    const exception = activeExceptionFor(relativePath, today);
    if (exception) exercisedExceptions.push({ path: relativePath, ...violation, reason: exception.reason });
    else regressions.push({ path: relativePath, ...violation });
  }
  return { evaluated: true, changedFiles: considered, regressions, exercisedExceptions };
}

function buildStatus(metrics, fileSizes) {
  return {
    explicitAny: metrics.explicitAny <= THRESHOLDS.maxExplicitAny ? "pass" : "fail",
    unownedTodoMarkers: metrics.unownedTodoMarkers <= THRESHOLDS.maxUnownedTodoMarkers ? "pass" : "fail",
    hackXxxMarkers: metrics.hackXxxMarkers <= THRESHOLDS.maxHackXxxMarkers ? "pass" : "fail",
    unjustifiedSuppressions:
      metrics.unjustifiedSuppressions <= THRESHOLDS.maxUnjustifiedSuppressions ? "pass" : "fail",
    // Not evaluated is not the same as clean. An unresolved or malformed base must
    // fail closed; --allow-missing-base is the explicit, visible local opt-out.
    productionFileSizes: fileSizes.evaluated && fileSizes.regressions.length === 0
      ? "pass"
      : fileSizes.allowedMissingBase ? "pass" : "fail",
  };
}

function printHumanReport(report) {
  const { metrics, fileSizes } = report;
  console.log("Quality Scorecard");
  console.log("");
  console.log(`Roots: ${report.roots.join(", ")}`);
  console.log(`Generated: ${report.generatedAt}`);
  console.log("");
  console.log("Blocking");
  console.table([
    { metric: "explicitAny", actual: metrics.explicitAny, target: `<= ${THRESHOLDS.maxExplicitAny}` },
    { metric: "unownedTodoMarkers", actual: metrics.unownedTodoMarkers, target: `<= ${THRESHOLDS.maxUnownedTodoMarkers}` },
    { metric: "hackXxxMarkers", actual: metrics.hackXxxMarkers, target: `<= ${THRESHOLDS.maxHackXxxMarkers}` },
    { metric: "unjustifiedSuppressions", actual: metrics.unjustifiedSuppressions, target: `<= ${THRESHOLDS.maxUnjustifiedSuppressions}` },
    {
      metric: "productionFileSizes",
      actual: fileSizes.evaluated
        ? `${fileSizes.regressions.length} regression(s)`
        : `not evaluated (${fileSizes.reason})`,
      target: "0",
    },
  ]);
  console.log("");
  console.log(
    fileSizes.evaluated
      ? `Per-file size rule: base ${report.base.ref} (${report.base.commit.slice(0, 12)}), `
        + `${fileSizes.changedFiles} changed production file(s), `
        + `${fileSizes.exercisedExceptions.length} claimed exception(s).`
      : `Per-file size rule not evaluated: ${fileSizes.reason}.`
        + (fileSizes.allowedMissingBase ? " Skipped by --allow-missing-base." : " This is a failure."),
  );
  for (const regression of fileSizes.regressions) {
    console.log(`  FAIL ${regression.kind} ${regression.path} ${regression.baseLines} -> ${regression.currentLines}`);
  }
  console.log("");
  console.log("Report only");
  console.table([
    { metric: "prodFiles", actual: metrics.prodFiles },
    { metric: "testFiles", actual: metrics.testFiles },
    { metric: "testToProdRatio", actual: metrics.testToProdRatio },
    { metric: "bannerComments", actual: metrics.bannerComments },
    { metric: "ownedTodoMarkers", actual: metrics.ownedTodoMarkers },
    { metric: "justifiedSuppressions", actual: metrics.justifiedSuppressions },
    { metric: "production.over500", actual: metrics.production.sizeBuckets.over500 },
    { metric: "production.over800", actual: metrics.production.sizeBuckets.over800 },
    { metric: "production.over1000", actual: metrics.production.sizeBuckets.over1000 },
    { metric: "production.over1500", actual: metrics.production.sizeBuckets.over1500 },
    { metric: "test.over500", actual: metrics.test.sizeBuckets.over500 },
    { metric: "test.over800", actual: metrics.test.sizeBuckets.over800 },
    { metric: "test.over1000", actual: metrics.test.sizeBuckets.over1000 },
    { metric: "test.over1500", actual: metrics.test.sizeBuckets.over1500 },
  ]);
  console.log("");
  console.log("Production hotspots");
  console.table(metrics.production.hotspots);
  console.log("Test hotspots");
  console.table(metrics.test.hotspots);
}

function main() {
  const baseArgument = process.argv.find((argument) => argument.startsWith("--base="));
  const files = ROOTS.flatMap((root) => walk(path.resolve(process.cwd(), root)));
  const metrics = createMetrics(files);
  const today = new Date().toISOString().slice(0, 10);
  const base = resolveBaseRef(baseArgument ? baseArgument.slice("--base=".length) : null);
  const allowedMissingBase = process.argv.includes("--allow-missing-base");
  const fileSizes = evaluateProductionFileSizes(base && base.commit, today, allowedMissingBase);
  const report = {
    generatedAt: new Date().toISOString(),
    roots: ROOTS,
    base,
    targets: THRESHOLDS,
    productionFileLineLimit: PRODUCTION_FILE_LINE_LIMIT,
    metrics,
    fileSizes,
    status: buildStatus(metrics, fileSizes),
  };

  if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else printHumanReport(report);

  if (process.argv.includes("--check")) {
    const failures = Object.entries(report.status)
      .filter(([, value]) => value === "fail")
      .map(([key]) => key);
    if (failures.length > 0) {
      for (const finding of metrics.findings) console.error(`  ${finding.kind} ${finding.path} ${finding.line || finding.count || ""}`);
      console.error(`Quality thresholds not met: ${failures.join(", ")}`);
      process.exitCode = 1;
    }
  }
}

main();
