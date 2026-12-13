import { A6_AUTHORITY_PATH } from "../shared/a6BoundedPilotAuthority.js";
import { A6_AUTHORITY_CONTROL_PATH } from "../shared/a6AuthorityRevocation.js";
import { assertC341IsolatedRole, readC341IsolatedMacContext } from "./freshness-c341-isolated-context.mjs";
import { assertA6AuthorityEndpoint } from "./a6-authority-issuance.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { a6AuthorityInternals, validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import {
  a6UnsignedAuthorityHash,
  verifySignedA6Authority,
  verifySignedA6AuthorityControl,
} from "../shared/a6AuthorityRevocation.js";
import { loadA6AuthorityRevocationFloor } from "./a6-authority-revocation-floor.mjs";
import {
  assembleA6AuthorityRequest,
  buildA6AuthorityControlRequest,
  buildA6AuthorityCore,
  createA6RolePacket,
  issueA6Authority,
  issueA6AuthorityControl,
} from "./a6-authority-issuance.mjs";
import { verifyRuntime } from "./option-b-installation-contract.mjs";
import { assembleA6StandingPolicy, buildA6StandingCore, createA6StandingRoleAuthorization } from "./a6-standing-policy-issuance.mjs";
import { loadA6StandingSigningContext, provisionA6StandingCredentials, readStandingTrust } from "./a6-standing-credential.mjs";

const MAX_JSON_BYTES = 64 * 1024;
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const fail = (reason) => { throw new TypeError("A6 authority issuance: " + reason); };

function readProtected(file, maximumBytes = MAX_JSON_BYTES) {
  const resolved = path.resolve(file);
  if (path.normalize(resolved) !== resolved) fail("noncanonical input path");
  const stat = fs.lstatSync(resolved);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (stat.mode & 0o077)) {
    fail("input is not a protected regular file");
  }
  if (stat.size < 2 || stat.size > maximumBytes) fail("input size is invalid");
  return fs.readFileSync(resolved);
}

function readJson(file) {
  try {
    return JSON.parse(readProtected(file).toString("utf8"));
  } catch (error) {
    if (String(error?.message || "").startsWith("A6 authority issuance:")) throw error;
    fail("input is not valid JSON");
  }
}

function outputPath(file) {
  const resolved = path.resolve(file);
  const parent = fs.realpathSync(path.dirname(resolved));
  if (parent !== path.dirname(resolved)) fail("output parent is not canonical");
  if (fs.existsSync(resolved)) {
    try { JSON.parse(readProtected(resolved)); }
    catch { fail("existing output is not valid protected JSON"); }
  }
  return { resolved, parent };
}

