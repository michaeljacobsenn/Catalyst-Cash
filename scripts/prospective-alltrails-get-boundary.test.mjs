// Fixed public refusal/success projection; no source authority or real network.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
const { issue } = vi.hoisted(() => ({ issue: vi.fn() }));
vi.mock("./acquisition-grant-ledger.mjs", () => ({ createProspectiveAllTrailsDiagnosticCapture: issue }));
import { runRecordedAllTrailsGetDiagnostic } from "./prospective-alltrails-get-diagnostic.mjs";
describe("AllTrails GET public boundary", () => {
  it.each(["issuer", "transport"])("sanitizes the %s rejection without private message, packet, cause or path", async stage => {
    issue.mockReset();
    const raw = Object.assign(new Error("TEST_PRIVATE_LOCATION_AND_QUERY"),
      { rawPacket: Buffer.from("TEST_PRIVATE_PACKET"), path: "/TEST_PRIVATE_PATH" });
    if (stage === "issuer") issue.mockRejectedValueOnce(raw);
    else issue.mockResolvedValueOnce({ run: vi.fn().mockRejectedValueOnce(raw) });
    let error; try { await runRecordedAllTrailsGetDiagnostic(); } catch (value) { error = value; }
    expect(error).toMatchObject({ code: "ALLTRAILS_GET_DIAGNOSTIC_HELD" });
    expect(error.cause).toBeUndefined(); expect(error.rawPacket).toBeUndefined();
    expect(JSON.stringify(error) + error.stack).not.toContain("TEST_PRIVATE");
    expect(issue).toHaveBeenCalledOnce();
  });
  it("projects fixed initial URL and truthful unsuccessful status without a fallback", async () => {
    issue.mockReset(); const run = vi.fn().mockResolvedValueOnce({ method: "GET", status: 404, startsAdmitted: 1,
      actualSourceAuthority: false, diagnostic: { followed: false, safeLocation: null } });
    issue.mockResolvedValueOnce({ run });
    expect(await runRecordedAllTrailsGetDiagnostic()).toMatchObject({ status: 404, method: "GET",
      startsAdmitted: 1, followed: false, redirectCount: 0, finalUrl: "https://www.alltrails.com/account" });
    expect(issue).toHaveBeenCalledOnce(); expect(run).toHaveBeenCalledOnce();
  });
  it("refuses caller options and CLI overrides without exposing arguments or starting issuance", async () => {
    issue.mockReset(); await expect(runRecordedAllTrailsGetDiagnostic({ TEST_PRIVATE: true })).rejects.toMatchObject({ code: "ALLTRAILS_GET_DIAGNOSTIC_HELD" });
    expect(issue).not.toHaveBeenCalled();
    const child = spawnSync(process.execPath, [fileURLToPath(new URL("./prospective-alltrails-get-diagnostic.mjs", import.meta.url)), "TEST_PRIVATE_ARGUMENT"], { encoding: "utf8" });
    expect(child.status).toBe(1); expect(child.stdout).toBe("");
    expect(JSON.parse(child.stderr)).toEqual({ type: "ALLTRAILS_GET_DIAGNOSTIC_PUBLIC_REFUSAL", code: "ALLTRAILS_GET_DIAGNOSTIC_HELD" });
  });
});
