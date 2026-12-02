// C339 disposable TEST only. The existing fixed native launcher remains the only route.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { ANCHOR_RENEWAL_CONFIG, delegationBaselineRecord, readAnchorRenewalConfiguration,
  readSigningJournal, renewConfiguredPilotAnchor, RENEWAL_JOURNAL_DIRECTORY, ROLE_KEYS_TYPE } from "../freshness-pilot-anchor-renewal.mjs";
import { DELEGATION_AUTHORIZATION_TYPE, DELEGATION_CAPABILITY, DELEGATION_TYPE,
  delegationCoreHash, delegationSigningBytes } from "../freshness-record-judge-delegation.mjs";
import { bindAnchorRenewalEnvironment, bindDailyCycleEnvironment, prepareOriginalPilotK2TestFullRegistrationEnvironment,
  registeredSources, sourceForRecord, trustPolicies, verifiedHostEvidence } from "../freshness-pilot-environment.mjs";
import { claimPilotK2TestObservedDay, finishPilotK2TestObservedRegistration, issuePilotTestObservedScopedHandoff,
  closePilotTestDayOwnership, readPilotDayState, runRecordedPilotDay } from "../freshness-pilot-day-state.mjs";
import { CYCLE_STEPS } from "../freshness-daily-cycle.mjs";
import { prepareC217SingleAuthorityTestData } from "./c217-scoped-test-authority.mjs";
import { verifyCurrent884AnchorArtifacts } from "./current884-anchor-fixture.mjs";
import { scanGeneratedContent } from "../scan-generated-content.mjs";
import { C339_K2_SCOPED_TEST_SCENARIO, prepareC339ScopedTestPolicy, provisionC339ScopedTestAuthority,
  provisionC339RetainedScopedSuccessor, readbackC339RetainedScopedSuccessor } from "./c339-k2-scoped-test-profile.mjs";
import { C339_RETAINED_TEST_SCENARIO, c339RetainedPhaseRoot, c339RetainedWitnessRoot,
  reconstructC339RetainedHistoricalPrediction, verifyC339RetainedPreviousWorkerReport, verifyC339RetainedTestCalendar } from "./c339-k2-retained-test-recovery.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const iso = ms => new Date(ms).toISOString();
const interruptedSigning = new Set(["SECOND_SIGNER_FLOOR_CHANGED", "SECOND_ACK_DELEGATION_CHANGED"]);
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
const native = (anchor, name) => import(pathToFileURL(path.join(anchor.runtimeRoot, "lib", name)).href);

async function verifiedTestRoles(a) {
  const { loadOfficialHostSigningContext } = await native(a, "authenticated-role-tooling.mjs");
  return Object.fromEntries(["reviewer", "judge"].map(role => [role, loadOfficialHostSigningContext({
    role, credentialPath: path.join(a.trustDirectory, "official-host-" + role + "-signing-credential.json"),
    trustPolicy: trustPolicies(a.watcherEnvironment).officialHostTrustPolicy, stateRoot: a.stateRoot,
  })]));
}