function writeNew(file, value, { idempotent = false } = {}) {
  const { resolved, parent } = outputPath(file);
  const bytes = Buffer.from(json(value));
  const temporary = path.join(parent, ".a6-output-" + crypto.randomUUID());
  try {
    const descriptor = fs.openSync(temporary, "wx", 0o600);
    try {
      fs.writeFileSync(descriptor, bytes);
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    fs.linkSync(temporary, resolved);
    fs.unlinkSync(temporary);
    const directory = fs.openSync(parent, "r");
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  } catch (error) {
    if (!idempotent || error?.code !== "EEXIST") throw error;
    if (!readProtected(resolved).equals(bytes)) fail("output already exists with different content");
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return resolved;
}

function parseArgs(args) {
  const command = args.shift();
  const values = {};
  if (!command || args.length % 2) fail("command and flag/value pairs are required");
  for (let index = 0; index < args.length; index += 2) {
    if (!args[index].startsWith("--") || values[args[index]]) fail("duplicate or invalid flag");
    values[args[index]] = args[index + 1];
  }
  return { command, values };
}

async function roleContext(values, policy, role) {
  for (const flag of ["--runtime", "--policy", "--authority-core", "--credential", "--output"]) {
    if (!values[flag]) fail("missing " + flag);
  }
  const runtime = fs.realpathSync(values["--runtime"]);
  await verifyRuntime(runtime, policy.runtimeRootHash);
  const tooling = await import(pathToFileURL(path.join(runtime, "lib/authenticated-role-tooling.mjs")).href);
  return tooling.loadOfficialHostSigningContext({
    role,
    credentialPath: path.resolve(values["--credential"]),
    trustPolicy: {
      trustStorePath: policy.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,
      expectedTrustStoreHash: policy.watcherEnvironment.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256,
    },
    stateRoot: policy.stateRoot,
  });
}

function requireFlags(values, flags) {
  for (const flag of flags) if (!values[flag]) fail("missing " + flag);
}

export function publishA6AuthorityControlOutputs({ result, request, controlOutput, successorOutput }) {
  if (request.action === "SUPERSEDE" && !successorOutput) fail("SUPERSEDE requires --successor-output");
  if (request.action === "REVOKE" && successorOutput) fail("REVOKE forbids --successor-output");
  const publishedSuccessor = result.successorAuthority
    ? writeNew(successorOutput, result.successorAuthority, { idempotent: true })
    : null;
  const publishedControl = writeNew(controlOutput, result.control, { idempotent: true });
  return { controlOutput: publishedControl, successorOutput: publishedSuccessor };
}

export async function preflightA6AuthorityControlOutputs({ request, controlOutput, successorOutput,
  successorAuthority, policy = null, pinnedKeys = undefined }) {
  if (!request || !["REVOKE", "SUPERSEDE"].includes(request.action)) fail("invalid control action");
  if (request.action === "SUPERSEDE" && (!successorOutput || !successorAuthority)) {
    fail("SUPERSEDE requires successor input and --successor-output");
  }
  if (request.action === "REVOKE" && (successorOutput || successorAuthority)) {
    fail("REVOKE forbids successor input and --successor-output");
  }
  const control = outputPath(controlOutput).resolved;
  const successor = successorOutput ? outputPath(successorOutput).resolved : null;
  if (successor === control) fail("control and successor outputs must be distinct");
  if (fs.existsSync(control)) {
    const existing = readJson(control);
    await verifySignedA6AuthorityControl(existing, policy, { pinnedKeys });
    const { signature: _signature, ...unsigned } = existing;
    if (a6AuthorityInternals.canonical(unsigned) !== a6AuthorityInternals.canonical(request)) {
      fail("existing control output differs from request");
    }
  }
  if (successor && fs.existsSync(successor)) {
    const existing = readJson(successor);
    await verifySignedA6Authority(existing, policy, { restoreOnly: true, pinnedKeys });
    const { signature: _signature, ...unsigned } = existing;
    if (a6AuthorityInternals.canonical(unsigned)
      !== a6AuthorityInternals.canonical(successorAuthority)) {
      fail("existing successor output differs from input");
    }
  }
  return { controlOutput: control, successorOutput: successor };
}

export async function runA6AuthorityCli(args) {
  const { command, values } = parseArgs([...args]);
  if (command === "core") {
    requireFlags(values, ["--policy", "--output"]);
    return writeNew(values["--output"], buildA6AuthorityCore(readJson(values["--policy"])));
  }
  if (command === "successor-core") {
    requireFlags(values, ["--policy", "--predecessor", "--output"]);
    const policy = readJson(values["--policy"]);
    const predecessor = readJson(values["--predecessor"]);
    const isolated = readC341IsolatedMacContext({ stateRoot: policy.stateRoot });
    await verifySignedA6Authority(predecessor, policy, { restoreOnly: true, ...(isolated ? { pinnedKeys: isolated.pinnedKeys, keyId: isolated.keyId } : {}) });
    return writeNew(values["--output"], buildA6AuthorityCore(policy, {
      authorityEpoch: predecessor.authorityEpoch + 1,
      predecessorUnsignedAuthorityHash: await a6UnsignedAuthorityHash(predecessor),
    }));
  }
  if (command === "review" || command === "judge") {
    const role = command === "review" ? "reviewer" : "judge";
    const policy = validateA6IssuancePolicy(readJson(values["--policy"]));
    const authorityCore = readJson(values["--authority-core"]);
    const context = await roleContext(values, policy, role);
    const reviewerPacket = role === "judge"
      ? readJson(values["--reviewer-packet"] || fail("judge requires --reviewer-packet"))
      : null;
    return writeNew(values["--output"], await createA6RolePacket({
      policy, authorityCore, role, context, reviewerPacket,
    }));
  }
  if (command === "assemble") {
    requireFlags(values, ["--policy", "--authority-core", "--reviewer-packet", "--judge-packet", "--output"]);
    return writeNew(values["--output"], await assembleA6AuthorityRequest({
      policy: readJson(values["--policy"]),
      authorityCore: readJson(values["--authority-core"]),
      reviewerPacket: readJson(values["--reviewer-packet"]),
      judgePacket: readJson(values["--judge-packet"]),
    }));
  }
  if (command === "control") {
    requireFlags(values, ["--policy", "--authority", "--floor-root", "--action", "--output"]);
    const policy = readJson(values["--policy"]);
    const floor = await loadA6AuthorityRevocationFloor({ root: values["--floor-root"], policy });
    return writeNew(values["--output"], await buildA6AuthorityControlRequest({
      policy,
      authority: readJson(values["--authority"]),
      floor,
      action: values["--action"],
      successorAuthority: values["--successor-authority"]
        ? readJson(values["--successor-authority"])
        : null,
    }));
  }
  if (command === "issue") {
    requireFlags(values, ["--endpoint", "--token-file", "--request", "--output"]);
    const request = readJson(values["--request"]);
    const { isolated } = assertA6AuthorityEndpoint(values["--endpoint"], A6_AUTHORITY_PATH, request?.stateRoot);
    assertC341IsolatedRole(isolated?.target, values["--token-file"], "c341-isolated-k1-a6-authority-token");
    return writeNew(values["--output"], await issueA6Authority({
      endpoint: values["--endpoint"],
      token: readProtected(values["--token-file"], 1024).toString("utf8").trim(),
      request,
    }));
  }
  if (command === "issue-control") {
    requireFlags(values, ["--endpoint", "--token-file", "--policy", "--request", "--control-output"]);
    const request = readJson(values["--request"]);
    const policy = readJson(values["--policy"]);
    const successorAuthority = values["--successor-authority"]
      ? readJson(values["--successor-authority"])
      : null;
    const outputs = await preflightA6AuthorityControlOutputs({
      request,
      controlOutput: values["--control-output"],
      successorOutput: values["--successor-output"],
      successorAuthority,
      policy,
    });
    const { isolated } = assertA6AuthorityEndpoint(values["--endpoint"], A6_AUTHORITY_CONTROL_PATH, policy?.stateRoot);
    assertC341IsolatedRole(isolated?.target, values["--token-file"], "c341-isolated-k1-a6-authority-control-token");
    const result = await issueA6AuthorityControl({
      endpoint: values["--endpoint"],
      token: readProtected(values["--token-file"], 1024).toString("utf8").trim(),
      policy,
      request,
      successorAuthority,
    });
    return publishA6AuthorityControlOutputs({
      result,
      request,
      ...outputs,
    });
  }
  // The capture standing policy (see a6-standing-policy-issuance.mjs and a6-standing-credential.mjs):
  // standing-provision (scoped keys; production use is a separately authorized custody action) →
  // standing-core → standing-review → standing-judge → standing-assemble, which writes the policy.
  if (command === "standing-provision") {
    requireFlags(values, ["--directory", "--reviewer-principal", "--judge-principal", "--valid-from", "--valid-until"]);
    const provisioned = provisionA6StandingCredentials({ directory: path.resolve(values["--directory"]),
      reviewerPrincipalId: values["--reviewer-principal"], judgePrincipalId: values["--judge-principal"],
      validFrom: values["--valid-from"], validUntil: values["--valid-until"] });
    return { trustFile: provisioned.trustFilePath, trustStoreSha256: provisioned.trustStoreSha256 };
  }
  if (command === "standing-core") {
    requireFlags(values, ["--policy", "--policy-id", "--scoped-run", "--standing-trust", "--standing-trust-sha256",
      "--window-start", "--window-end", "--max-renewals", "--output"]);
    if (!/^[1-9][0-9]{0,3}$/.test(values["--max-renewals"])) fail("--max-renewals must be a positive integer");
    const { roleKeys } = readStandingTrust(path.resolve(values["--standing-trust"]), values["--standing-trust-sha256"]);
    return writeNew(values["--output"], await buildA6StandingCore({
      policyId: values["--policy-id"],
      scopedRun: readJson(values["--scoped-run"]),
      policy: readJson(values["--policy"]),
      standingRoleKeys: roleKeys,
      windowStart: values["--window-start"],
      windowEnd: values["--window-end"],
      maxRenewals: Number(values["--max-renewals"]),
    }));
  }
  if (command === "standing-review" || command === "standing-judge") {
    const role = command === "standing-review" ? "reviewer" : "judge";
    requireFlags(values, ["--policy", "--standing-core", "--standing-trust", "--credential", "--output"]);
    const core = readJson(values["--standing-core"]);
    const pinned = core?.roleKeys?.[role]?.trustStoreSha256 || fail("standing core does not pin a " + role + " key");
    const context = loadA6StandingSigningContext({ role, credentialPath: path.resolve(values["--credential"]),
      trustFilePath: path.resolve(values["--standing-trust"]), expectedTrustSha256: pinned });
    return writeNew(values["--output"], await createA6StandingRoleAuthorization({
      policy: readJson(values["--policy"]),
      core,
      role,
      context,
      reviewerAuthorization: role === "judge"
        ? readJson(values["--reviewer-authorization"] || fail("standing-judge requires --reviewer-authorization"))
        : (values["--reviewer-authorization"] ? fail("standing-review forbids --reviewer-authorization") : null),
      expiresAt: values["--expires-at"] || null,
    }));
  }
  if (command === "standing-assemble") {
    requireFlags(values, ["--policy", "--standing-core", "--reviewer-authorization", "--judge-authorization", "--output"]);
    return writeNew(values["--output"], await assembleA6StandingPolicy({
      policy: readJson(values["--policy"]),
      core: readJson(values["--standing-core"]),
      reviewerAuthorization: readJson(values["--reviewer-authorization"]),
      judgeAuthorization: readJson(values["--judge-authorization"]),
    }));
  }
  fail("unsupported command");
}
