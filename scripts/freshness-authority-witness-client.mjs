// Authenticated read-only Worker observation. This module never grants claim, signing or deployment authority.
import crypto from "node:crypto";
import { types } from "node:util";
import path from "node:path";
import { scopedRunConfiguration } from "./freshness-maintenance-bridge.mjs";
import { readCredentialReference } from "./freshness-notification-credential.mjs";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
import { PINNED_CATALOG_PUBLIC_KEYS } from "../shared/catalogSigningKeys.js";
import { assertC341IsolatedRole, readC341IsolatedMacContext } from "./freshness-c341-isolated-context.mjs";
import {
  A6_WITNESS_PATH, validateUnsignedAuthorityWitness, verifyAuthorityWitness,
} from "../worker/src/routes/catalogControlA6AuthorityWitnessSchema.js";

const EXPECTED = ["runtimeVersion", "publicCatalogCanonicalHash", "recordControl", "selection", "authority", "floor", "policyBindings"];
const LIMIT = 64 * 1024;
const fail = code => { throw Object.assign(new Error(code), { code }); };
function snapshot(value, depth = 0) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || types.isProxy(value) || depth > 16) fail("WITNESS_INPUT_INVALID");
  const array = Array.isArray(value), keys = Reflect.ownKeys(value);
  if (keys.length > 257 || keys.some(key => typeof key !== "string")
    || Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) fail("WITNESS_INPUT_INVALID");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (array) {
    const length = descriptors.length.value;
    if (!Number.isSafeInteger(length) || length < 0 || length > 256 || keys.length !== length + 1) fail("WITNESS_INPUT_INVALID");
    return Object.freeze(Array.from({ length }, (_, index) => {
      const field = descriptors[String(index)];
      if (!field?.enumerable || !Object.hasOwn(field, "value")) fail("WITNESS_INPUT_INVALID");
      return snapshot(field.value, depth + 1);
    }));
  }
  return Object.freeze(Object.fromEntries(keys.map(key => {
    const field = descriptors[key];
    if (!field.enumerable || !Object.hasOwn(field, "value")) fail("WITNESS_INPUT_INVALID");
    return [key, snapshot(field.value, depth + 1)];
  })));
}
const exact = (value, keys) => value && !Array.isArray(value)
  && Object.keys(value).sort().join("|") === [...keys].sort().join("|");
