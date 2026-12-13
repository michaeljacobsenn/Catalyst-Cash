// Cloudflare requests are version-scoped. A mutation is sent once, and an
// unknown response must be reconciled through authenticated reads.
import { a6PilotScopeNameForRecords } from "../shared/a6PilotScopes.js";
import { a6AuthorityId, a6AuthorityLifecycleId, validateA6IssuancePolicy } from "../shared/a6BoundedPilotAuthority.js";
import { isC341FinitePilotWindow } from "../shared/a6FreshnessCapacity.js";
import { validateA6CaptureStandingPolicy } from "../shared/a6CaptureStandingPolicy.js";
import { A6_SCOPED_CAPTURE_RELEASE_BINDING, a6ScopedCaptureReleasePin } from "../shared/a6ScopedCaptureLiveness.js";
import { validateScopedStandingConfiguration } from "../worker/src/routes/catalogControlScopedOccurrence.js";
import { c341GenesisAssignmentMatchesPolicy, C341_WORKER_PURPOSE_BINDING, validateC341WorkerBinding } from "../worker/src/routes/catalogControlK1PilotPurpose.js";
import { compiledC341IsolatedTarget } from "../shared/c341IsolatedPilotTarget.js";
import { C341_PILOT_PUBLIC_BINDINGS } from "../worker/src/routes/catalogControlC341PilotContext.js";
import { exactKeys, releaseCanonical, releaseHash } from "./worker-k1-release-permit.mjs";

const API = "https://api.cloudflare.com/client/v4";
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const HASH = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ASSIGNMENT = "CATALOG_CONTROL_SCOPED_STANDING_CONFIG";
const ISSUANCE_POLICY = "CATALOG_A6_ISSUANCE_POLICY_JSON";
const MONITOR = "CATALOG_CONTROL_SCOPED_MONITOR_TICK_BINDING";
const MONITOR_CRONS = "30 13 * * *,30 14 * * *";
const NOTICE_CHANNEL = "CATALOG_CONTROL_SCOPED_NOTICE_CHANNEL";
const NOTICE_SEND_KEY = "CATALOG_CONTROL_SCOPED_RESEND_API_KEY";
const NOTICE_SEND_ROLE = "k1-scoped-resend-send";
const NOTICE_SENDER_DOMAIN_ID = "2735c9ae-ff1e-456e-a579-b765e5eb6e54";
const RESEND_SEND_KEY = /^re_[A-Za-z0-9_-]{10,240}$/;
const RECORD_CONTROL = Object.freeze({
  releaseId: "CATALOG_RECORD_CONTROL_RELEASE_ID",
  bundleCanonicalHash: "CATALOG_RECORD_CONTROL_BUNDLE_CANONICAL_HASH",
  manifestBytesHash: "CATALOG_RECORD_CONTROL_MANIFEST_BYTES_HASH",
  planCanonicalHash: "CATALOG_RECORD_CONTROL_PLAN_CANONICAL_HASH",
  controlContractHash: "CATALOG_RECORD_CONTROL_CONTRACT_HASH",
  enforcementBundleHash: "CATALOG_RECORD_CONTROL_ENFORCEMENT_BUNDLE_HASH",
});
const VERSION_SETTINGS = ["compatibility_date", "compatibility_flags", "cache_options", "exports", "limits",
  "package_dependencies", "placement", "usage_model"];
