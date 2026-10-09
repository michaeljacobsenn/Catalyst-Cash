import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import dns from "node:dns/promises";
import { PassThrough, Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";
import { acquireRewardsSourceGroup } from "./source-group-evidence.mjs";
let directory;
let accounting;
afterEach(() => {
  accounting?.restore();
  accounting = null;
  vi.restoreAllMocks();
  if (directory) fs.rmSync(directory, { recursive: true, force: true });
});
function setup(body, statuses = [200]) {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "source-group-"));
  const ledgerPath = path.join(directory, "ledger.jsonl");
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
  let calls = 0;
  vi.spyOn(https, "request").mockImplementation((url, options, callback) => {
    calls += 1;
    expect(fs.readFileSync(ledgerPath, "utf8").trim().split("\n").length).toBe(calls);
    const request = new PassThrough();
    request.end = () => {
      const response = Readable.from([Buffer.from(body)]);
      response.statusCode = statuses[Math.min(calls - 1, statuses.length - 1)];
      response.headers = { "content-type": "text/html", location: "https://www.chase.com/final" };
      callback(response);
    };
    return request;
  });
  accounting = installAcquisitionAccounting({ ledgerPath, campaign: "source-group-fixture" });
  const targets = buildRewardsEvidenceTargets({ PUBLIC_WELCOME_BONUSES: [], REWARDS_CATALOG: {
    "Chase Sapphire Preferred": { source: "https://www.chase.com/start", lastReviewed: "2026-09-01", currency: "UR", "catch-all": 1 },
    "Chase Sapphire Reserve": { source: "https://www.chase.com/start", lastReviewed: "2026-09-01", currency: "UR", "catch-all": 3 },
  } });
  return { targets, calls: () => calls, ledgerPath };
}
it("fetches one source chain and independently binds sibling products to exact retained bytes", async () => {
  const body = '<html><body><h1>Chase Sapphire Preferred</h1><p>Earn 1 point per dollar on all other purchases. Review the account agreement for eligibility, exclusions, billing details and redemption terms before applying for this credit card.</p></body></html>';
  const { targets, calls } = setup(body, [302, 200]);
  const result = await acquireRewardsSourceGroup(targets, { accounting });
  expect(calls()).toBe(2);
  expect(accounting.state().starts).toBe(2);
  expect(result.captures).toHaveLength(2);
  expect(Buffer.from(result.captures[1].bodyBase64, "base64").toString()).toBe(body);
  expect(result.captures[1].complete).toBe(true);
  expect(result.observations[0].semanticStatus).toBe("VERIFIED");
  expect(result.observations[1].semanticStatus).toBe("EVIDENCE_DEBT");
  expect(result.observations[1].claimSetHash).toBe(targets[1].claimSetHash);
  expect(result.observations[1].observedAt).toBe(result.observations[0].observedAt);
});
it("retains HTTP failure bytes without promoting either product", async () => {
  const { targets, calls } = setup("Not found", [404]);
  const result = await acquireRewardsSourceGroup(targets, { accounting });
  expect(calls()).toBe(1);
  expect(result.observations.every((o) => o.semanticStatus === "EVIDENCE_DEBT")).toBe(true);
  expect(Buffer.from(result.captures[0].bodyBase64, "base64").toString()).toBe("Not found");
});
it("refuses source/policy drift or unknown accounting before dispatch", async () => {
  const { targets, calls, ledgerPath } = setup("unused");
  await expect(acquireRewardsSourceGroup([targets[0], { ...targets[1], sourceUrl: "https://www.chase.com/other" }], { accounting })).rejects.toThrow(/exact source URL/);
  await expect(acquireRewardsSourceGroup([targets[0], { ...targets[1], allowedHosts: [] }], { accounting })).rejects.toThrow(/host policy/);
  fs.writeFileSync(ledgerPath, "{torn\n");
  await expect(acquireRewardsSourceGroup(targets, { accounting })).rejects.toThrow(/unknown/);
  expect(calls()).toBe(0);
});
it("enforces a caller's smaller remaining source-group allowance", async () => {
  const { targets, calls } = setup("redirect", [302, 200]);
  const result = await acquireRewardsSourceGroup(targets, {
    accounting, maximumStarts: 1,
  });
  expect(calls()).toBe(1);
  expect(accounting.state().starts).toBe(1);
  expect(result.captures).toHaveLength(1);
  expect(result.observations.every((row) => row.semanticStatus === "EVIDENCE_DEBT")).toBe(true);
});
