// What counts as proof that tests ran. Every number comes from Vitest's own
// report of an execution, never from the list it was asked to run.
import fs from "node:fs";
import path from "node:path";

export const EXPECTED_SKIPS = Object.freeze(
  JSON.parse(fs.readFileSync(new URL("./verify-expected-skips.json", import.meta.url), "utf8")),
);

export function summarizeReport(report, root) {
  return report.testResults.map(({ name, status, assertionResults }) => {
    const count = (wanted) => assertionResults.filter((test) => test.status === wanted).length;
    const [passed, failed, skipped] = ["passed", "failed", "skipped"].map(count);
    return { file: path.relative(root, name).split(path.sep).join("/"), passed,
      // A file can fail without a failed test, for example while loading.
      failed: status === "passed" ? failed : Math.max(failed, 1),
      skipped, other: assertionResults.length - passed - failed - skipped };
  });
}

// `entries` must report exactly `expected`, with real passes, and skip nothing
// beyond what is recorded for that file.
export function evidenceProblems(expected, entries, { skips, fullySkipped }) {
  if (!Array.isArray(entries)) return ["no execution report"];
  const problems = [];
  const reported = entries.map((entry) => entry?.file);
  for (const file of expected) {
    const times = reported.filter((name) => name === file).length;
    if (times !== 1) problems.push(`${file}: reported ${times} times`);
  }
  for (const entry of entries) {
    const { file, passed, failed, skipped, other } = entry ?? {};
    if (!expected.includes(file)) problems.push(`${file}: not planned here`);
    else if (![passed, failed, skipped, other].every((value) => Number.isSafeInteger(value) && value >= 0)) {
      problems.push(`${file}: invalid counts`);
    } else if (failed > 0) problems.push(`${file}: ${failed} failed`);
    else if (other > 0) problems.push(`${file}: ${other} without a final result`);
    else if (skipped > (Object.hasOwn(skips, file) ? skips[file] : 0)) problems.push(`${file}: ${skipped} skipped, which is not expected`);
    else if (passed === 0 && !(skipped > 0 && fullySkipped.includes(file))) problems.push(`${file}: no test ran`);
  }
  return problems;
}