export const K1_WORKER_RELEASE_ROLE_FILES = Object.freeze({
  CATALOG_A6_AUTHORITY_TOKEN: "k1-a6-authority-token",
  CATALOG_A6_AUTHORITY_CONTROL_TOKEN: "k1-a6-authority-control-token",
  CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: "k1-capture-liveness-token",
  CATALOG_CONTROL_SCOPED_REPORT_TOKEN: "k1-scoped-report-token",
  CATALOG_A6_COMPILER_DELIVERY_TOKEN: "k1-compiler-delivery-token",
});
export const K1_WORKER_RELEASE_ROLES = Object.freeze(Object.keys(K1_WORKER_RELEASE_ROLE_FILES));
const ISOLATED_ROLE_FILES = Object.freeze({
  ...Object.fromEntries(Object.entries(K1_WORKER_RELEASE_ROLE_FILES).map(([name, file]) => [name, "c341-isolated-" + file])),
  CATALOG_CONTROL_STATUS_TOKEN: "c341-isolated-status-token",
  C341_PILOT_SIGNING_PKCS8: "c341-isolated-signing-pkcs8",
  C341_PILOT_NOTICE_WEBHOOK: "c341-isolated-notice-webhook",
});
const ISOLATED_STATIC_TEXT = ["CATALOG_PUBLIC_SOURCE_CANONICAL_HASH",
  "CATALOG_CONTROL_APP_SNAPSHOT_COMMIT", "CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH"];

function verifiedIsolatedTarget(permit) {
  const scope = permit.c341 ?? permit;
  if (!Object.hasOwn(scope, "targetDigest")) return null;
  const target = compiledC341IsolatedTarget();
  if (!target || target.targetDigest !== scope.targetDigest || target.purposeCoreId !== scope.purposeCoreId
    || ["accountId", "workerId", "workerName"].some(key => target[key] !== permit[key])) {
    throw new Error("K1_WORKER_ISOLATED_TARGET_REFUSED");
  }
  return target;
}

function isolatedResources(bindings, target, inert) {
  const db = bindings.find(row => row.name === "DB");
  const limiter = bindings.find(row => row.name === "RATE_LIMITER");
  const runtime = bindings.find(row => row.name === "CF_VERSION_METADATA");
  if (db?.type !== "d1" || db.id !== target.databaseId || limiter?.type !== "durable_object_namespace"
    || limiter.namespace_id !== target.rateLimiterNamespaceId || limiter.class_name !== "RateLimiter"
    || (Object.hasOwn(limiter, "script_name") && limiter.script_name !== target.workerName)
    || runtime?.type !== "version_metadata" || (inert && bindings.length !== 3)
    || (!inert && bindings.some(row => ![db.name, limiter.name, runtime.name,
      ...C341_PILOT_PUBLIC_BINDINGS, ...Object.keys(ISOLATED_ROLE_FILES), NOTICE_SEND_KEY].includes(row.name)))) {
    throw new Error("K1_WORKER_ISOLATED_BINDING_DRIFT");
  }
}

function assertIsolatedStaticText(delta, target, nativeHandoff) {
  if (!exactKeys(delta.isolatedBindings, ISOLATED_STATIC_TEXT)
    || !HASH.test(delta.isolatedBindings.CATALOG_PUBLIC_SOURCE_CANONICAL_HASH)
    || !HASH.test(delta.isolatedBindings.CATALOG_CONTROL_RELEASE_BINDING_RECEIPT_CANONICAL_HASH)
    || delta.isolatedBindings.CATALOG_CONTROL_APP_SNAPSHOT_COMMIT !== delta.assignment?.inventoryBinding?.appSnapshotCommit
    || (!nativeHandoff && delta.operating?.monitorEnabled !== true && delta.c341?.mode === "ACTIVE")
    || target.purposeCoreId !== delta.c341?.purposeCoreId) throw new Error("K1_WORKER_ISOLATED_BINDINGS_REFUSED");
}

function compareNames(a, b) { return a.name < b.name ? -1 : Number(a.name > b.name); }
const digest = payload => releaseHash(releaseCanonical(payload));