// Set the expected assertions and transport contract from the earlier registered plan, registry
// and verified role approvals. The future FULL capture supplies the actual attestations and bytes.
async function baseline(a, descriptor) {
  const { openVerifiedRuntimeLedger } = await native(a, "runtime-ledger.mjs");
  const { ledger } = openVerifiedRuntimeLedger(path.join(a.stateRoot, "catalog-control.sqlite"), {
    runtimePackageRoot: a.runtimeRoot, ledgerOptions: trustPolicies(a.watcherEnvironment),
  });
  try {
    const approvals = await native(a, "official-host-approval-set.mjs");
    const host = await native(a, "host-attestation.mjs");
    const recordControl = await native(a, "record-control.mjs");
    const html = await native(a, "catalog-record-html-proof.mjs");
    const sources = registeredSources(ledger);
    const plan = recordControl.readRegisteredCatalogRecordWatchPlan(ledger).plan;
    const records = plan.records.filter(record => descriptor.cohort.recordIds.includes(record.recordId));
    assert.equal(sources.length, 2);
    assert.equal(records.length, 2);
    return records.map(record => {
      const source = sourceForRecord(sources, record);
      const primary = source.definition.urls.find(item => item.role === "PRIMARY");
      const registry = ledger.db.prepare("SELECT registry_hash FROM sources WHERE source_id=?").get(source.sourceId);
      const { set } = verifiedHostEvidence({ ledger, approvals, host, sourceId: source.sourceId });
      const canonicalHost = value => value.toLowerCase().replace(/\.$/u, "").replace(/^www\./u, "");
      const redirectHosts = Array.from(new Set(primary.allowedHosts.map(canonicalHost))).sort();
      const approvedHosts = set.approvedHosts.map(entry => canonicalHost(entry.hostname)).sort();
      assert.deepEqual(redirectHosts, approvedHosts);
      return delegationBaselineRecord({ ...record, schemaVersion: 4,
        assertions: record.requiredAssertions.map(({ schemaVersion, ...assertion }) => {
          void schemaVersion;
          return { ...assertion, sourceIndex: 0 };
        }),
        sources: [{ sourceId: source.sourceId, sourceRole: primary.role, url: primary.url, finalUrl: primary.url,
          redirectHosts, registryEntryHash: registry.registry_hash,
          officialHostApprovalHash: set.approvalSetCanonicalHash, captureKind: "WATCHER_RAW_RESPONSE_BYTES",
          captureMediaType: "text/html", extractionAlgorithm: "SOURCE_VISIBLE_STRUCTURAL_SCOPE_V2",
          extractionContractHash: html.hashCatalogRecordHtmlProofContract() }],
      }, { maxEvidenceLifetimeMs: 7 * 86400000 });
    });
  } finally { ledger.close(); }
}

function signedDelegation(config, records, contexts, now, expired, retainedCalendar) {
  const core = { schemaVersion: 1, type: DELEGATION_TYPE, delegationId: "c339-fixed-observed-test",
    ownerPrincipalId: config.ownerPrincipalId, ownerEpoch: config.ownerEpoch,
    timezone: "America/New_York", maxAnchorsPerCivilDay: 1, releaseClass: "SCOPED_PILOT",
    appSnapshotCommit: config.appSnapshotCommit, stateRoot: config.stateRoot,
    windowStart: iso(now - 120000), windowEnd: retainedCalendar?.expiresAt ?? iso(now + (expired ? -1000 : 30 * 60000)), baseline: records };
  const roleKeys = { schemaVersion: 1, type: ROLE_KEYS_TYPE, environment: "TEST" };
  const authorizations = {};
  for (const role of ["reviewer", "judge"]) {
    const { trustedKey, privateKey } = contexts[role];
    const key = roleKeys[role] = { credentialId: trustedKey.credentialId, principalId: trustedKey.principalId,
      publicKeyPem: trustedKey.publicKey.export({ format: "pem", type: "spki" }),
      validFrom: iso(trustedKey.validFromMs), validUntil: iso(trustedKey.validUntilMs) };
    const authorization = { schemaVersion: 1, type: DELEGATION_AUTHORIZATION_TYPE, role: role.toUpperCase(),
      capability: DELEGATION_CAPABILITY, delegationId: core.delegationId, delegationCoreHash: delegationCoreHash(core),
      credentialId: key.credentialId, principalId: key.principalId, issuedAt: core.windowStart, expiresAt: core.windowEnd,
      nonce: crypto.randomUUID(), signatureAlgorithm: "Ed25519" };
    authorizations[role + "Authorization"] = { ...authorization,
      signatureBase64: crypto.sign(null, delegationSigningBytes(authorization), privateKey).toString("base64") };
  }
  return { delegation: { ...core, ...authorizations }, roleKeys };
}

async function provisionFloor({ c, policy, contexts, now, appSigner }) {
  const { buildA6AuthorityCore, createA6RolePacket, assembleA6AuthorityRequest } = await import("../a6-authority-issuance.mjs");
  const { initializeA6AuthorityRevocationFloor } = await import("../a6-authority-revocation-floor.mjs");
  const { signCatalogEnvelope } = await import("../../shared/catalogEnvelopeSignature.js");
  const authorityCore = buildA6AuthorityCore(policy, { now });
  const reviewerPacket = await createA6RolePacket({ policy, authorityCore, role: "reviewer", context: contexts.reviewer, now });
  const judgePacket = await createA6RolePacket({ policy, authorityCore, role: "judge", context: contexts.judge, reviewerPacket, now });
  const unsigned = await assembleA6AuthorityRequest({ policy, authorityCore, reviewerPacket, judgePacket, now });
  const keyId = policy.roles.appSignerKeyId;
  const signerPublicKey = crypto.createPublicKey(crypto.createPrivateKey({ key: appSigner, format: "der", type: "pkcs8" }))
    .export({ format: "der", type: "spki" }).toString("base64url");
  assert.equal(signerPublicKey, c.anchor.scopedOwner.admissionKeys[keyId]);
  const authority = await signCatalogEnvelope(unsigned, { keyId, privateKeyPkcs8: appSigner.toString("base64url") });
  await initializeA6AuthorityRevocationFloor({ root: path.join(c.anchor.stateRoot, "a6-authority-revocations"), authority });
}

