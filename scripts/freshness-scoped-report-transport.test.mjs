import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createScopedReportTransport, REPORT_PATH, resolveScopedReportAuthorization, STATUS_PATH } from "./freshness-scoped-report-transport.mjs";
import { readCredentialReference, resolveResendAuthorization } from "./freshness-notification-credential.mjs";

const TOKEN = "T".repeat(20) + "0123456789abcdefghijklmnopqrstuvwxyz"; // 56 chars, never printed by the code under test
const AUTH = `Bearer ${TOKEN}`;
const payload = { occurrence: "daily:2026-09-21", status: "SCOPED" };
const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function transportWith(responder, options = {}) {
  const calls = [];
  const fetch = vi.fn(async (url, init) => { calls.push({ url, init }); return responder(url, init); });
  return { transport: createScopedReportTransport({ endpoint: "https://api.example.invalid", authorization: AUTH, fetch, ...options }), calls, fetch };
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("credential reference for the report token", () => {
  it("reads a keychain reference through the shared resolver and requires the Worker's minimum length", () => {
    const execFile = vi.fn(() => `${TOKEN}\n`);
    expect(resolveScopedReportAuthorization("keychain:catalystcash-freshness-scoped-report", { execFile })).toBe(AUTH);
    expect(execFile).toHaveBeenCalledWith("security", ["find-generic-password", "-s", "catalystcash-freshness-scoped-report", "-w"], expect.any(Object));
    expect(() => resolveScopedReportAuthorization("keychain:short", { execFile: () => "too-short" })).toThrow("INVALID_SCOPED_REPORT_TOKEN_FORMAT");
  });
  it("keeps the Resend resolver's shape check on top of the same reader", () => {
    expect(() => resolveResendAuthorization("keychain:x", { execFile: () => TOKEN })).toThrow("INVALID_RESEND_API_KEY_FORMAT");
    expect(readCredentialReference("keychain:x", { execFile: () => " re_abcdefghijklmnop \n" })).toBe("re_abcdefghijklmnop");
    expect(resolveResendAuthorization("keychain:x", { execFile: () => "re_abcdefghijklmnop" })).toBe("Bearer re_abcdefghijklmnop");
  });
  it("refuses a file reference outside the allowed directory or with open modes, without naming contents", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "scoped-report-cred-"));
    roots.push(root);
    const outside = path.join(root, "token");
    fs.writeFileSync(outside, TOKEN, { mode: 0o600 });
    expect(() => resolveScopedReportAuthorization(`file:${outside}`)).toThrow("CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
    const allowed = path.join(os.homedir(), ".config", "catalystcash", "freshness", "unit-test-open-mode");
    const fsImpl = { lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => false, mode: 0o644, uid: process.getuid?.() ?? 0, size: 10 }), readFileSync: () => { throw new Error("must not read"); } };
    let error;
    try { resolveScopedReportAuthorization(`file:${allowed}`, { fs: fsImpl }); } catch (caught) { error = caught; }
    expect(error.message).toBe("CREDENTIAL_FILE_MODE_TOO_OPEN");
  });
});