export function k1VersionBindingFacts(bindings) {
  if (!Array.isArray(bindings) || bindings.length === 0) throw new Error("K1_WORKER_BINDINGS_MISSING");
  const revised = bindings.map(binding => {
    const { name, type } = binding;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
      || !["version_metadata", "d1", "durable_object_namespace", "json", "plain_text", "secret_text", "secret_key"].includes(type)) {
      throw new Error("K1_WORKER_BINDING_TYPE_REFUSED");
    }
    if (type === "secret_text" || type === "secret_key") return { name, type };
    return binding;
  }).sort(compareNames);
  if (new Set(revised.map(row => row.name)).size !== revised.length) throw new Error("K1_WORKER_DUPLICATE_BINDING");
  return revised;
}

export function k1VersionBindingDigest(bindings) {
  return digest(k1VersionBindingFacts(bindings));
}

function moduleDigest(version) {
  const [module] = Array.isArray(version?.modules) ? version.modules : [];
  if (version?.main_module !== "index.js" || version.modules?.length !== 1 || module?.name !== "index.js"
    || module.content_type !== "application/javascript+module" || typeof module.content_base64 !== "string") {
    throw new Error("K1_WORKER_MODULE_INVENTORY_REFUSED");
  }
  const bytes = Buffer.from(module.content_base64, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== module.content_base64) throw new Error("K1_WORKER_MODULE_ENCODING_REFUSED");
  return releaseHash(bytes);
}

export function assertK1ServingDeployment(deployment, versionId, deploymentId = null) {
  const [entry] = Array.isArray(deployment?.versions) ? deployment.versions : [];
  if (!UUID.test(deployment?.id || "") || (deploymentId !== null && deployment.id !== deploymentId)
    || deployment.versions?.length !== 1 || entry.version_id !== versionId || entry.percentage !== 100) {
    throw new Error("K1_WORKER_TRAFFIC_DRIFT");
  }
}

export function assertK1Predecessor(permit, version) {
  const isolated = verifiedIsolatedTarget(permit);
  if (isolated) isolatedResources(k1VersionBindingFacts(version?.bindings), isolated, !permit.nativeHandoff);
  if (version?.id !== permit.predecessor.versionId || moduleDigest(version) !== permit.predecessor.moduleSha256
    || k1VersionBindingDigest(version.bindings) !== permit.predecessor.bindingsSha256
    || version.migration_tag !== "v1" || !Array.isArray(version.urls) || version.urls.length) {
    throw new Error("K1_WORKER_PREDECESSOR_DRIFT");
  }
}

function versionSettings(version) {
  if (version.compatibility_date !== "2024-12-01" || version.assets
    || (version.containers && version.containers.length !== 0)
    || version.migrations) throw new Error("K1_WORKER_RUNTIME_CONTRACT_DRIFT");
  return Object.fromEntries(VERSION_SETTINGS.filter(key => version[key] !== undefined).map(key => [key, version[key]]));
}

function roleSecretDigests(roleSecrets) {
  return Object.fromEntries(Object.entries(roleSecrets).map(([name, text]) => [name, releaseHash(text)]));
}

function bindingDeltaDigest({ recordControl, assignment, operating, c341, isolatedBindings }, secretDigests) {
  return digest({ recordControl, assignment, operating, ...(c341 ? { c341 } : {}),
    ...(isolatedBindings === undefined ? {} : { isolatedBindings }), roleSecrets: secretDigests });
}

export function k1WorkerDeltaDigest(delta) {
  return bindingDeltaDigest(delta, roleSecretDigests(delta.roleSecrets));
}

function scopedEmailNotice(operating) {
  if (!operating || !Object.hasOwn(operating, "notice")) return null;
  const notice = operating.notice;
  if (!exactKeys(operating, ["issuancePolicy", "monitorEnabled", "notice"]) || operating.monitorEnabled !== true
    || !exactKeys(notice, ["channel", "credentialReference", "credentialSha256", "providerKeyId", "providerDomainId", "permission"])
    || notice.channel !== "email" || notice.credentialReference !== NOTICE_SEND_ROLE
    || typeof notice.credentialSha256 !== "string" || !HASH.test(notice.credentialSha256)
    || typeof notice.providerKeyId !== "string" || !UUID.test(notice.providerKeyId)
    || notice.providerDomainId !== NOTICE_SENDER_DOMAIN_ID || notice.permission !== "sending_access") {
    throw new Error("K1_WORKER_SCOPED_EMAIL_NOTICE_REFUSED");
  }
  return notice;
}

