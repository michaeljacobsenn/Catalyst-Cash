import { gunzipSync } from "node:zlib";
import crypto from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { PROSPECTIVE_TRANSPORT_POLICY as policy, PROSPECTIVE_TRANSPORT_POLICY_SHA256 as policyHash,
  prospectiveTransportTarget, validateProspectiveTransportHop, validateProspectiveWindowTransportBinding } from "./acquisition-prospective-transport-policy.mjs";
import { A6_FRESHNESS_CAPACITY, A6_PROSPECTIVE_WINDOW_DESIGN, A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  A6_PROSPECTIVE_WINDOW_DECISION } from "../shared/a6FreshnessCapacity.js";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS, resolveRecordedProspectiveWindow } from "./acquisition-prospective-window.mjs";

const onepay = "https://www.onepay.com/credit-card", paypal = "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard";
const integration = policy.targets.filter(row => row.phase === "integration");
const input = (target = integration[0]) => ({ phase: target.phase, initialUrl: target.initialUrl,
  url: target.initialUrl, method: target.method, ordinal: 1 });
const bindingRecord = () => ({ schemaVersion: 1, type: A6_PROSPECTIVE_WINDOW_RECORD_TYPE,
  windowId: "approved-prospective-freshness-window-TEST-only", approvalDecision: A6_PROSPECTIVE_WINDOW_DECISION,
  approvalReference: "TEST ONLY hypothetical explicit source and operating decision; not user approval.",
  approvalReceiptSha256: "a".repeat(64), transportPolicySha256: policyHash,
  approvedAt: "2026-10-14T13:00:00.000Z", effectiveFrom: "2026-10-14T13:00:00.000Z", expiresAt: "2026-10-15T13:00:00.000Z",
  ledgerPath: A6_FRESHNESS_CAPACITY.ledgerPath, baselineLines: 884, baselineStarts: 884,
  baselineSha256: A6_PROSPECTIVE_WINDOW_DESIGN.baselineSha256, baselineProgrammeStarts: 0,
  sourceIntakeSha256: A6_PROSPECTIVE_WINDOW_DESIGN.sourceIntakeSha256,
  cancellationUrlSetSha256: A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256,
  operatingCeilingBefore: 913, operatingCeiling: 1133, globalCeiling: 1250, reservationStarts: 103,
  programmeStarts: 72, reserveStarts: 31, scope: A6_FRESHNESS_CAPACITY.scope,
  phaseMaxima: { ...A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima, scopedGroups: [2, 2] } });
const rejects = request => expect(() => validateProspectiveTransportHop(request))
  .toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_TRANSPORT_INVALID" }));
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]"
  : value && typeof value === "object" ? "{" + Object.keys(value).sort().map(key => JSON.stringify(key)
    + ":" + canonical(value[key])).join(",") + "}" : JSON.stringify(value);