export async function configureC339K2TestFixture(prepared, mode = "REGISTER") {
  assert.ok(["REGISTER", "WRONG_PROFILE", "EXPIRED", "UNKNOWN_FLOOR", "MALFORMED_FLOOR", C339_K2_SCOPED_TEST_SCENARIO,
    C339_RETAINED_TEST_SCENARIO, ...interruptedSigning].includes(mode));
  assert.equal(process.platform, "darwin");
  const c = prepared.context, a = c.anchor;
  const retainedCalendar = mode === C339_RETAINED_TEST_SCENARIO
    ? verifyC339RetainedTestCalendar(c.data.descriptor.retainedK2Calendar, c.data.descriptor.fixtureAt) : null;
  assert.equal(Boolean(c.data.descriptor.retainedK2Calendar), Boolean(retainedCalendar));
  if (retainedCalendar) mode = C339_K2_SCOPED_TEST_SCENARIO;
  assert.ok(c.root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep));
  assert.ok(path.basename(c.root).startsWith("bounded-offline-current884-"));
  assert.equal(fs.realpathSync(c.root), c.root);
  assert.equal(prepared.contextPath, path.join(c.root, "runtime-context.json"));
  assert.equal(a.originalFullRegistrationTest, true);
  const { config: initialConfig, descriptor } = verifyCurrent884AnchorArtifacts(c);
  assert.equal(initialConfig.signingPath, "K1_SUPERVISED");
  const base = path.join(c.root, "c339-k2-owner");
  fs.mkdirSync(base, { mode: 0o700 });
  const configFile = path.join(base, ANCHOR_RENEWAL_CONFIG), descriptorFile = path.join(base, path.basename(a.descriptorFile));
  const documentFile = path.join(base, "delegation.json"), roleKeysFile = path.join(base, "role-keys.json");
  const policyFile = path.join(base, "issuance-policy.json");
  const config = { ...initialConfig, signingPath: mode === "WRONG_PROFILE" ? "K1_SUPERVISED" : "K2_DELEGATED",
    delegation: mode === "WRONG_PROFILE" ? null : { documentFile, roleKeysFile },
    revocation: mode === "WRONG_PROFILE" ? null : { policyFile } };
  write(configFile, config);
  fs.writeFileSync(descriptorFile, fs.readFileSync(a.descriptorFile), { flag: "wx", mode: 0o600 });

  const previousHome = process.env.HOME;
  let policy;
  try {
    process.env.HOME = c.root;
    ({ policy } = await prepareC217SingleAuthorityTestData(c, { policyOnly: true }));
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  }
  if (mode === C339_K2_SCOPED_TEST_SCENARIO) policy = await prepareC339ScopedTestPolicy({ context: c, config, policy });
  const contexts = await verifiedTestRoles(a), now = new Date();
  const { delegation, roleKeys } = signedDelegation(config, await baseline(a, descriptor), contexts, now.getTime(),
    mode === "EXPIRED", retainedCalendar);
  if (retainedCalendar) fs.mkdirSync(c339RetainedWitnessRoot(c.root, a.stateRoot), { mode: 0o700 });
  write(documentFile, delegation);
  write(roleKeysFile, roleKeys);
  write(policyFile, policy);
  const artifacts = [...a.artifacts, ...[configFile, descriptorFile, documentFile, roleKeysFile, policyFile]
    .map(file => ({ file, sha256: hash(fs.readFileSync(file)) }))];
  const { contextDigest, ...body } = c;
  assert.equal(contextDigest, sha256Canonical(body));
  body.anchor = { ...a, k2ObservedFullRegistration: true, k2TestScenario: mode,
    ...(mode === C339_K2_SCOPED_TEST_SCENARIO ? { scopedOwner: { ...a.scopedOwner, owner: config.ownerPrincipalId } } : {}),
    ...(retainedCalendar ? { k2RetainedTestProfile: C339_RETAINED_TEST_SCENARIO } : {}),
    configFile, descriptorFile, artifacts };
  const context = { ...body, contextDigest: sha256Canonical(body) };
  verifyCurrent884AnchorArtifacts(context);
  const content = JSON.stringify(context, null, 2) + "\n";
  scanGeneratedContent("runtime-context.json", content);
  assert.equal(read(prepared.contextPath).contextDigest, contextDigest);
  const next = path.join(c.root, "runtime-context.c339.tmp");
  fs.writeFileSync(next, content, { flag: "wx", mode: 0o600 });
  fs.renameSync(next, prepared.contextPath);
  return { ...prepared, context };
}