function releaseEmailNotice(permit, operating) {
  const notice = scopedEmailNotice(operating);
  if (notice && permit.c341 && permit.c341.mode !== "ACTIVE") throw new Error("K1_WORKER_SCOPED_EMAIL_NOTICE_REFUSED");
  return notice;
}

function validSendCredential(notice, credential) {
  return typeof credential === "string" && RESEND_SEND_KEY.test(credential)
    && releaseHash(credential) === notice.credentialSha256;
}

export function loadK1WorkerRoleSecrets(permit, inputs, readRole) {
  if (permit.nativeHandoff) {
    if (inputs.operating !== null) throw new Error("K1_WORKER_OPERATING_BINDINGS_REFUSED");
    return {};
  }
  const notice = releaseEmailNotice(permit, inputs.operating);
  const isolated = verifiedIsolatedTarget(permit);
  const roles = isolated ? ISOLATED_ROLE_FILES : K1_WORKER_RELEASE_ROLE_FILES;
  const roleSecrets = Object.fromEntries(Object.entries(roles).map(
    ([name, file]) => [name, readRole(file)],
  ));
  if (!notice) return roleSecrets;
  // Check the signed delta using the sealed send-key digest before opening its
  // private file. A valid email-held permit cannot admit that credential read.
  const digests = { ...roleSecretDigests(roleSecrets), [NOTICE_SEND_KEY]: notice.credentialSha256 };
  if (bindingDeltaDigest(inputs, digests) !== permit.bindingDeltaSha256) {
    throw new Error("K1_WORKER_EXACT_BINDING_DELTA_REFUSED");
  }
  const credential = readRole(isolated ? "c341-isolated-" + NOTICE_SEND_ROLE : NOTICE_SEND_ROLE);
  if (!validSendCredential(notice, credential)) throw new Error("K1_WORKER_SCOPED_EMAIL_CREDENTIAL_REFUSED");
  return { ...roleSecrets, [NOTICE_SEND_KEY]: credential };
}

