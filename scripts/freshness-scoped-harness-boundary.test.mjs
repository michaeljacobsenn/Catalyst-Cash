import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { readScopedHarnessRequest } from "./test-helpers/scoped-maintenance-harness.mjs";
import { stageExecutableSelection, QUALIFIED_CANDIDATE_ROOT } from "./option-b-protected-selection.mjs";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(value) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bounded-offline-request-")));
  roots.push(root);
  const file = path.join(root, "request.json");
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  return file;
}
const request = { owner: "fixture-owner", epoch: 1,
  assignment: { selectionHash: "a".repeat(64), cohort: [...A6_PILOT_SCOPES.EXACT_TEN_RECORD_CAPTURE.recordIds] } };
describe("SCOPED harness request boundary (not connected child proof)", () => {
  it("accepts only the request projection", () => {
    expect(readScopedHarnessRequest(fixture(request))).toEqual(request);
  });
  for (const field of ["root", "now", "completedAt", "authority", "pinnedKeys", "trusted", "compiler", "transport", "callback", "module"]) {
    it(`rejects request-selected ${field}`, () => {
      expect(() => readScopedHarnessRequest(fixture({ ...request, [field]: "request-selected" }))).toThrow("SCOPED_HARNESS_REQUEST_ONLY");
    });
  }
  for (const field of ["stageRoot", "stageDirectory", "protectedRoot"]) {
    it(`rejects assignment-selected ${field}`, () => {
      expect(() => readScopedHarnessRequest(fixture({ ...request, assignment: { ...request.assignment, [field]: "/not-owned" } }))).toThrow("SCOPED_HARNESS_REQUEST_ONLY");
    });
  }
  it("rejects an inactive but unqualified candidate before reading runtime bytes or creating a stage", async () => {
    const root = path.dirname(fixture(request));
    // Synthetic candidate metadata, not qualified-runtime or connected-child proof.
    const outputRootHash = "f".repeat(64);
    expect(outputRootHash).not.toBe(QUALIFIED_CANDIDATE_ROOT);
    const metadata = JSON.stringify({ status: "INACTIVE", installed: false, scheduled: false,
      executablePatchHash: "e".repeat(64), outputRootHash });
    fs.writeFileSync(path.join(root, "candidate.json"), metadata, { mode: 0o600 });
    const before = fs.readdirSync(root).sort();
    await expect(stageExecutableSelection({ output: path.join(root, "stage"),
      candidateRoot: path.join(root, "runtime") })).rejects.toThrow("UNQUALIFIED_CANDIDATE_ROOT");
    expect(fs.readdirSync(root).sort()).toEqual(before);
    expect(fs.readFileSync(path.join(root, "candidate.json"), "utf8")).toBe(metadata);
  });
  it("ordinary CLI cannot use the harness or acquire pins through trusted-config", () => {
    const file = fixture(request);
    for (const extra of [[], ["--trusted-config", file]]) {
      const result = spawnSync(process.execPath, ["scripts/freshness-maintenance-bridge.mjs", "--stage", path.dirname(file),
        "scoped-run", "--scoped-input", file, ...extra], { encoding: "utf8", timeout: 10000 });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("SCOPED_AUTHENTICATED_ADMISSION_REQUIRED");
      expect(fs.readdirSync(path.dirname(file))).toEqual(["request.json"]);
    }
  });
});
