// Public refusal surfaces only. Synthetic private detail; no source authority or network.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const { issue } = vi.hoisted(() => ({ issue: vi.fn() }));
vi.mock("./acquisition-grant-ledger.mjs", () => ({
  createProspectiveIntegrationCapture: issue,
  createProspectiveIntegrationCaptureUnder: vi.fn(),
}));
import { refreshRecordedCancellationObservations } from "./prospective-cancellation-refresh.mjs";

describe("public cancellation refresh privacy boundary", () => {
  it.each(["issuer", "transport"])("replaces %s errors without retaining their private message, packet or cause", async stage => {
    issue.mockReset();
    const raw = Object.assign(new Error("https://www.hbomax.com/TEST_PRIVATE_PATH?TEST_SECRET=hidden"),
      { rawPacket: Buffer.from("TEST_PRIVATE_HEADER"), path: "/TEST_PRIVATE_FILE" });
    if (stage === "issuer") issue.mockRejectedValueOnce(raw);
    else issue.mockResolvedValueOnce({ eligibility: () => ({ settledTargets: [] }), run: vi.fn().mockRejectedValueOnce(raw) });
    let rejection;
    try { await refreshRecordedCancellationObservations(); } catch (error) { rejection = error; }
    expect(issue).toHaveBeenCalledOnce();
    expect(rejection).toMatchObject({ code: "ACQUISITION_REFRESH_HELD" });
    expect(rejection).not.toBe(raw);
    expect(rejection.cause).toBeUndefined();
    expect(rejection.rawPacket).toBeUndefined();
    expect(String(rejection) + JSON.stringify(rejection) + rejection.stack).not.toContain("TEST_PRIVATE");
    expect(raw.rawPacket.toString()).toBe("TEST_PRIVATE_HEADER");
  });
  it("CLI refuses an override with one fixed public record and no stack or private argument", () => {
    const result = spawnSync(process.execPath,
      [fileURLToPath(new URL("./prospective-cancellation-refresh.mjs", import.meta.url)), "TEST_PRIVATE_ARGUMENT"],
      { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toEqual({ state: "HELD", code: "ACQUISITION_REFRESH_HELD", reconciliationRequired: true });
    expect(result.stderr).not.toContain("TEST_PRIVATE");
  });
});
