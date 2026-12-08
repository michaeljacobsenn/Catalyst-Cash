// TEST authentication graph around the original canonical day owner. No live keys or grants.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyRecordProofNativeVerifier } from "../record-proof-native-verifier.mjs";
import { pilotGuidance } from "../freshness-pilot-bootstrap.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const prefix = 'globalThis[Symbol.for("CatalystCash.C215.EXPLICIT_PRODUCTION_AUTH_TEST")]';

export async function runCanonicalFiniteFixture(input) {
  const { root, native, packaged, pilot, pilotFile, records, tuple, ledgerPath, release, applicationRoot, observedPages,
    renewalDirectory, c341 = false } = input;
  const key = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicPin = key.publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  fs.writeFileSync(path.join(root, "scoped-admission-test-key.der"), key.privateKey.export({type:"pkcs8",format:"der"}), { mode:0o600,flag:"wx" });
  const nativeVerifier = path.join(path.dirname(packaged.runtimeRoot), "native-verifier");
  fs.cpSync(native.runtimeRoot, nativeVerifier, { recursive:true, errorOnExist:true });
  const seal = directory => { for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
    const file=path.join(directory,entry.name); if(entry.isDirectory()) seal(file); else fs.chmodSync(file,0o400);
  } };
  seal(nativeVerifier);
  const nativeProof = await verifyRecordProofNativeVerifier(nativeVerifier);
  const selectedStage = { directory:path.dirname(packaged.runtimeRoot), manifestFile:pilotFile,
    candidate:{rootHash:packaged.runtimeRootHash}, nativeVerifier:nativeProof, dependencies:{},
    selectionHash:"e".repeat(64), manifestDigest:pilot.manifestDigest,
    app:{checkout:applicationRoot,applicationSnapshotCommit:tuple.application.commit} };
  const renewal = path.join(root, "canonical-renewal");
  if (c341) assert.equal(renewalDirectory, renewal);
  else fs.mkdirSync(renewal, { mode: 0o700 });
  const proofFile = path.join(renewal, "proof-spec.json");
  fs.copyFileSync(path.join(ROOT, "catalog/pilot-record-proof-spec.json"), proofFile);
  fs.chmodSync(proofFile, 0o600);
  const watcherEnvironment = {
    CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH: native.trust.trustPolicy.trustStorePath,
    CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256: native.trust.trustPolicy.expectedTrustStoreHash,
    CATALOG_WATCHER_TRANSPORT_SIGNING_KEY_PATH: native.transport.context.signingCredential.signingKeyPath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH: native.transport.context.trustStore.trustStorePath,
    CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256: native.transport.context.trustStore.canonicalHash,
  };
  const descriptor = {
    schemaVersion: 1, type: "pilot-environment", stateRoot: native.stateRoot, appSnapshotCommit: tuple.application.commit,
    runtime: { root: packaged.runtimeRoot, rootHash: packaged.runtimeRootHash, applicationCheckout: applicationRoot },
    governedRelease: { bundle: release.bundle, binding: release.binding,
      maxBundleAgeSeconds:process.env.C292_CANONICAL_SECOND_DAY==="1"||process.env.C317_FIRST_DAY_ON_BOOTSTRAP==="1"?604800:600 },
    watcherEnvironment,
    cohort: { recordIds: pilot.selectedRecords.map(row => row.recordId).sort(),
      hosts: pilot.sourceGroups.map(group => group.sourceHost.replace(/^www\./u, "")).sort() },
    recordJudge: { credentialRef: "file:" + native.trust.provisioned.judgeSigningCredentialPath,
      credentialId: native.trust.keys[1].credentialId, principalId: native.trust.keys[1].principalId },
    anchors: { stagingDirectory: path.join(native.stateRoot, "pilot-anchors/staging"),
      currentDirectory: path.join(native.stateRoot, "pilot-anchors/current"), maxRecordReleaseAgeSeconds: 600 },
    guidance: pilotGuidance(native.control.hashJson),
    proofSpec: { file: proofFile, sha256: hash(fs.readFileSync(proofFile)) },
    capture: { timeoutMs: 60000, boundedPilotManifest: pilotFile, boundedPilotDigest: pilot.manifestDigest },
    scopedRun: { selectionRoot: path.join(root, "TEST-protected-selection"),
      selectorModule: path.join(ROOT, "scripts/option-b-protected-selection.mjs"), timeoutMs: 60000 },
    acceptance: { anchorDayGrant: 4, scopedDayGrant: 20, eligibleRecordCoverageFloor: 2,
      scope: "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY" },
  };
  const environmentModule = path.join(ROOT, "scripts/freshness-pilot-environment.mjs");
  const config = {
    schemaVersion: 2, type: "pilot-anchor-renewal", activation: "ACTIVE", signingPath: "K1_SUPERVISED",
    stateRoot: native.stateRoot, ledgerPath, appSnapshotCommit: tuple.application.commit,
    ownerPrincipalId: "TEST-C289-owner", ownerEpoch: 1,
    expectedHosts: descriptor.cohort.hosts, expectedSourceCount: 2, maximumStarts: 4,
    environmentModule, environmentModuleSha256: hash(fs.readFileSync(environmentModule)),
    delegation: null, revocation: null, implementationCommit: tuple.implementation.commit,
    implementationInputDigest: tuple.implementation.digest,
  };
  const configFile = path.join(renewal, "pilot-anchor-renewal.json");
  const descriptorFile = path.join(renewal, "pilot-environment.json");
  for (const [file, value] of [[configFile, config], [descriptorFile, descriptor]])
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  const firstDayOnBootstrap = process.env.C317_FIRST_DAY_ON_BOOTSTRAP === "1";
  if (process.env.C312_G2_NATIVE_READBACK_ONLY === "1" || process.env.C313_WINDOW_ZERO_OWNER === "1") {
    const { inspectPreparedWindowZeroRoot, STATE_ROOT_COMMAND_TYPE } = await import("../freshness-pilot-state-root-command.mjs");
    const descriptorSha256 = hash(fs.readFileSync(descriptorFile));
    const preflight = { bindings: { renewalRoot: renewal, stateRoot: native.stateRoot, descriptorSha256 }, stage: selectedStage };
    const preparation = { ...input.nativePreparation, type: STATE_ROOT_COMMAND_TYPE, mode: "PREPARE", descriptorSha256,
      runtimeRootHash: packaged.runtimeRootHash, selectionHash: selectedStage.selectionHash,
      manifestDigest: pilot.manifestDigest, bootstrap: input.bootstrapReceipt, acquisition: "NONE", signatures: "NONE",
      sourceIds: native.sources.map(row => row.sourceId).sort() };
    const observed = await inspectPreparedWindowZeroRoot(preflight, preparation);
    assert.equal(observed.registration.recordDenominator, 341);
    assert.equal(observed.selected.length, 2);
    await assert.rejects(inspectPreparedWindowZeroRoot(preflight,
      { ...preparation, bootstrap: { ...preparation.bootstrap, releaseId: "forged-release" } }), /WINDOW_ZERO_G2_REGISTRATION_MISMATCH/);
    const lock = path.join(native.stateRoot, ".run-lock");
    fs.mkdirSync(lock, { mode: 0o700 });
    try { await assert.rejects(inspectPreparedWindowZeroRoot(preflight, preparation), /WINDOW_ZERO_G2_STATE_BUSY/); }
    finally { fs.rmdirSync(lock); }
    console.log("C312_GENUINE_G2_ROOT_READBACK " + JSON.stringify({ denominator: 341, selected: 2, refused: 2,
      logicalStateSha256: observed.logicalStateSha256, mode: "NETWORK_DENIED_TEST", counted: false }));
    if (process.env.C313_WINDOW_ZERO_OWNER === "1") {
      const { runWindowZeroOwnerFixture } = await import("./c313-window-zero-owner-fixture.mjs");
      const outcome = await runWindowZeroOwnerFixture({ root, native, packaged, records, ledgerPath, observedPages,
        recordedWindow: input.recordedWindow, renewal, stageDirectory: selectedStage.directory, config, registeredRoot: observed,
        tuple, pilotFile, selectedStage, configFile, descriptorFile, watcherEnvironment, publicPin });
      if (!firstDayOnBootstrap) return outcome;
      if (outcome.state !== "INITIAL_LIVENESS_MATCHED") throw new Error("C317_TEST_WINDOW_ZERO_REQUIRED");
    } else return { counted: false };
  }
  const clockOffset = Number(process.env.C291_TEST_CLOCK_OFFSET_MS ?? 0) + (firstDayOnBootstrap ? 86400000 : 0);
  const context = { root, applicationRoot, implementationRoot:ROOT, productionRuntimeRootHash:packaged.runtimeRootHash,
    currentFinite:{ records, publicPin, selectedStage, firstDayOnBootstrap, c341,
      canonicalSecondDay:process.env.C292_CANONICAL_SECOND_DAY==="1"&&(!firstDayOnBootstrap||c341),
      coldRecoveryDay:process.env.C293_COLD_RECOVERY_DAY==="1",coldEntry:process.env.C294_COLD_ENTRY??null }, tuple, operationalAuthorization: false, authorizedStarts: 0, counted: false,
    contextDigest: hash(Buffer.from(JSON.stringify(tuple))),
    data: { descriptor: { fixtureAt:new Date().toISOString(), descriptorDigest: hash(Buffer.from(JSON.stringify(records))) } },
    anchor: { configFile, descriptorFile, runtimeRoot: packaged.runtimeRoot, stateRoot: native.stateRoot,
      manifestFile: pilotFile, manifestDigest: pilot.manifestDigest, selectionHash: "e".repeat(64),
      ledgerPath, watcherEnvironment, stageDirectory:selectedStage.directory, trustDirectory:native.trust.provisioned.directoryPath,
      scopedOwner:{admissionKeys:{"catalog-p256-2026-07-30":publicPin}}, nativeTestVerifier: { root: nativeVerifier } } };
  const transportDescriptor = path.join(root, "C289-TEST-transport.json");
  fs.writeFileSync(transportDescriptor, JSON.stringify({
    root, records, packaged, ledgerPath, pages: observedPages,
    testClockOffsetMs:clockOffset,
    networkLog: path.join(root, "C289-canonical-network.jsonl"),
    substitutionsFile: path.join(root, "C289-child-TEST-substitutions.json"),
  }), { mode: 0o600, flag: "wx" });
  const graph = path.join(root, "explicit-C289-TEST-auth-graph");
  fs.mkdirSync(graph, { mode: 0o700 });
  const fixtureFile = path.join(root, "C289-canonical-fixture.json");
  const bootstrap = path.join(graph, "bootstrap.mjs");
  const names = ["freshness-pilot-day-state.mjs", "freshness-pilot-environment.mjs", "freshness-anchor-launcher.mjs",
    "freshness-anchor-accounting-preload.mjs", "freshness-pilot-anchor-renewal.mjs", "freshness-k1-full-native-views.mjs",
    "freshness-pilot-anchor-build.mjs", "freshness-record-signing-reservation.mjs",
    "freshness-k1-scoped-native-reference.mjs", "freshness-k1-scoped-witness-inputs.mjs", "bounded-scoped-selector-execution.mjs",
    "freshness-k1-full-prediction-connection.mjs","freshness-k1-retained-recovery.mjs",
    "freshness-pilot-daily-cycle.mjs","freshness-pilot-wake.mjs","freshness-pilot-preclaim-readiness.mjs"];
  const graphURLs = Object.fromEntries(names.map(name => [name, pathToFileURL(path.join(graph, name)).href]));
  const substitutions = [];
  for (const name of names) {
    const originalURL = pathToFileURL(path.join(ROOT, "scripts", name));
    const original = fs.readFileSync(originalURL, "utf8");
    let copied = original.replace(/(from\s+|import\()(["'])(\.\.?\/[^"']+)\2/g, (_all, start, _quote, relative) => {
      const resolved = new URL(relative, originalURL);
      return start + JSON.stringify(graphURLs[path.basename(resolved.pathname)] ?? resolved.href);
    });
    if (name === "freshness-pilot-day-state.mjs") copied = copied
      .replace('const fail = code => {', 'const fail = code => { console.error("C289_DAY_REFUSAL "+JSON.stringify({code,stack:new Error().stack}));')
      .replaceAll("} catch (error) {", ' } catch (error) { console.error("C289_GRAPH_EXCEPTION "+JSON.stringify({code:error.code,message:error.message,stack:error.stack}));')
      .replaceAll("} catch(error) {",' } catch(error) { console.error("C289_GRAPH_EXCEPTION "+JSON.stringify({code:error.code,message:error.message,stack:error.stack}));')
      .replaceAll("}catch(error){",' }catch(error){console.error("C289_GRAPH_EXCEPTION "+JSON.stringify({code:error.code,message:error.message,stack:error.stack}));')
      .replace("operation.comparison=model.compareOriginalScopedPublishedReference({reference:predicted,sql:logical.logicalState,files:[...files]});",
        "operation.comparison=model.compareOriginalScopedPublishedReference({reference:predicted,sql:logical.logicalState,files:[...files]});"+prefix+".retainedComparison(operation.comparison);")
      .replaceAll("await collectProductionK1DayPreparation(", "await " + prefix + ".collect(")
      .replaceAll("await collectProductionK1ExternalPreparation(", "await " + prefix + ".collectExternal(")
      .replaceAll("await collectProductionK1RegisteredAssociation(", "await " + prefix + ".collectAssociation(")
      .replaceAll("inspectProtectedPreclaimObservationOrigin(", prefix + ".origin(")
      .replaceAll("assertObservedFiniteJournalContinuation(", prefix + ".finiteJournal(")
      .replaceAll("await dispatchProductionK1Presence(", "await " + prefix + ".dispatch(")
      .replace("deliverScopedCaptureLivenessReport({ report, policy, token });",
        "deliverScopedCaptureLivenessReport({ report, policy, token, fetchImpl: " + prefix + ".fetchLiveness });")
      .replaceAll("await loadVerifiedEnvironmentModule(", "await " + prefix + ".load(");
    if (name === "freshness-pilot-day-state.mjs" && !copied.includes(prefix + ".fetchLiveness"))
      throw new Error("C289_TEST_LIVENESS_TRANSPORT_NOT_INSTALLED");
    if(name==="freshness-pilot-preclaim-readiness.mjs")copied=copied.replace(
      "const grant = grantDiagnostic(config, now);", "const grant = "+prefix+".preclaimGrant(config, now);");
    if(name==="freshness-k1-retained-recovery.mjs")copied=copied.replace(
      'import {inspectHistoricalK1Presence} from "'+new URL("./freshness-k1-presence.mjs",originalURL).href+'";',
      'const inspectHistoricalK1Presence='+prefix+'.historicalPresence;');
    if (name === "freshness-k1-retained-recovery.mjs" && firstDayOnBootstrap) copied = copied
      .replace("readRecordedNativeProgramme().find(window=>window.schemaVersion===15&&window.windowIndex===0)",
        prefix + ".windowZeroSource()")
      .replace("scopedRunConfiguration(descriptor.scopedRun.selectionRoot).policyFile) : null;",
        prefix + ".windowZeroPolicy()) : null;");
    if (name === "bounded-scoped-selector-execution.mjs") copied = copied
      .replaceAll("const child=spawn(process.execPath,args,", "const child="+prefix+".spawnScoped(process.execPath,args,")
      .replace('fileURLToPath(new URL("./freshness-scoped-accounting-preload.mjs",import.meta.url))',
        JSON.stringify(path.join(ROOT,"scripts/freshness-scoped-accounting-preload.mjs")));
    if (name === "freshness-anchor-accounting-preload.mjs") copied = copied.replace(
      "createProspectiveFullCapture({ request: productionFullRequest })",
      'globalThis[Symbol.for("CatalystCash.C285.EXPLICIT_TEST_ISSUER")](productionFullRequest)');
    if (name === "freshness-anchor-launcher.mjs") copied = copied
      .replace('["--import", ACCOUNTING_PRELOAD, entry, ...args]',
        '["--import", ' + JSON.stringify(bootstrap) + ', "--import", ACCOUNTING_PRELOAD, entry, ...args]')
      .replaceAll("const child = spawn(execPath, nodeArgs,", "const child = " + prefix + ".spawn(execPath, nodeArgs,");
    if (name === "freshness-anchor-launcher.mjs") copied = copied.replace(
      '.catch(() => { pauseFinished = true; stop("ORIGINAL_FULL_OBSERVATION_REFUSED"); });',
      '.catch(error => { console.error("C289_PAUSE_REFUSAL "+JSON.stringify({message:error.message,stack:error.stack})); pauseFinished = true; stop("ORIGINAL_FULL_OBSERVATION_REFUSED"); });');
    if (name === "freshness-pilot-environment.mjs") copied = copied
      .replace("return selector.supervisedExecutableSelection(descriptor.scopedRun.selectionRoot,", "return "+prefix+".runScoped(descriptor.scopedRun.selectionRoot,")
      .replace("const signature = crypto.sign(null, signingBytes, context.privateKey);",
        "const signature = " + prefix + ".sign(null, signingBytes, context.privateKey);")
      .replace('["--import",path.join(descriptor.runtime.root,"lib/k1-production-registration-observer.mjs"),',
        '["--import",' + JSON.stringify(bootstrap) + ',"--import",path.join(descriptor.runtime.root,"lib/k1-production-registration-observer.mjs"),');
    fs.writeFileSync(path.join(graph, name), copied, { mode: 0o600, flag: "wx" });
    substitutions.push({ file: name, atRestSourceSha256: hash(Buffer.from(original)),
      executingTestSourceSha256: hash(Buffer.from(copied)), role: "EXPLICIT_TEST_AUTHENTICATION_AND_GRAPH_IMPORTS" });
  }
  fs.writeFileSync(bootstrap,
    'import {installExplicitFixtureClock} from '+JSON.stringify(new URL("./c291-explicit-fixture-clock.mjs",import.meta.url).href)+';\n'
      +'installExplicitFixtureClock('+clockOffset+');\n'
      +'if(process.env.CC_K1_ORIGINAL_FULL_PRODUCTION||process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION){await import('
      + JSON.stringify(new URL("./c285-finite-full-preload.mjs", import.meta.url).href) + ');}\n',
    { mode: 0o600, flag: "wx" });
  fs.writeFileSync(fixtureFile, JSON.stringify({ context, packaged, graph, fault: "SCOPED_OBSERVATION", entry: process.env.C294_TEST_ENTRY??null, bootstrap,
    testClockOffsetMs:clockOffset,
    workerSuccessor: false, substitutions, currentFinite: { records, retainedNative:process.env.C290_RETAINED_NATIVE === "1",nextDayOffset:process.env.C291_EXPIRED_RENEWAL === "1"?86400000:86340000 } }), { mode: 0o600, flag: "wx" });
  const log = path.join(root, "C289-canonical-driver.log");
  const testPreload = fileURLToPath(new URL("./c289-root-authority-preload.mjs", import.meta.url));
  const result = spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)(deny network*)", process.execPath,"--import",testPreload,
    fileURLToPath(new URL("./c215-production-continuation-driver.mjs", import.meta.url)), fixtureFile], {
    cwd: ROOT, env: { PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", HOME: root, TMPDIR: path.dirname(root),
      LANG: "C", LC_ALL: "C", C285_FINITE_FULL_DESCRIPTOR: transportDescriptor, C289_FINITE_FIXTURE:fixtureFile },
    encoding: "utf8", timeout: c341||context.currentFinite.coldRecoveryDay?165000:120000, maxBuffer: 4 * 1024 * 1024,
  });
  fs.writeFileSync(log, (result.stdout ?? "") + (result.stderr ?? ""), { mode: 0o600, flag: "wx" });
  console.log("C289_CANONICAL_DRIVER " + JSON.stringify({ log, status: result.status, signal: result.signal }));
  assert.equal(result.status, 0, result.stderr);
  return { canonicalDayOwner: true, counted: false };
}