// Induce one authority-file change inside the bound fixture. The real owner still reads its
// normal bytes, compares the file pins and decides whether the later work can continue.
function installSigningInterruption(c, config) {
  const mode = c.anchor.k2TestScenario;
  const signing = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "record-judge-signing.jsonl");
  const acknowledgement = path.join(c.root, "original-full-TEST-judge-ack-1.json");
  const floor = path.join(config.stateRoot, "a6-authority-revocations", "genesis.json");
  const originalRead = fs.readFileSync, originalSync = fs.fsyncSync;
  let applied = false, firstAckSha256 = null;
  const change = target => {
    assert.ok(target.startsWith(c.root + path.sep));
    assert.equal(fs.realpathSync(target), target);
    firstAckSha256 = hash(originalRead(path.join(c.root, "original-full-TEST-judge-ack-0.json")));
    fs.appendFileSync(target, "\n");
    applied = true;
  };
  if (mode === "SECOND_SIGNER_FLOOR_CHANGED") {
    fs.readFileSync = (file, ...args) => {
      const bytes = originalRead(file, ...args);
      if (!applied && file === signing && args[0] === "utf8") {
        const types = bytes.trim().split("\n").filter(Boolean).map(row => JSON.parse(row).type);
        if (types.join(",") === "SIGNING_REQUESTED,SIGNED") change(floor);
      }
      return bytes;
    };
  } else if (mode === "SECOND_ACK_DELEGATION_CHANGED") {
    fs.fsyncSync = fd => {
      originalSync(fd);
      if (applied || !fs.existsSync(acknowledgement)) return;
      const ack = fs.lstatSync(acknowledgement), observed = fs.fstatSync(fd);
      if (ack.ino === observed.ino && ack.dev === observed.dev) change(config.delegation.documentFile);
    };
  }
  return () => {
    fs.readFileSync = originalRead;
    fs.fsyncSync = originalSync;
    return { applied, firstAckSha256 };
  };
}

