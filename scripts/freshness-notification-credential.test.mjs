// Credential references resolve to an authorization value without exposing the secret.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CREDENTIAL_DIRECTORY, KEYCHAIN_SERVICE, describeCredentialReference, parseCredentialReference, resolveResendAuthorization } from "./freshness-notification-credential.mjs";

const KEY = "re_TestOnlyFixtureKey_0123456789";
let home;
let allowed;
const originalHome = process.env.HOME;

beforeAll(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "freshness-credential-")));
  process.env.HOME = home;
  allowed = path.join(home, CREDENTIAL_DIRECTORY);
  fs.mkdirSync(allowed, { recursive: true, mode: 0o700 });
});
afterAll(() => { process.env.HOME = originalHome; fs.rmSync(home, { recursive: true, force: true }); });

function protectedFile(name, content, mode = 0o400) {
  const file = path.join(allowed, name);
  fs.writeFileSync(file, content, { mode: 0o600 });
  fs.chmodSync(file, mode);
  return file;
}

describe("credential references", () => {
  it("parses keychain and allowed-directory file references and describes them without the secret", () => {
    expect(parseCredentialReference(`keychain:${KEYCHAIN_SERVICE}`)).toEqual({ scheme: "keychain", service: KEYCHAIN_SERVICE });
    const file = path.join(allowed, "resend.key");
    expect(parseCredentialReference(`file:${file}`)).toEqual({ scheme: "file", file });
    expect(describeCredentialReference(`file:${file}`)).toBe(`file:${path.join(CREDENTIAL_DIRECTORY, "resend.key")}`);
    expect(describeCredentialReference(`keychain:${KEYCHAIN_SERVICE}`)).toBe(`keychain:${KEYCHAIN_SERVICE}`);
  });

  it.each([
    ["missing scheme", "catalystcash-freshness-resend"],
    ["env scheme", "env:RESEND_API_KEY"],
    ["service with slash", "keychain:../other"],
  ])("refuses %s", (_label, reference) => {
    expect(() => parseCredentialReference(reference)).toThrow("INVALID_CREDENTIAL_REFERENCE");
  });

  it("refuses files outside the allowed directory, including traversal and nested paths", () => {
    expect(() => parseCredentialReference(`file:${path.join(home, "resend.key")}`)).toThrow("CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
    expect(() => parseCredentialReference(`file:${path.join(allowed, "..", "resend.key")}`)).toThrow("CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
    expect(() => parseCredentialReference(`file:${path.join(allowed, "nested", "resend.key")}`)).toThrow("CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
    expect(() => parseCredentialReference(`file:${path.join(allowed, ".hidden")}`)).toThrow("CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
    expect(() => parseCredentialReference("file:resend.key")).toThrow("CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
  });
});

describe("resolveResendAuthorization", () => {
  it("resolves a mode-0400 file to a bearer authorization", () => {
    const file = protectedFile("ok.key", `${KEY}\n`);
    expect(resolveResendAuthorization(`file:${file}`)).toBe(`Bearer ${KEY}`);
  });

  it("resolves a keychain item through the injected security command without echoing the secret", () => {
    const calls = [];
    const execFile = (command, args, options) => { calls.push({ command, args, stdio: options.stdio }); return `${KEY}\n`; };
    expect(resolveResendAuthorization(`keychain:${KEYCHAIN_SERVICE}`, { execFile })).toBe(`Bearer ${KEY}`);
    expect(calls).toEqual([{ command: "security", args: ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"], stdio: ["ignore", "pipe", "ignore"] }]);
  });

  it("reports a missing keychain item as unavailable, with no secret or command output in the error", () => {
    const execFile = () => { throw new Error(`security: SecKeychainSearchCopyNext: ${KEY}`); };
    let error;
    try { resolveResendAuthorization(`keychain:${KEYCHAIN_SERVICE}`, { execFile }); } catch (caught) { error = caught; }
    expect(error.message).toBe("KEYCHAIN_ITEM_UNAVAILABLE");
    expect(String(error.stack)).not.toContain(KEY);
  });

  it("refuses group/world-readable files, symlinks, empty files and non-Resend key shapes", () => {
    expect(() => resolveResendAuthorization(`file:${protectedFile("open.key", KEY, 0o640)}`)).toThrow("CREDENTIAL_FILE_MODE_TOO_OPEN");
    expect(() => resolveResendAuthorization(`file:${protectedFile("world.key", KEY, 0o604)}`)).toThrow("CREDENTIAL_FILE_MODE_TOO_OPEN");
    const target = protectedFile("target.key", KEY);
    const link = path.join(allowed, "link.key");
    fs.symlinkSync(target, link);
    expect(() => resolveResendAuthorization(`file:${link}`)).toThrow("UNSAFE_CREDENTIAL_FILE");
    expect(() => resolveResendAuthorization(`file:${protectedFile("empty.key", "")}`)).toThrow("UNSAFE_CREDENTIAL_FILE");
    expect(() => resolveResendAuthorization(`file:${protectedFile("shape.key", "sk_live_not_a_resend_key_000000")}`)).toThrow("INVALID_RESEND_API_KEY_FORMAT");
    expect(() => resolveResendAuthorization(`file:${protectedFile("bearer.key", `Bearer ${KEY}`)}`)).toThrow("INVALID_RESEND_API_KEY_FORMAT");
    expect(() => resolveResendAuthorization(`file:${path.join(allowed, "absent.key")}`)).toThrow();
  });
});