describe("report: only the route's 201 is acceptance", () => {
  it("posts the payload with the bearer and returns the persisted state", async () => {
    const { transport, calls } = transportWith(() => json(201, { ok: true, occurrence: payload.occurrence, status: "COMPLETED" }));
    await expect(transport.report(payload)).resolves.toEqual({ accepted: true, occurrence: payload.occurrence, status: "COMPLETED" });
    expect(calls[0].url).toBe(`https://api.example.invalid${REPORT_PATH}`);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.Authorization).toBe(AUTH);
    expect(JSON.parse(calls[0].init.body)).toEqual(payload);
    expect(transport.trace()).toEqual([expect.objectContaining({ operation: "report", httpStatus: 201, code: "ACCEPTED" })]);
  });
  it.each([
    [401, "SCOPED_REPORT_UNAUTHORIZED"], [403, "SCOPED_REPORT_UNAUTHORIZED"], [409, "SCOPED_REPORT_CONFLICT"],
    [400, "SCOPED_REPORT_REJECTED"], [404, "SCOPED_REPORT_REJECTED"], [503, "SCOPED_REPORT_UNAVAILABLE"], [500, "SCOPED_REPORT_UNAVAILABLE"],
  ])("throws a coded reason for http %i so the row goes REPORT_PENDING", async (status, code) => {
    const { transport } = transportWith(() => json(status, { error: "x" }));
    await expect(transport.report(payload)).rejects.toThrow(code);
    expect(transport.trace()[0]).toMatchObject({ operation: "report", httpStatus: status, code });
  });
  it("does not accept a 201 whose body names a different occurrence or lacks ok", async () => {
    const { transport: other } = transportWith(() => json(201, { ok: true, occurrence: "daily:2026-09-20" }));
    await expect(other.report(payload)).rejects.toThrow("SCOPED_REPORT_UNAVAILABLE");
    const { transport: noOk } = transportWith(() => new Response("created", { status: 201 }));
    await expect(noOk.report(payload)).rejects.toThrow("SCOPED_REPORT_UNAVAILABLE");
  });
  it("treats a network failure and a timeout as unavailable, and records neither the token nor the body", async () => {
    const { transport: failing } = transportWith(() => { throw new Error(`socket reset while sending ${TOKEN}`); });
    await expect(failing.report(payload)).rejects.toThrow("SCOPED_REPORT_UNAVAILABLE");
    const { transport: slow } = transportWith((_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))), { timeoutMs: 1000 });
    await expect(slow.report(payload)).rejects.toThrow("SCOPED_REPORT_UNAVAILABLE");
    for (const t of [failing, slow]) expect(JSON.stringify(t.trace())).not.toContain(TOKEN);
  });
});

describe("status: the reconciliation read", () => {
  it("returns the route's JSON for the occurrence and refuses anything else", async () => {
    const body = { occurrence: payload.occurrence, report: { status: "COMPLETED", payload_json: "{}" }, incident: null, outbox: null, resolution: null };
    const { transport, calls } = transportWith(() => json(200, body));
    await expect(transport.status({ occurrence: payload.occurrence })).resolves.toEqual(body);
    expect(calls[0].url).toBe(`https://api.example.invalid${STATUS_PATH}?occurrence=daily%3A2026-09-21`);
    expect(calls[0].init.method).toBe("GET");
    const { transport: mismatch } = transportWith(() => json(200, { ...body, occurrence: "daily:2026-01-01" }));
    await expect(mismatch.status({ occurrence: payload.occurrence })).rejects.toThrow("SCOPED_REPORT_UNAVAILABLE");
    const { transport: unauthorized } = transportWith(() => json(401, { error: "unauthorized" }));
    await expect(unauthorized.status({ occurrence: payload.occurrence })).rejects.toThrow("SCOPED_REPORT_UNAUTHORIZED");
  });
  it("refuses construction without https, a bearer, a fetch or a sane timeout", () => {
    expect(() => createScopedReportTransport({ endpoint: "http://api.example.invalid", authorization: AUTH, fetch: vi.fn() })).toThrow("INVALID_SCOPED_REPORT_ENDPOINT");
    expect(() => createScopedReportTransport({ endpoint: "https://api.example.invalid/path", authorization: AUTH, fetch: vi.fn() })).toThrow("INVALID_SCOPED_REPORT_ENDPOINT");
    expect(() => createScopedReportTransport({ endpoint: "https://api.example.invalid", authorization: TOKEN, fetch: vi.fn() })).toThrow("SCOPED_REPORT_AUTHORIZATION_REQUIRED");
    expect(() => createScopedReportTransport({ endpoint: "https://api.example.invalid", authorization: AUTH, fetch: null })).toThrow("PRODUCTION_TRANSPORT_REQUIRED");
    expect(() => createScopedReportTransport({ endpoint: "https://api.example.invalid", authorization: AUTH, fetch: vi.fn(), timeoutMs: 10 })).toThrow("INVALID_SCOPED_REPORT_TIMEOUT");
  });
});