async function operatingBindings(permit, priorBindings, { operating, assignment }, notice) {
  const fail = () => { throw new Error("K1_WORKER_OPERATING_BINDINGS_REFUSED"); };
  const text = name => {
    const binding = priorBindings.find(row => row.name === name);
    if (binding && binding.type !== "plain_text") fail();
    return binding?.text;
  };
  let policyText;
  let monitorEnabled;
  if (permit.nativeHandoff) {
    if (operating !== null) fail();
    policyText = text(ISSUANCE_POLICY);
    const inherited = text(MONITOR);
    if (inherited !== undefined && inherited !== MONITOR_CRONS) fail();
    monitorEnabled = inherited === MONITOR_CRONS;
    const channel = text(NOTICE_CHANNEL);
    const credential = priorBindings.find(binding => binding.name === NOTICE_SEND_KEY);
    if ((channel !== undefined || credential) && (channel !== "email" || credential?.type !== "secret_text"
      || !monitorEnabled)) fail();
  } else {
    if ((!notice && !exactKeys(operating, ["issuancePolicy", "monitorEnabled"])) || typeof operating.monitorEnabled !== "boolean"
      || [ISSUANCE_POLICY, MONITOR, A6_SCOPED_CAPTURE_RELEASE_BINDING].some(name =>
        priorBindings.some(binding => binding.name === name))) fail();
    policyText = releaseCanonical(operating.issuancePolicy);
    monitorEnabled = operating.monitorEnabled;
  }
  if (typeof policyText !== "string" || Buffer.byteLength(policyText) > 64 * 1024) fail();
  let policy;
  try { policy = validateA6IssuancePolicy(JSON.parse(policyText)); } catch { fail(); }
  const scopedPin = a6ScopedCaptureReleasePin(policy);
  if (!scopedPin || policyText !== releaseCanonical(policy)
    || policy.allocation.schemaVersion !== 6 || policy.allocation.acquisitionWindow.schemaVersion !== 15
    || policy.appSnapshotCommit !== assignment.inventoryBinding.appSnapshotCommit
    || policy.manifestDigest !== assignment.inventoryBinding.manifestDigest
    || policy.selectionHash !== assignment.selectionHash
    || policy.standingPolicy.ownerPrincipalId !== assignment.owner
    || assignment.authorityId !== a6AuthorityId(a6AuthorityLifecycleId(policy), assignment.authorityEpoch)
    || (!permit.nativeHandoff && assignment.authorityEpoch !== 1)
    || (permit.nativeHandoff && text(A6_SCOPED_CAPTURE_RELEASE_BINDING) !== scopedPin)
    || Date.parse(permit.expiresAt) > Math.min(...[
      policy.standingPolicy.windowEnd, policy.standingPolicy.reviewerAuthorization?.expiresAt,
      policy.standingPolicy.judgeAuthorization?.expiresAt,
    ].map(Date.parse))) fail();
  try {
    await validateA6CaptureStandingPolicy(policy.standingPolicy, {
      subject: policy, officialRoleKeys: policy.roleKeys, now: new Date(permit.effectiveAt),
    });
  } catch { fail(); }
  if (permit.nativeHandoff) return { bindings: [], monitorEnabled, policy };
  const bindings = { [ISSUANCE_POLICY]: policyText, [A6_SCOPED_CAPTURE_RELEASE_BINDING]: scopedPin,
    ...(monitorEnabled ? { [MONITOR]: MONITOR_CRONS } : {}), ...(notice ? { [NOTICE_CHANNEL]: notice.channel } : {}) };
  return { bindings: Object.entries(bindings).map(([name, text]) => ({ name, type: "plain_text", text })),
    monitorEnabled, policy };
}