export async function runC339K2NativeDriver(c) {
  assert.equal(c, globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]);
  assert.equal(c.role, "native-driver");
  assert.equal(c.anchor.k2ObservedFullRegistration, true);
  assert.equal(c.nativeGuardLedgerIdentity?.domain, "ORIGINAL_CANONICAL_IDENTITY_ONLY_NO_GRANT_OR_LEDGER_READ");
  const a = c.anchor, root = path.dirname(a.configFile);
  const { descriptor } = verifyCurrent884AnchorArtifacts(c);
  const config = readAnchorRenewalConfiguration(root), before = fs.readFileSync(a.ledgerPath);
  const target = c339RetainedPhaseRoot(c), second = c.retainedPhase === "SECOND";
  let historical = null;
  if (second) {
    historical = await reconstructC339RetainedHistoricalPrediction(c);
    const issuance = path.join(target, "scoped-paired-epoch-2-issued.json");
    if (!fs.existsSync(issuance)) {
      await verifyC339RetainedPreviousWorkerReport(c, historical);
      await provisionC339RetainedScopedSuccessor({ context: c, config, contexts: await verifiedTestRoles(a), historical });
      assert.deepEqual(fs.readFileSync(a.ledgerPath), before);
      return { pairedSuccessorIssued: true, futureClaimRequiresFreshReadback: true, counted: false };
    }
    await readbackC339RetainedScopedSuccessor({ context: c, config, historical });
    const { reconstructC339ScopedStatusReadAssociation } = await import("./scoped-qualification-bootstrap.mjs");
    const { readC339RetainedHistoricalPrediction } = await import("./c339-k2-retained-test-recovery.mjs");
    await reconstructC339ScopedStatusReadAssociation(c, readC339RetainedHistoricalPrediction(c, historical).pending, historical);
  } else if (a.k2TestScenario === C339_K2_SCOPED_TEST_SCENARIO)
    await provisionC339ScopedTestAuthority({ context: c, config, contexts: await verifiedTestRoles(a) });
  else if (a.k2TestScenario !== "UNKNOWN_FLOOR") {
    const appSigner = fs.readFileSync(path.join(c.root, "scoped-admission-test-key.der"));
    try {
      await provisionFloor({ c, policy: read(config.revocation.policyFile), contexts: await verifiedTestRoles(a),
        now: new Date(), appSigner });
    } finally { appSigner.fill(0); }
  }
  if (a.k2TestScenario === "MALFORMED_FLOOR")
    fs.writeFileSync(path.join(config.stateRoot, "a6-authority-revocations", "floor.json"), "{}\n", { flag: "wx", mode: 0o600 });
  const environment = await bindAnchorRenewalEnvironment({ config, root, qualification: { captureLaunch: { preloadByArgument: true } } });
  let handle, sealed = false;
  try {
    await assert.rejects(claimPilotK2TestObservedDay(root, {}), /ORIGINAL_K2_TEST_FULL_ENVIRONMENT_REQUIRED/);
    const live = await renewConfiguredPilotAnchor({ root, environment });
    assert.equal(live.stoppedAt, "RENEWAL_CONFIGURATION_INACTIVE");
    await prepareOriginalPilotK2TestFullRegistrationEnvironment(environment);
    sealed = true;
    await assert.rejects(claimPilotK2TestObservedDay(c.root, environment), /ORIGINAL_K2_TEST_FULL_ENVIRONMENT_REQUIRED/);
    handle = await claimPilotK2TestObservedDay(root, environment, historical);
    await assert.rejects(claimPilotK2TestObservedDay(root, environment, historical), /DAY_ALREADY_OWNED/);
    const restore = installSigningInterruption(c, config);
    let interruption, fault;
    let result;
    try {
      result = await runRecordedPilotDay({ config, qualification: {}, dayOwnership: handle, execute: async ({ recordProgress }) => {
        try {
          await recordProgress({ step: CYCLE_STEPS[0], evidence: { ledgerPrefixSha256: hash(before) } });
          const renewal = await renewConfiguredPilotAnchor({ root, environment, qualification: {},
            expectedConfigSha256: config.configSha256, dayOwnership: handle });
          if (interruptedSigning.has(a.k2TestScenario)) interruption = renewal;
          assert.equal(renewal.code, 0, JSON.stringify({ stoppedAt: renewal.stoppedAt, reason: renewal.reason, detail: renewal.detail }));
          const anchor = renewal.renewal;
          await recordProgress({ step: CYCLE_STEPS[1], evidence: { anchorReceipt: anchor.receipt } });
          write(path.join(target, "native-release-ticket.json"), { type: "fixed-current884-native-release",
            contextDigest: c.contextDigest, directory: anchor.directory, releaseId: anchor.receipt.releaseId });
          const captured = fs.readFileSync(a.ledgerPath);
          const promoted = await bindDailyCycleEnvironment({ config, root, dayOwnership: handle }).registerAnchor({ anchor });
          assert.equal(promoted.status, 0, String(promoted.stderr || "").slice(0, 1200));
          assert.equal(promoted.promotedTo, descriptor.anchors.currentDirectory);
          assert.deepEqual(fs.readFileSync(a.ledgerPath), captured);
          await recordProgress({ step: CYCLE_STEPS[2], evidence: { status: 0, anchorReceipt: anchor.receipt } });
          assert.throws(() => issuePilotTestObservedScopedHandoff(handle), /DAY_K1_SCOPED_HANDOFF_REFUSED/);
          return await finishPilotK2TestObservedRegistration(handle);
        } catch (error) {
          console.error("C339_K2_TEST_STEP_FAILED", String(error.message).slice(0, 1600));
          throw error;
        }
      } });
    } finally { fault = restore(); }
    if (interruptedSigning.has(a.k2TestScenario)) {
      const atAck = a.k2TestScenario === "SECOND_ACK_DELEGATION_CHANGED";
      assert.equal(fault.applied, true);
      assert.equal(result.stoppedAt, "PILOT_DAY_EXECUTOR_FAILED");
      assert.equal(interruption.code, 78);
      if (atAck) assert.match(interruption.detail, /K1_ORIGINAL_FULL_CONFIGURATION_REFUSED/);
      else assert.equal(interruption.stoppedAt, "K2_TEST_DELEGATION_CONTEXT_CHANGED");
      assert.deepEqual(result.completedSteps, [CYCLE_STEPS[0]]);
      const journal = readSigningJournal(path.join(a.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "record-judge-signing.jsonl"));
      const signedTypes = journal.rows.map(row => row.type);
      assert.deepEqual(signedTypes, atAck ? ["SIGNING_REQUESTED", "SIGNED", "SIGNING_REQUESTED"] : ["SIGNING_REQUESTED", "SIGNED"]);
      const firstAck = path.join(c.root, "original-full-TEST-judge-ack-0.json");
      const laterAck = path.join(c.root, "original-full-TEST-judge-ack-1.json");
      assert.equal(hash(fs.readFileSync(firstAck)), fault.firstAckSha256);
      assert.equal(fs.existsSync(laterAck), atAck);
      const after = fs.readFileSync(a.ledgerPath);
      assert.deepEqual(after.subarray(0, before.length), before);
      assert.equal(after.toString("utf8").trim().split("\n").length, before.toString("utf8").trim().split("\n").length + 2);
      assert.equal(fs.existsSync(path.join(c.root, "native-release-ticket.json")), false);
      assert.equal(fs.existsSync(descriptor.anchors.currentDirectory), false);
      const replay = await runRecordedPilotDay({ config, qualification: {}, execute: () => assert.fail("REPLAY_EXECUTOR_REACHED") });
      assert.match(replay.stoppedAt, /PILOT_DAY_REVIEW_REQUIRED/);
      assert.deepEqual(fs.readFileSync(a.ledgerPath), after);
      return { interruptedSigning: a.k2TestScenario, stoppedAt: interruption.stoppedAt, signedTypes,
        firstAcknowledgementSha256: fault.firstAckSha256, laterAcknowledgementPersisted: atAck,
        replayRefused: true, terminalRegistered: false, operationalAuthorization: false, counted: false, authorizedStarts: 0 };
    }
    assert.equal(result.stoppedAt, "K2_TEST_FULL_REGISTERED_HOLD", JSON.stringify(result));
    const day = readPilotDayState(config);
    assert.equal(day.newDayAllowed, false);
    const { evidence, ...terminal } = result;
    assert.ok(evidence.outcome);
    assert.deepEqual(day.receipt, terminal);
    assert.deepEqual(result.completedSteps, CYCLE_STEPS.slice(0, 3));
    const journal = readSigningJournal(path.join(a.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "record-judge-signing.jsonl"));
    assert.equal(journal.rows.length, second ? 8 : 4);
    assert.deepEqual(fs.readFileSync(a.ledgerPath).subarray(0, before.length), before);
    assert.equal(fs.existsSync(descriptor.scopedRun.selectionRoot), false);
    assert.equal(fs.existsSync(path.join(c.root, "original-full-TEST-scoped-handoff.json")), false);
    let scoped = null;
    if (a.k2TestScenario === C339_K2_SCOPED_TEST_SCENARIO) {
      const { preparePilotK2ScopedTestHandoff, consumePilotK2ScopedTestHandoff } = await import("../freshness-pilot-day-state.mjs");
      const { runC339FirstScopedTestOccurrence } = await import("./c339-k2-scoped-test-profile.mjs");
      const ticket = await preparePilotK2ScopedTestHandoff(handle, c);
      const handoff = consumePilotK2ScopedTestHandoff(ticket, c);
      assert.throws(() => consumePilotK2ScopedTestHandoff(ticket, c), /DAY_K2_TEST_SCOPED_HANDOFF_REFUSED/);
      scoped = await runC339FirstScopedTestOccurrence(c, handoff, historical);
    }
    return { registration: result.registration, stoppedAt: result.stoppedAt, completedSteps: result.completedSteps,
      ...(scoped ? { scoped } : {}), durableReadback: true, operationalAuthorization: false, counted: false, authorizedStarts: 0 };
  } finally {
    if (handle) closePilotTestDayOwnership(handle);
    if (!sealed) environment.close();
  }
}