describe("inactive exact transport-policy metadata; never a grant or transport", () => {
  it("contains exactly137 integration targets plus six distinct pilot phase targets with immutable249 maximum", () => {
    expect(integration).toHaveLength(137); expect(policy.targets).toHaveLength(143);
    expect(new Set(policy.targets.map(row => row.phase + "\n" + row.initialUrl)).size).toBe(143);
    expect(digest(JSON.stringify(integration.map(row => row.initialUrl).sort()))).toBe(A6_PROSPECTIVE_WINDOW_DESIGN.cancellationUrlSetSha256);
    expect(policy.phaseMaxima).toEqual(A6_PROSPECTIVE_WINDOW_DESIGN.phaseMaxima);
    expect(Object.entries(policy.phaseMaxima).filter(([key]) => key !== "scopedGroups").reduce((n, [_key, value]) => n + value, 0)).toBe(249);
    expect(integration.every(row => row.maximumStarts === 6 && row.groupIndex === null)).toBe(true);
    expect(policy.targets.filter(row => row.phase !== "integration").every(row => row.maximumStarts === 2)).toBe(true);
  });
  it("pins retained metadata only:124HEAD13prior-successfulGET, exactknownhosts; no currentness or reachability inference", () => {
    // Exact historical method/redirect evidence. Current observations advance independently.
    const retained = gunzipSync(fs.readFileSync(new URL("./test-fixtures/retained-evidence/prospective-transport-method-observations.json.gz", import.meta.url)));
    expect(digest(retained)).toBe("39e4ce09ab45f3c48774c8ba7af870ced822cc52339b404e2909934aed5d1369");
    expect(crypto.createHash("sha1").update(Buffer.from("blob " + retained.length + "\0")).update(retained).digest("hex")).toBe("6c4f34db51f864c2cb89cb284bc3aae0d1113732");
    expect(digest(retained)).toBe(policy.retainedMethodEvidenceSha256);
    const rows = JSON.parse(retained).observations;
    expect(integration.filter(row => row.method === "HEAD")).toHaveLength(124);
    expect(integration.filter(row => row.method === "GET")).toHaveLength(13);
    for (const target of integration) {
      const prior = rows.find(row => row.url === target.initialUrl);
      expect(target.allowedRedirectHosts).toEqual([...new Set([new URL(prior.url).hostname, ...prior.redirectHosts])].sort());
      if (target.method === "GET") {
        expect(prior.method).toBe("GET"); expect(prior.reachability).toBe("REACHABLE");
        expect(prior.httpStatus).toBeGreaterThanOrEqual(200); expect(prior.httpStatus).toBeLessThan(300);
      }
    }
    expect(policy).not.toHaveProperty("generatedAt"); expect(policy).not.toHaveProperty("sourceGrant");
  });
  it("pins the existing pilot registration policy and exact original www transport hosts", () => {
    const retained = fs.readFileSync(new URL("../catalog/pilot-real-page-registration.json", import.meta.url));
    expect(digest(retained)).toBe(policy.registrationPolicySha256);
    const rows = policy.targets.filter(row => row.phase !== "integration");
    for (const row of rows) expect(row.allowedRedirectHosts).toEqual([new URL(row.initialUrl).hostname]);
    expect(prospectiveTransportTarget({ phase: "registrationOnePay", initialUrl: onepay }).groupIndex).toBe(0);
    expect(prospectiveTransportTarget({ phase: "registrationPayPal", initialUrl: paypal }).groupIndex).toBe(1);
  });
  it("all143 first hops validate as metadata with no execution, allowance, claim or programme privilege", () => {
    for (const target of policy.targets) {
      const result = validateProspectiveTransportHop(input(target));
      expect(result).toMatchObject({ phase: target.phase, initialUrl: target.initialUrl, url: target.initialUrl,
        method: target.method, ordinal: 1, groupIndex: target.groupIndex, maximumStarts: target.maximumStarts,
        policySha256: policyHash, executionAuthority: false });
      expect(result.targetKey).toMatch(/^[a-f0-9]{64}$/); expect(Object.isFrozen(result)).toBe(true);
      expect(result).not.toHaveProperty("admit"); expect(result).not.toHaveProperty("grant"); expect(result).not.toHaveProperty("programmeAuthorized");
    }
  });
  it("allmethods are fixed and cannotHEADGETfallback or retry by method change", () => {
    for (const target of policy.targets) rejects({ ...input(target), method: target.method === "GET" ? "HEAD" : "GET" });
    for (const method of ["get", "POST", "", null]) rejects({ ...input(), method });
  });
  it.each(["phase", "initialUrl"])("refuses substituted %s without a caller-selected target scope", field => {
    expect(() => prospectiveTransportTarget({ phase: "registrationOnePay", initialUrl: paypal })).toThrow();
    rejects({ ...input(), [field]: field === "phase" ? "GENERAL" : "https://extra.example/source" });
  });
  it("the first hop must equal the exact initial URL even when the host matches", () => {
    const target = prospectiveTransportTarget({ phase: "scoped", initialUrl: onepay });
    rejects({ ...input(target), url: "https://www.onepay.com/other" });
    rejects({ ...input(), url: input().url + "?extra=1" });
  });
  it("retained redirect metadata admits only exact known hosts, bounded ordinal, and the same method", () => {
    const target = prospectiveTransportTarget({ phase: "integration", initialUrl: "https://account.microsoft.com/services" });
    expect(validateProspectiveTransportHop({ ...input(target), url: "https://login.live.com/public-TEST-redirect", ordinal: 6 }))
      .toMatchObject({ method: "GET", ordinal: 6, executionAuthority: false });
    rejects({ ...input(target), url: "https://extra.microsoft.com/public-TEST-redirect", ordinal: 2 });
    rejects({ ...input(target), url: "https://login.live.com/public-TEST-redirect", ordinal: 7 });
    // This proves policy shape only. Actual response provenance/DNS and attempt ownership are not inferred.
  });
  it.each([0, -1, 7, 1.5, NaN, "1"] )("refuses invalid integration ordinal %s", ordinal => rejects({ ...input(), ordinal }));
  it("pilot phases never gain extra redirects or bare-domain/wildcard host authority", () => {
    for (const target of policy.targets.filter(row => row.phase !== "integration")) {
      expect(validateProspectiveTransportHop({ ...input(target), ordinal: 2 })).toMatchObject({ maximumStarts: 2 });
      rejects({ ...input(target), ordinal: 3 });
      rejects({ ...input(target), ordinal: 2, url: target.initialUrl.replace("www.", "") });
      rejects({ ...input(target), ordinal: 2, url: target.initialUrl.replace("www.", "extra.") });
    }
  });
  it.each(["http://account.adobe.com/plans",
    "https://account.adobe.com:8443/plans", "https://account.adobe.com/plans#fragment",
    "https://account.adobe.com./plans", "https://ACCOUNT.ADOBE.COM/plans",
    "https://account.adobe.com/pla\nns", "file:///tmp/source"])("refuses noncanonical/credential/fragment/port URL %s", url => rejects({ ...input(), url }));
  it("refuses constructed TEST URL userinfo without retaining credential URL literals", () => {
    for (const field of ["username", "password"]) {
      const target = new URL(input().url); target[field] = "invalid-TEST-input";
      rejects({ ...input(), url: target.toString() });
    }
  });
  it("caller grant/phase/campaign/header fields, inherited shape, symbols and getters supply no privilege", () => {
    for (const extra of [{ campaign: "approved-option-b-two-record-pilot-20260929-group-0" },
      { grant: bindingRecord() }, { groupIndex: 0 }, { headers: { authorization: "TEST" } }, { [Symbol("grant")]: true }])
      rejects({ ...input(), ...extra });
    rejects(Object.assign(Object.create(null), input()));
    let calls = 0; const getter = input();
    Object.defineProperty(getter, "url", { get() { calls += 1; return input().url; }, enumerable: true });
    rejects(getter); expect(calls).toBe(0);
  });
  it.each(["target", "hop", "window"])("stateful %s proxies refuse before any validation traps or output", kind => {
    let traps = 0, urlReads = 0;
    const base = kind === "window" ? bindingRecord() : kind === "target"
      ? { phase: input().phase, initialUrl: input().initialUrl } : { ...input(), ordinal: 2 };
    const proxy = new Proxy(base, {
      get(target, key) {
        traps += 1;
        if (key === "url") return urlReads++ === 0 ? input().url : "https://foreign.example/unvalidated";
        return Reflect.get(target, key);
      },
      getPrototypeOf(target) { traps += 1; return Reflect.getPrototypeOf(target); },
      ownKeys(target) { traps += 1; return Reflect.ownKeys(target); },
      getOwnPropertyDescriptor(target, key) { traps += 1; return Reflect.getOwnPropertyDescriptor(target, key); },
    });
    const run = kind === "target" ? prospectiveTransportTarget : kind === "hop"
      ? validateProspectiveTransportHop : validateProspectiveWindowTransportBinding;
    expect(() => run(proxy)).toThrow(expect.objectContaining({ code: "ACQUISITION_WINDOW_TRANSPORT_INVALID" }));
    expect(traps).toBe(0);
  });
  it("ordinary getters and nonenumerable fields refuse without evaluation; accepted output uses copied values", () => {
    let reads = 0; const getter = { phase: input().phase, initialUrl: input().initialUrl };
    Object.defineProperty(getter, "initialUrl", { enumerable: true, get() { reads += 1; return input().initialUrl; } });
    expect(() => prospectiveTransportTarget(getter)).toThrow(); expect(reads).toBe(0);
    const hidden = input(); Object.defineProperty(hidden, "url", { value: hidden.url, enumerable: false });
    rejects(hidden);
    const plain = input(), output = validateProspectiveTransportHop(plain);
    plain.url = "https://foreign.example/later";
    expect(output.url).toBe(input().url); expect(Object.isFrozen(output)).toBe(true);
  });
  it("policy and every target/host/method/phase/rule are frozen, with stable canonical hash", () => {
    expect(policyHash).toBe(digest(canonical(policy)));
    for (const mutate of [
      () => { policy.executionAuthority = true; }, () => { policy.targets[0].method = "GET"; },
      () => { policy.targets[0].allowedRedirectHosts.push("extra.example"); },
      () => { policy.phaseMaxima.integration = 238; }, () => { policy.phaseMaxima.scopedGroups[0] = 10; },
      () => { policy.rules.noMethodFallback = false; }, () => { policy.rules.stopHttpStatuses.pop(); },
    ]) expect(mutate).toThrow(TypeError);
    expect(policy.rules).toMatchObject({ oneAttemptPerPhaseTarget: true, noRetries: true, noMethodFallback: true,
      everyRedirectCounts: true, noPhaseBorrowing: true, stopScope: "ENTIRE_WINDOW", stopHttpStatuses: [403, 429],
      pinnedPublicDns: true, tlsVerificationRequired: true, noAuthentication: true, noPaidEndpoint: true, noRobotsBypass: true });
  });
  it("binds the policy hash structurally without authenticating a hypothetical window or changing production HOLD", () => {
    expect(validateProspectiveWindowTransportBinding(bindingRecord())).toMatchObject({
      policySha256: policyHash, executionAuthority: false });
    expect(() => validateProspectiveWindowTransportBinding({ ...bindingRecord(), transportPolicySha256: "b".repeat(64) })).toThrow();
    expect(RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS).toEqual([]);
    expect(resolveRecordedProspectiveWindow(null, { records: [bindingRecord()] })).toMatchObject({
      status: "HELD_NOT_RECORDED", executionAuthority: false, window: null });
    expect(A6_FRESHNESS_CAPACITY.expiresAt).toBe("2026-10-07T14:45:00.000Z");
    expect(A6_PROSPECTIVE_WINDOW_DESIGN.operatingCeilingBefore).toBe(913);
  });
});