export async function prepareK1WorkerVersion({ permit, predecessor, module, delta, tag }) {
  assertK1Predecessor(permit, predecessor);
  if (!Buffer.isBuffer(module) || releaseHash(module) !== permit.moduleSha256 || !/^k1-[0-9a-f-]{36}$/.test(tag)) {
    throw new Error("K1_WORKER_VERSION_PAYLOAD_REFUSED");
  }
  const priorBindings = k1VersionBindingFacts(predecessor.bindings);
  const isolated = verifiedIsolatedTarget(permit);
  const notice = releaseEmailNotice(permit, delta.operating);
  const roles = isolated ? Object.keys(ISOLATED_ROLE_FILES) : K1_WORKER_RELEASE_ROLES;
  const rolesToAdd = permit.nativeHandoff ? [] : roles;
  if (isolated) {
    assertIsolatedStaticText(delta, isolated, permit.nativeHandoff);
    if (permit.c341.mode === "ACTIVE" && !permit.nativeHandoff && !notice)
      throw new Error("K1_WORKER_ISOLATED_NOTICE_REFUSED");
  }
  const expectedRoles = notice ? [...rolesToAdd, NOTICE_SEND_KEY] : rolesToAdd;
  const purposeText = permit.c341 ? releaseCanonical(delta.c341) : null;
  const purpose = permit.c341 ? validateC341WorkerBinding(purposeText, permit.c341.purposeCoreId) : null;
  if (!exactKeys(delta, ["recordControl", "assignment", "roleSecrets", "operating", ...(permit.c341 ? ["c341"] : []),
    ...(isolated ? ["isolatedBindings"] : [])])
    || !exactKeys(delta.roleSecrets, expectedRoles)
    || !exactKeys(delta.recordControl, Object.keys(RECORD_CONTROL)) || Object.entries(delta.recordControl).some(([key, value]) =>
      typeof value !== "string" || (key === "releaseId" ? !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value) : !HASH.test(value)))
    || rolesToAdd.some(name => typeof delta.roleSecrets[name] !== "string" || delta.roleSecrets[name].length < 43
      || delta.roleSecrets[name].length > 512 || (name === "C341_PILOT_NOTICE_WEBHOOK"
        ? !/^https:\/\/discord\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+$/u.test(delta.roleSecrets[name])
        : !/^[A-Za-z0-9_-]+$/.test(delta.roleSecrets[name]))
      || priorBindings.some(binding => binding.name === name))
    || (!permit.nativeHandoff && priorBindings.some(binding => [NOTICE_CHANNEL, NOTICE_SEND_KEY].includes(binding.name)))
    || (notice && (permit.nativeHandoff || !validSendCredential(notice, delta.roleSecrets[NOTICE_SEND_KEY])))
    || new Set(Object.values(delta.roleSecrets)).size !== expectedRoles.length
    || (permit.nativeHandoff && roles.some(name =>
      !priorBindings.some(binding => binding.name === name && binding.type === "secret_text")))
    || delta.assignment?.denominator !== 341 || a6PilotScopeNameForRecords(delta.assignment.cohort) !== "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY"
    || !validateScopedStandingConfiguration(releaseCanonical(delta.assignment), purpose)
    || digest(delta.assignment) !== permit.assignmentSha256 || k1WorkerDeltaDigest(delta) !== permit.bindingDeltaSha256) {
    throw new Error("K1_WORKER_EXACT_BINDING_DELTA_REFUSED");
  }
  const publicDelta = Object.entries(RECORD_CONTROL).map(([key, name]) => ({ name, type: "plain_text", text: delta.recordControl[key] }));
  publicDelta.push({ name: ASSIGNMENT, type: "plain_text", text: releaseCanonical(delta.assignment) });
  const operating = await operatingBindings(permit, priorBindings, delta, notice);
  const commitment = Object.hasOwn(delta.assignment.inventoryBinding, "genesisPolicyHash");
  const finiteGenesis = isC341FinitePilotWindow(operating.policy.allocation.acquisitionWindow);
  if ((finiteGenesis || commitment) && !await c341GenesisAssignmentMatchesPolicy(delta.assignment, purpose, operating.policy))
    throw new Error("K1_WORKER_C341_GENESIS_BINDING_REFUSED");
  if (permit.c341) {
    if (!purpose || purpose.mode !== permit.c341.mode || purpose.descriptorSha256 !== permit.c341.descriptorSha256
      || purpose.assignmentIdentity !== delta.assignment.assignmentIdentity
      || purpose.lifecycleId !== a6AuthorityLifecycleId(operating.policy)) {
      throw new Error("K1_WORKER_C341_BINDING_REFUSED");
    }
    if (permit.nativeHandoff) {
      const inheritedText = name => priorBindings.find(binding => binding.name === name && binding.type === "plain_text")?.text;
      if (inheritedText(C341_WORKER_PURPOSE_BINDING) !== purposeText
        || inheritedText(ASSIGNMENT) !== releaseCanonical(delta.assignment)
        || Object.entries(RECORD_CONTROL).every(([key, name]) => inheritedText(name) === delta.recordControl[key])) {
        throw new Error("K1_WORKER_C341_HANDOFF_BINDING_REFUSED");
      }
    }
    publicDelta.push({ name: C341_WORKER_PURPOSE_BINDING, type: "plain_text", text: purposeText });
  }
  if (isolated) publicDelta.push(...Object.entries(delta.isolatedBindings).map(([name, text]) => ({ name, type: "plain_text", text })));
  publicDelta.push(...operating.bindings);
  const privateDelta = Object.entries(delta.roleSecrets).map(([name, text]) => ({ name, type: "secret_text", text }));
  const updated = new Set([...publicDelta, ...privateDelta].map(binding => binding.name));
  const retained = priorBindings.filter(binding => !updated.has(binding.name));
  const explicitInheritance = retained.map(({ name }) => ({ name, type: "inherit", version_id: predecessor.id }));
  const settings = versionSettings(predecessor);
  return {
    payload: { ...settings, main_module: "index.js", annotations: { "workers/tag": tag },
      modules: [{ name: "index.js", content_type: "application/javascript+module", content_base64: module.toString("base64") }],
      bindings: [...explicitInheritance, ...publicDelta, ...privateDelta].sort(compareNames) },
    bindingsSha256: k1VersionBindingDigest([...retained, ...publicDelta, ...privateDelta]),
    runtimeSha256: digest(settings), tag, monitorEnabled: operating.monitorEnabled,
  };
}

