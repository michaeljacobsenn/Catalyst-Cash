// Resolves a credential *reference* to a provider authorization header value.
// The secret bytes never appear in arguments, logs, receipts, thrown errors or status output.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { requireValue } from "./freshness-notification-outbox.mjs";

export const KEYCHAIN_SERVICE = "catalystcash-freshness-resend";
export const CREDENTIAL_DIRECTORY = path.join(".config", "catalystcash", "freshness");
const SERVICE = /^[A-Za-z0-9._-]{1,80}$/;
// Resend API keys are `re_` followed by an opaque token; no other shape is accepted as a key.
const RESEND_KEY = /^re_[A-Za-z0-9_-]{10,240}$/;
const REFERENCE = /^(keychain|file):(.+)$/;

export function parseCredentialReference(reference) {
  const match = typeof reference === "string" ? REFERENCE.exec(reference) : null;
  requireValue(match, "INVALID_CREDENTIAL_REFERENCE");
  const [, scheme, target] = match;
  if (scheme === "keychain") {
    requireValue(SERVICE.test(target), "INVALID_CREDENTIAL_REFERENCE");
    return Object.freeze({ scheme, service: target });
  }
  const home = os.homedir();
  const allowed = path.join(home, CREDENTIAL_DIRECTORY);
  const file = path.resolve(target);
  requireValue(path.isAbsolute(target) && file === target && path.dirname(file) === allowed && !path.basename(file).startsWith("."), "CREDENTIAL_FILE_OUTSIDE_ALLOWED_DIRECTORY");
  return Object.freeze({ scheme, file });
}

// Public, secret-free description for status/receipt output.
export function describeCredentialReference(reference) {
  const parsed = parseCredentialReference(reference);
  return parsed.scheme === "keychain" ? `keychain:${parsed.service}` : `file:${path.relative(os.homedir(), parsed.file)}`;
}

function readProtectedFile(file, fsImpl) {
  const stat = fsImpl.lstatSync(file);
  requireValue(stat.isFile() && !stat.isSymbolicLink(), "UNSAFE_CREDENTIAL_FILE");
  requireValue((stat.mode & 0o077) === 0, "CREDENTIAL_FILE_MODE_TOO_OPEN");
  requireValue(typeof process.getuid !== "function" || stat.uid === process.getuid(), "CREDENTIAL_FILE_NOT_OWNED");
  requireValue(stat.size > 0 && stat.size <= 4096, "UNSAFE_CREDENTIAL_FILE");
  return fsImpl.readFileSync(file, "utf8");
}

function readKeychainItem(service, execFileImpl) {
  try {
    return execFileImpl("security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  } catch {
    throw new Error("KEYCHAIN_ITEM_UNAVAILABLE");
  }
}

// The raw secret, trimmed, for a caller that applies its own shape check. It is
// returned, never logged; callers keep it inside a closure.
export function readCredentialReference(reference, { execFile = execFileSync, fs: fsImpl = fs } = {}) {
  const parsed = parseCredentialReference(reference);
  const raw = parsed.scheme === "keychain" ? readKeychainItem(parsed.service, execFile) : readProtectedFile(parsed.file, fsImpl);
  return String(raw).trim();
}

export function resolveResendAuthorization(reference, options = {}) {
  const key = readCredentialReference(reference, options);
  requireValue(RESEND_KEY.test(key), "INVALID_RESEND_API_KEY_FORMAT");
  return `Bearer ${key}`;
}