function origin(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { fail("WITNESS_ENDPOINT_INVALID"); }
  if (url.protocol !== "https:" || url.origin !== endpoint || url.username || url.password) fail("WITNESS_ENDPOINT_INVALID");
  return url.origin;
}
function time(clock) {
  const value = clock();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail("WITNESS_CLOCK_INVALID");
  return new Date(value.getTime());
}
async function observe(input, dependencies, mode) {
  // Snapshot both configuration selectors and every expected binding before any asynchronous work.
  input = snapshot(input);
  if (!exact(input, ["root", "expected"]) || typeof input.root !== "string" || !path.isAbsolute(input.root)
    || path.resolve(input.root) !== input.root || !exact(input.expected, EXPECTED))
    fail("WITNESS_INPUT_INVALID");
  let config;
  try { config = scopedRunConfiguration(input.root); } catch { fail("WITNESS_CONFIGURATION_INVALID"); }
  if (config.schemaVersion !== 2) fail("WITNESS_READ_ROLE_UNCONFIGURED");
  const endpoint = origin(config.endpoint), expected = input.expected;
  const isolated = mode === "READ_ONLY_PRODUCTION_TRANSPORT" ? readC341IsolatedMacContext({ endpoint }) : null;
  assertC341IsolatedRole(isolated?.target, config.statusCredentialRef, "c341-isolated-status-token", "file:");
  const pins = snapshot(isolated?.pinnedKeys ?? dependencies.pinnedKeys);
  const challenge = Buffer.from(dependencies.randomBytes(32)).toString("hex");
  if (!/^[a-f0-9]{64}$/u.test(challenge)) fail("WITNESS_CHALLENGE_INVALID");
  const url = endpoint + A6_WITNESS_PATH + "?challenge=" + challenge;
  const controller = new AbortController();
  let reader, timer;
  const started = performance.now();
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reader?.cancel().catch(() => {});
      reject(Object.assign(new Error("WITNESS_DEADLINE_EXCEEDED"), { code: "WITNESS_DEADLINE_EXCEEDED" }));
    }, config.timeoutMs);
  });
  const checkDeadline = () => {
    if (controller.signal.aborted || performance.now() - started >= config.timeoutMs) fail("WITNESS_DEADLINE_EXCEEDED");
  };
  const task = async () => {
    let token;
    try { token = dependencies.readCredential(config.statusCredentialRef); } catch { fail("WITNESS_CREDENTIAL_UNAVAILABLE"); }
    if (typeof token !== "string" || token.length < 43 || token.length > 512 || /[\s\p{Cc}\p{Cf}]/u.test(token))
      fail("WITNESS_CREDENTIAL_INVALID");
    checkDeadline();
    let response;
    try {
      response = await dependencies.fetch(url, { method: "GET", headers: { Authorization: "Bearer " + token },
        redirect: "error", cache: "no-store", signal: controller.signal });
    } catch { checkDeadline(); fail("WITNESS_TRANSPORT_UNAVAILABLE"); }
    checkDeadline();
    if (response.status !== 503 || response.redirected || response.url !== url) fail("WITNESS_RESPONSE_INVALID");
    if (!/^application\/json(?:;|$)/iu.test(response.headers.get("content-type") || "") || !response.body?.getReader)
      fail("WITNESS_RESPONSE_INVALID");
    reader = response.body.getReader();
    let length = 0;
    const chunks = [];
    try {
      while (true) {
        const { value, done } = await reader.read();
        checkDeadline();
        if (done) break;
        if (!(value instanceof Uint8Array) || (length += value.byteLength) > LIMIT) fail("WITNESS_BODY_INVALID");
        chunks.push(value);
      }
    } catch (error) {
      checkDeadline();
      if (error?.code === "WITNESS_BODY_INVALID") throw error;
      fail("WITNESS_BODY_UNREADABLE");
    }
    let witness;
    try { witness = snapshot(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)))); }
    catch { fail("WITNESS_BODY_INVALID"); }
    const verification = await verifyAuthorityWitness(witness, { challenge, expected, now: time(dependencies.clock), pinnedKeys: pins, target: isolated?.target });
    checkDeadline();
    if (!verification.valid) fail("WITNESS_AUTHENTICATION_FAILED");
    const completed = time(dependencies.clock);
    const { signature: _signature, ...unsigned } = witness;
    // Crypto/body work can outlive the first freshness check; check again at completion.
    try { validateUnsignedAuthorityWitness(unsigned, { now: completed, target: isolated?.target }); } catch { fail("WITNESS_AUTHENTICATION_FAILED"); }
    checkDeadline();
    return Object.freeze({ schemaVersion: 1, type: "worker-authority-readonly-observation", mode,
      observedAt: completed.toISOString(), challenge, httpStatus: 503, authenticated: true,
      authorityState: verification.authorityState,
      activeAuthorityCurrent: verification.authorityState === "ACTIVE" && Date.parse(witness.authority.validFrom) <= completed.getTime()
        && Date.parse(witness.authority.validUntil) > completed.getTime(),
      witness, witnessHash: crypto.createHash("sha256").update(canonicalCatalogJson(witness)).digest("hex"),
      executionAllowed: false, claimAllowed: false, launchAllowed: false, deploymentAllowed: false,
      protectedContextQualified: false });
  };
  try { return await Promise.race([task(), deadline]); }
  catch (error) {
    const code = typeof error?.code === "string" && /^WITNESS_[A-Z_]+$/u.test(error.code) ? error.code : "WITNESS_OBSERVATION_FAILED";
    fail(code);
  } finally {
    clearTimeout(timer); controller.abort();
    reader?.cancel().catch(() => {});
  }
}
/** Real clock, randomness, pinned production keys and native transport; no injected options. */
export function observeWorkerAuthorityWitness(input) {
  return observe(input, { pinnedKeys: PINNED_CATALOG_PUBLIC_KEYS, randomBytes: crypto.randomBytes,
    clock: () => new Date(), fetch: globalThis.fetch, readCredential: readCredentialReference }, "READ_ONLY_PRODUCTION_TRANSPORT");
}
/** Explicit TEST inspection only. Returned facts are never an operational claim or human presence proof. */
export function inspectWorkerAuthorityWitnessForTest(input, dependencies) {
  return observe(input, dependencies, "TEST_INSPECTION_ONLY");
}