export function assertK1StagedVersion(permit, version, expected, versionId) {
  const isolated = verifiedIsolatedTarget(permit);
  if (isolated) isolatedResources(k1VersionBindingFacts(version?.bindings), isolated, false);
  if (!UUID.test(version?.id || "") || version.id !== versionId || version.id === permit.predecessor.versionId
    || version.annotations?.["workers/tag"] !== expected.tag || moduleDigest(version) !== permit.moduleSha256
    || !Array.isArray(version.urls) || version.urls.length || version.migrations
    || k1VersionBindingDigest(version.bindings) !== expected.bindingsSha256
    || digest(versionSettings(version)) !== expected.runtimeSha256) throw new Error("K1_WORKER_STAGED_READBACK_DRIFT");
}

export function assertC341RollbackVersion(permit, identity, version, mode) {
  const bindings = k1VersionBindingFacts(version.bindings);
  const isolated = verifiedIsolatedTarget(permit);
  if (isolated) isolatedResources(bindings, isolated, false);
  const marker = bindings.find(row => row.name === C341_WORKER_PURPOSE_BINDING);
  const purpose = marker?.type === "plain_text" && validateC341WorkerBinding(marker.text, permit.purposeCoreId);
  if (version.id !== identity.versionId || moduleDigest(version) !== identity.moduleSha256
    || k1VersionBindingDigest(version.bindings) !== identity.bindingsSha256 || !purpose || purpose.mode !== mode
    || purpose.descriptorSha256 !== permit.descriptorSha256 || purpose.assignmentIdentity !== permit.assignmentIdentity
    || purpose.lifecycleId !== permit.lifecycleId
    || (permit.purpose && releaseCanonical(purpose) !== releaseCanonical({ ...permit.purpose, mode })))
    throw new Error("K1_WORKER_C341_ROLLBACK_VERSION_DRIFT");
  if (permit.type === "catalyst-c341-worker-pregenesis-rollback") {
    const db = bindings.find(row => row.name === "DB");
    const assignmentText = bindings.find(row => row.name === ASSIGNMENT && row.type === "plain_text")?.text;
    const policyText = bindings.find(row => row.name === ISSUANCE_POLICY && row.type === "plain_text")?.text;
    const assignment = validateScopedStandingConfiguration(assignmentText, purpose);
    const policy = validateA6IssuancePolicy(JSON.parse(policyText));
    if (db?.type !== "d1" || db.id !== permit.databaseId || !assignment
      || assignment.assignmentIdentity !== purpose.assignmentIdentity
      || purpose.days[0].until !== permit.firstDayUntil
      || (mode === "RECOVERY_READ_ONLY" && bindings.some(row => [NOTICE_CHANNEL, NOTICE_SEND_KEY].includes(row.name))))
      throw new Error("K1_WORKER_C341_ROLLBACK_DATABASE_OR_ASSIGNMENT_DRIFT");
    return { purpose, databaseId: db.id, policy, assignment };
  }
}

async function responseResult(response) {
  if (!response.ok || !response.body) throw new Error("K1_WORKER_PROVIDER_UNCONFIRMED");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw new Error("K1_WORKER_PROVIDER_RESPONSE_LIMIT");
    chunks.push(chunk);
  }
  const envelope = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (envelope.success !== true || envelope.result == null) throw new Error("K1_WORKER_PROVIDER_UNCONFIRMED");
  return envelope.result;
}

