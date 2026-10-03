import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

// Scan complete proposed bytes with the real offline scanner before publishing
// them to their destination. Never print findings: they may contain a secret.
export function scanGeneratedContent(fileName, content) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "generated-content-scan-"));
  try {
    const file = path.join(directory, path.basename(fileName));
    fs.writeFileSync(file, content, { flag: "wx", mode: 0o600 });
    let report;
    try {
      const bytes = execFileSync("trestle", ["scan", file, "--skip-vcs-ignored=false",
        "--auto-excludes=false", "--output-format=json"], { stdio: ["ignore", "pipe", "pipe"] });
      report = JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new Error(`generated file scan failed: ${fileName}`);
    }
    if (!report || typeof report !== "object" || Array.isArray(report)
      || !Array.isArray(report.diagnostics)
      || (report.findings !== undefined && !Array.isArray(report.findings))
      || report.summary?.scannedFileCount !== 1 || report?.summary?.totalCount !== 0
      || report?.diagnostics?.length || report?.findings?.length) {
      throw new Error(`generated file scan failed: ${fileName}`);
    }
    return report.summary;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