export function createK1WorkerProvider({ permit, token, fetchImpl = fetch }) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_.-]{30,2048}$/.test(token)) throw new Error("K1_WORKER_PROVIDER_CREDENTIAL_REQUIRED");
  const isolated = verifiedIsolatedTarget(permit);
  const account = `${API}/accounts/${permit.accountId}`;
  const root = account + "/workers";
  const worker = `${root}/workers/${permit.workerId}`;
  const deployments = `${root}/scripts/${permit.workerName}/deployments`;
  const request = async (url, method, payload) => {
    try {
      const response = await fetchImpl(url, {
        method, redirect: "error", signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json",
          ...(payload && { "Content-Type": "application/json" }) },
        ...(payload && { body: JSON.stringify(payload) }),
      });
      return await responseResult(response);
    } catch {
      // Never expose provider error bodies, request metadata, or role contents.
      throw new Error("K1_WORKER_PROVIDER_UNCONFIRMED");
    }
  };
  return Object.freeze({
    ...(isolated ? { readC341Database(sql) {
      if (typeof sql !== "string" || sql.length > 20_000 || !sql.startsWith("SELECT ") || sql.includes(";") || sql.includes(String.fromCharCode(0))) {
        throw new Error("K1_WORKER_ISOLATED_DATABASE_QUERY_REFUSED");
      }
      return request(account + "/d1/database/" + isolated.databaseId + "/query", "POST", { sql, params: [] });
    } } : {}),
    readVersion(versionId) {
      if (!UUID.test(versionId)) throw new Error("K1_WORKER_VERSION_ID_INVALID");
      return request(`${worker}/versions/${versionId}?include=modules`, "GET");
    },
    async readDeployment() {
      const { deployments: entries } = await request(deployments, "GET");
      if (!Array.isArray(entries) || !entries.length || entries.some(entry =>
        !Number.isFinite(Date.parse(entry.created_on)) || !UUID.test(entry.id))) throw new Error("K1_WORKER_DEPLOYMENT_HISTORY_INVALID");
      const sorted = [...entries].sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on));
      if (sorted.length > 1 && Date.parse(sorted[0].created_on) === Date.parse(sorted[1].created_on)) {
        throw new Error("K1_WORKER_DEPLOYMENT_HISTORY_AMBIGUOUS");
      }
      return sorted[0];
    },
    async readSchedules() {
      const { schedules } = await request(`${root}/scripts/${permit.workerName}/schedules`, "GET");
      if (!Array.isArray(schedules) || schedules.some(item => typeof item.cron !== "string")) {
        throw new Error("K1_WORKER_SCHEDULE_READBACK_INVALID");
      }
      return schedules.map(item => item.cron);
    },
    async findStagedVersion(tag) {
      const list = await request(`${worker}/versions?per_page=100`, "GET");
      if (!Array.isArray(list)) throw new Error("K1_WORKER_VERSION_HISTORY_INVALID");
      const matches = list.filter(version => version.annotations?.["workers/tag"] === tag);
      if (matches.length !== 1 || !UUID.test(matches[0].id)) throw new Error("K1_WORKER_VERSION_RECONCILIATION_AMBIGUOUS");
      return matches[0].id;
    },
    upload(payload) { return request(`${worker}/versions?deploy=false`, "POST", payload); },
    deploy(versionId, tag) {
      if (!UUID.test(versionId) || !/^k1-[0-9a-f-]{36}(?:-rollback)?$/.test(tag)) throw new Error("K1_WORKER_TRAFFIC_REQUEST_REFUSED");
      return request(deployments, "POST", { strategy: "percentage",
        versions: [{ version_id: versionId, percentage: 100 }], annotations: { "workers/message": tag } });
    },
  });
}
