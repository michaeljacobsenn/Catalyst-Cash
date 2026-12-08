// C215 explicit copied authentication boundary. No original production owner accepts this TEST graph.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn,spawnSync } from "node:child_process";
import { assertFiniteJournalContinuation } from "../freshness-pilot-protected-context.mjs";
import { sha256Canonical } from "../catalog-maintenance-adapter-contracts.mjs";
import { inspectC265FinitePilotAccounting } from "../acquisition-prospective-integration.mjs";
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const symbol=Symbol.for("CatalystCash.C215.EXPLICIT_PRODUCTION_AUTH_TEST");
export async function installC215TestData(file){
  const f=JSON.parse(fs.readFileSync(file)),c=f.context;
  if (f.currentFinite) return f;
  const {sha256Canonical}=await import("../catalog-maintenance-adapter-contracts.mjs");
  const {verifyExactTuple}=await import("../freshness-exact-tuple.mjs");
  verifyExactTuple({tuple:c.tuple,applicationRoot:c.applicationRoot,implementationRoot:ROOT,runtimeRoot:f.packaged.runtimeRoot});
  const {contextDigest,...body}=c;assert.equal(sha256Canonical(body),contextDigest);
  const {reconstructCurrent884TestDataAfterStarts,CURRENT884_TEST_DATA_PINS}=await import("./current884-test-data.mjs");
  const sources=Object.fromEntries(Object.keys(CURRENT884_TEST_DATA_PINS).map(name=>[name,fs.readFileSync(path.join(ROOT,name))]));
  const scopedChild=f.fault==="SCOPED_OBSERVATION"&&!!process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION;
  const data=scopedChild
    ? await (await import("./c217-scoped-test-authority.mjs")).readC217RetainedScopedTestData(f)
    : reconstructCurrent884TestDataAfterStarts({sources,ledgerBytes:fs.readFileSync(path.join(c.root,"full884-seed.jsonl")),root:c.root,at:c.data.descriptor.fixtureAt});
  assert.equal(sha256Canonical(data),sha256Canonical(c.data));
  const modules=new Map(),runtimeDataPaths={"shared/a6FreshnessCapacity.js":"lib/a6-freshness-capacity.mjs",
    "scripts/acquisition-approved-extension.mjs":"lib/acquisition-approved-extension.mjs","scripts/catalog-refresh-grant-policy.mjs":"lib/catalog-refresh-grant-policy.mjs"};
  for(const [name,text]of Object.entries(data.modules))modules.set(pathToFileURL(path.join(ROOT,name)).href,{original:sources[name],test:Buffer.from(text)});
  const runtimeRoots=f.fault==="SCOPED_OBSERVATION"?new Set([f.packaged.runtimeRoot,c.anchor.runtimeRoot]):[f.packaged.runtimeRoot];
  for(const runtimeRoot of runtimeRoots)for(const [name,relative]of Object.entries(runtimeDataPaths)){
    // The packaged capacity module uses the runtime's sibling value-hash module.
    const runtimeBytes = bytes => name === "shared/a6FreshnessCapacity.js"
      ? Buffer.from(bytes.toString("utf8").replace("./catalogValueHash.js", "./catalog-value-hash.mjs")) : bytes;
    const original = runtimeBytes(sources[name]);
    const target=path.join(runtimeRoot,relative);assert.equal(hash(fs.readFileSync(target)),hash(original));
    modules.set(pathToFileURL(target).href,{original,test:runtimeBytes(Buffer.from(data.modules[name]))});
  }
  if(f.fault==="SCOPED_OBSERVATION"){
    const helper=await import("./c217-scoped-test-authority.mjs");helper.addC217ScopedRuntimeTestOverlays(f,modules);
  }
  const {registerHooks}=await import("node:module");
  registerHooks({load(url,context,next){
    const loaded=next(url,context),item=modules.get(url);
    if(!item)return loaded;
    assert.equal(hash(Buffer.from(loaded.source)),hash(item.original));
    return {...loaded,source:item.test,shortCircuit:true};
  }});
  if(process.env.CC_K1_ORIGINAL_FULL_PRODUCTION||process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION){
    process.env.ANCHOR_PAGE_NETWORK=c.anchor.pageTable;process.env.ANCHOR_PAGE_NETWORK_LOG=c.anchor.pageLog;
    await import("./anchor-page-network.mjs");delete process.env.ANCHOR_PAGE_NETWORK;delete process.env.ANCHOR_PAGE_NETWORK_LOG;
  }
  return f;
}
// Explicit TEST IPC loss after original native close; the packaged registrar/observer are unchanged.
export async function installC215RegistrationTestFault(file){
  const f=JSON.parse(fs.readFileSync(file));
  if(f.fault!=="REGISTRATION_IPC_MISSING")return;
  const request=JSON.parse(process.env.CC_K1_ORIGINAL_REGISTRATION_PRODUCTION);
  assert.equal(process.argv[1],path.join(f.packaged.runtimeRoot,"tools/sync-record-release.mjs"));
  assert.equal(request.runtimeRootHash,f.packaged.runtimeRootHash);assert.equal(process.connected,true);
  process.send=function(message,callback){
    assert.equal(message.type,"ORIGINAL_REGISTRATION_CLOCK_FRAME_PRODUCTION");assert.equal(message.closed,true);
    assert.equal(message.clocks.length,14);assert.equal(message.nonce,request.nonce);
    console.error("C215_TEST_IPC_LOSS_AFTER_NATIVE_CLOSE");callback?.(null);return true;
  };
}

export async function prepareTestLiveness(root, policyFile) {
  assert.equal(os.homedir(), root);
  assert.equal(fs.realpathSync(root), root);
  assert.ok(root.startsWith(fs.realpathSync(os.tmpdir()) + path.sep));
  const directory = path.join(root, ".config", "catalystcash", "freshness");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const credential = path.join(directory, "k1-capture-liveness-token"), token = "TEST-capture-liveness-".repeat(4);
  if (!fs.existsSync(credential)) fs.writeFileSync(credential, token, { flag: "wx", mode: 0o600 });
  assert.equal(fs.readFileSync(credential, "utf8"), token);
  const file = path.join(root, "TEST-capture-liveness.sqlite"), initial = !fs.existsSync(file);
  if (initial) fs.closeSync(fs.openSync(file, "wx", 0o600));
  const { DatabaseSync } = await import("node:sqlite");
  const database = new DatabaseSync(file);
  if (initial) database.exec(fs.readFileSync(path.join(ROOT, "worker/migrations/0039_catalog_control_capture_liveness.sql"), "utf8"));
  const db = { prepare(sql) {
    return { bind(...args) {
      const statement = database.prepare(sql);
      return { async first() { return statement.get(...args) ?? null; },
        async run() { return { meta: { changes: Number(statement.run(...args).changes) } }; } };
    } };
  } };
  const count = () => database.prepare("SELECT COUNT(*) AS count FROM catalog_control_capture_liveness").get().count;
  const { handleCatalogControlRoute } = await import("../../worker/src/routes/catalogControlRoutes.js");
  const methods = [];
  return { methods, count, opening: count(), close: () => database.close(), async fetch(url, init) {
    assert.equal(new URL(url).origin, "https://api.catalystcash.app");
    assert.equal(new URL(url).pathname, "/api/admin/catalog-control/capture-liveness");
    methods.push(init.method);
    const request = new Request(url, init);
    return handleCatalogControlRoute({ request, url: new URL(url), env: { DB: db,
      CATALOG_CONTROL_CAPTURE_LIVENESS_TOKEN: token, CATALOG_A6_ISSUANCE_POLICY_JSON: fs.readFileSync(policyFile, "utf8") } });
  } };
}

export async function runC215TestDriver(file,retainedDay=null){
  const f=await installC215TestData(file),c=f.context;
  const finiteRecords = f.currentFinite?.records.filter(row => row.schemaVersion === 15) ?? [];
  const opening = (finiteRecords[0]?.baselineStarts ?? 1367) + (c.currentFinite?.c341 ? 4 : 0);
  if(retainedDay)f.retainedWorkerDatabase=retainedDay.database;
  const day=await import(pathToFileURL(path.join(f.graph,"freshness-pilot-day-state.mjs")).href);
  const {civilDateOf, readAnchorRenewalConfiguration, RENEWAL_JOURNAL_DIRECTORY}=await import("../freshness-pilot-anchor-renewal.mjs");
  const {inspectPilotReadonlyLogicalState}=await import("../freshness-pilot-readonly-snapshot.mjs");
  const {canonicalCatalogJson,signCatalogEnvelope,verifyCatalogEnvelopeSignature}=await import("../../shared/catalogEnvelopeSignature.js");
  const {K1_TOUCHID_KEY_ID}=await import("../freshness-k1-presence.mjs");
  const pair=await crypto.webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const privateKeyPkcs8=Buffer.from(await crypto.webcrypto.subtle.exportKey("pkcs8",pair.privateKey)).toString("base64url");
  const publicKeySpki=Buffer.from(await crypto.webcrypto.subtle.exportKey("spki",pair.publicKey)).toString("base64url");
  const seen=new WeakSet(),finiteObservations=new WeakMap(),flags={collects:0,dispatches:0,spawns:0,acks:0,cryptoCalls:0,missing:[],drift:false,expired:false,token:null};
  const external=hash(fs.readFileSync(c.anchor.descriptorFile)),config=readAnchorRenewalConfiguration(path.dirname(c.anchor.configFile));
  const renewalRoot = path.dirname(c.anchor.configFile);
  let liveness = null;
  const adoptionPath = path.join(renewalRoot, "pilot-worker-expected-adoption.json");
  const testAdoptionKeyId = "catalystcash-worker-expected-adoption-v1";
  let predecessor, adoptionSigner;
  if (f.workerSuccessor) {
    assert.equal(f.fault, "SCOPED_OBSERVATION");
    assert.equal(c.operationalAuthorization, false);
    adoptionSigner = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const unsigned = { schemaVersion: 1, type: "pilot-worker-expected-adoption",
      expected: { runtimeVersion: { id: "39168c93-ce43-4559-92a6-e2d63e839601", tag: "TEST predecessor",
        timestamp: new Date(Date.now() - 60000).toISOString() }, recordControl: { releaseId: "TEST-before" } },
      adoptedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 240000).toISOString() };
    const signed = await signCatalogEnvelope(unsigned, { keyId: testAdoptionKeyId,
      privateKeyPkcs8: adoptionSigner.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url") });
    const bytes = Buffer.from(JSON.stringify(signed));
    fs.writeFileSync(adoptionPath, bytes, { flag: "wx", mode: 0o600 });
    predecessor = { ...unsigned, packetSha256: hash(bytes) };
  }
  const collector=async(externalOnly=false)=>{
    flags.collects++;
    const current=readAnchorRenewalConfiguration(path.dirname(c.anchor.configFile)),dayState=day.readPilotDayState(current);
    const logical=externalOnly?null:await inspectPilotReadonlyLogicalState(current.stateRoot);
    const livenessBindings = liveness ? {
      descriptorSha256: external, paths: { issuancePolicyFile: f.c217.policyFile },
      local: { policyHash: hash(canonicalCatalogJson(JSON.parse(fs.readFileSync(f.c217.policyFile, "utf8")))) },
    } : null;
    let observation=Object.freeze({testOnly:true,...(livenessBindings ? {stableBindings:livenessBindings} : {})});
    if (f.currentFinite) {
      const journal=path.join(c.root,"TEST-integration-attempts.jsonl");
      const stat=fs.lstatSync(journal,{bigint:true}),bytes=fs.readFileSync(journal);
      const window=finiteRecords.find(row=>Date.parse(row.effectiveFrom)<=Date.now()&&Date.now()<Date.parse(row.expiresAt));
      assert.ok(window);
      observation=Object.freeze({testOnly:true,stableBindings:{
        ...livenessBindings,
        nativeLogicalStateSha256:logical?.logicalStateSha256??null,
        window:{status:"RECORDED_WINDOW_BOUND_METADATA",window,windows:f.currentFinite.records,
          recordSha256:sha256Canonical(window)},
      }});
      finiteObservations.set(observation,{path:journal,bytes,sha256:hash(bytes),
        identity:["dev","ino","size","mtimeNs","ctimeNs","mode","uid","nlink"].map(key=>String(stat[key])).join("|")});
    }
    const signingFile=path.join(current.stateRoot,"pilot-anchor-renewal/record-judge-signing.jsonl");
    const signingRows=fs.existsSync(signingFile)?fs.readFileSync(signingFile,"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
    if(externalOnly&&(f.fault==="BEFORE_FIRST_SIGNATURE"&&signingRows.length===1
      ||f.fault==="BEFORE_SECOND_SIGNATURE"&&signingRows.some(row=>row.type==="SIGNED")))flags.drift=true;
    seen.add(observation);
    return {...(externalOnly?{type:"PRODUCTION_EXTERNAL_TRANSITION_DATA_ONLY"}:{}),config:current,dayState,missing:[...flags.missing,...(!dayState.newDayAllowed?["PILOT_DAY_ALREADY_OWNED"]:[])],observation,
      context:{stageDigest:c.anchor.selectionHash,manifestDigest:c.anchor.manifestDigest,tupleDigest:c.tuple.digest,
        authorityDigest:external,floorDigest:external,sourceWindowDigest:c.data.descriptor.descriptorDigest,
        implementationCommit:c.tuple.implementation.commit,protectedContextDigest:f.currentFinite?sha256Canonical(observation.stableBindings):c.contextDigest},
      externalFactsSha256:flags.drift?"0".repeat(64):external,externalIdentitySha256:external,
      transitionFactsSha256:flags.drift?"0".repeat(64):external,transitionIdentitySha256:external,
      associationContinuitySha256:external,associationIdentitySha256:external,
      ...(predecessor ? { workerAdoption: predecessor, associationSuccessorContinuitySha256: external } : {}),
      acquisitionLedgerSha256:hash(fs.readFileSync(current.ledgerPath)),nativeLogicalStateSha256:logical?.logicalStateSha256??null,
      providerRecordSha256:external,publicKeySpkiSha256:hash(Buffer.from(publicKeySpki,"base64url")),
      minimumExpiresAt:new Date(flags.expired?0:Date.now()+120000).toISOString()};
  };
  globalThis[symbol]={
    windowZeroSource() {
      assert.equal(c.currentFinite.firstDayOnBootstrap, true);
      return c.currentFinite.records.find(row => row.schemaVersion === 15 && row.windowIndex === 0);
    },
    windowZeroPolicy() {
      assert.equal(c.currentFinite.firstDayOnBootstrap, true);
      return path.join(c.root, "C314-TEST-standing-policy.json");
    },
    preclaimGrant(current,now){
      // Metadata-only TEST substitute for the deliberately empty production registry.
      // The original day owner still authenticates finite journal, launch and each START.
      assert.ok(f.currentFinite);assert.equal(current.configSha256,config.configSha256);
      assert.equal(current.ledgerPath,config.ledgerPath);
      const bytes=fs.readFileSync(current.ledgerPath),journal=path.join(c.root,"TEST-integration-attempts.jsonl");
      const accounting=inspectC265FinitePilotAccounting(f.currentFinite.records,bytes,journal);
      assert.equal(accounting.pending,false);
      const window=finiteRecords.find(row=>Date.parse(row.effectiveFrom)<=now.getTime()&&now.getTime()<Date.parse(row.expiresAt));
      assert.ok(window);
      if(c.currentFinite.c341)assert.equal(accounting.programmeStarts,4+(window.windowIndex-1)*4);
      else assert.equal(accounting.programmeStarts%4,c.currentFinite.firstDayOnBootstrap?2:0);
      return {status:"CURRENT_DIAGNOSTIC_ONLY",family:"EXPLICIT_TEST_FINITE_METADATA_NO_AUTHORITY",
        grantId:window.windowId,starts:accounting.sourceStarts+accounting.programmeStarts,executionAuthority:false,lapseWitnessWritten:false};
    },
    async historicalPresence(k1){
      assert.ok(c.currentFinite?.canonicalSecondDay);
      const {inspectK1PresenceSignature}=await import("../freshness-k1-presence.mjs");
      return inspectK1PresenceSignature({receipt:k1.receipt,expectedChallenge:k1.challenge,
        now:new Date(k1.challenge.issuedAt),pinnedKeys:{[K1_TOUCHID_KEY_ID]:k1.publicKeySpki}});
    },
    retainedComparison(value){assert.ok(f.currentFinite);assert.equal(flags.retainedComparison,undefined);flags.retainedComparison=value;},
    collect:()=>collector(),collectExternal:()=>collector(true),origin(value){assert.ok(seen.has(value));},
    finiteJournal(before,after,expected){
      assert.ok(f.currentFinite && seen.has(before) && seen.has(after));
      const prior=finiteObservations.get(before),current=finiteObservations.get(after);
      assertFiniteJournalContinuation(prior,current,expected);
    },
    publishTestSuccessor(request) {
      assert.ok(predecessor && request && !flags.workerPublication);
      const cycles = path.join(config.stateRoot, RENEWAL_JOURNAL_DIRECTORY, "cycle-days"), civilDate = civilDateOf(new Date());
      const progress = JSON.parse(fs.readFileSync(path.join(cycles, civilDate + ".step-3-REGISTER_ANCHOR.json"), "utf8"));
      assert.deepEqual(progress.evidence.workerHandoff, request);
      assert.equal(hash(fs.readFileSync(path.join(cycles, civilDate + ".k1-attempt.json"))), request.presenceAttemptSha256);
      flags.workerPublication = (async () => {
        const adoptedAt = new Date().toISOString();
        const signed = await signCatalogEnvelope({ schemaVersion: 2, type: "pilot-worker-expected-adoption",
          successorOf: { predecessorPacketSha256: request.predecessorPacketSha256, presenceAttemptSha256: request.presenceAttemptSha256 },
          adoptedAt, expiresAt: request.expiresAt,
          expected: { runtimeVersion: { id: "7dd45935-210a-4aaf-ae72-c756719f1e47", tag: "TEST successor", timestamp: adoptedAt },
            recordControl: request.recordControl } },
        { keyId: testAdoptionKeyId, privateKeyPkcs8: adoptionSigner.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url") });
        const temporary = adoptionPath + ".test-staged";
        fs.writeFileSync(temporary, JSON.stringify(signed), { flag: "wx", mode: 0o600 });
        fs.renameSync(temporary, adoptionPath);
      })();
    },
    // Explicit TEST external adoption/Worker edge only. The local tuple is read by the
    // unchanged native selected-context reader; the owner's expected tuple is separately replayed.
    async collectAssociation(){
      const next=await collector(true),descriptor=JSON.parse(fs.readFileSync(c.anchor.descriptorFile));
      const {inspectPilotReadonlySelectedContext}=await import("../freshness-pilot-readonly-selected-context.mjs");
      const env=descriptor.watcherEnvironment;
      const local=await inspectPilotReadonlySelectedContext({stateRoot:config.stateRoot,nativeRuntimeRoot:c.anchor.nativeTestVerifier.root,
        watcherRuntimePackageRootHash:f.packaged.runtimeRootHash,
        officialHostTrustPolicy:{trustStorePath:env.CATALOG_OFFICIAL_HOST_TRUST_STORE_PATH,expectedTrustStoreHash:env.CATALOG_OFFICIAL_HOST_TRUST_STORE_SHA256},
        watcherTransportTrustPolicy:{trustStorePath:env.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_PATH,expectedTrustStoreHash:env.CATALOG_WATCHER_TRANSPORT_TRUST_STORE_SHA256}});
      const tuple=Object.fromEntries(["releaseId","bundleCanonicalHash","manifestBytesHash","planCanonicalHash","controlContractHash","enforcementBundleHash"]
        .map(key=>[key,local.registration[key]]));
      if(f.fault==="ASSOCIATION_WRONG_WORKER")tuple.manifestBytesHash="f".repeat(64);
      if(f.fault==="ASSOCIATION_CONTEXT_DRIFT")next.associationContinuitySha256="0".repeat(64);
      if(f.fault==="ASSOCIATION_EXPIRED")next.minimumExpiresAt=new Date(0).toISOString();
      if (predecessor) {
        await flags.workerPublication;
        const bytes = fs.readFileSync(adoptionPath), packet = JSON.parse(bytes);
        const pinnedKeys = { [testAdoptionKeyId]: adoptionSigner.publicKey.export({ type: "spki", format: "der" }).toString("base64url") };
        assert.equal((await verifyCatalogEnvelopeSignature(packet, { pinnedKeys })).valid, true);
        assert.deepEqual(packet.expected.recordControl, tuple);
        const packetSha256 = hash(bytes);
        next.associationContinuitySha256 = hash(canonicalCatalogJson(packet.expected.runtimeVersion));
        return { ...next, registeredNativeContext: local.registration, adoptedWorkerRecordControl: tuple,
          adoptionPacketSha256: packetSha256, workerAdoption: { ...packet, packetSha256 } };
      }
      return {...next,registeredNativeContext:local.registration,adoptedWorkerRecordControl:tuple,adoptionPacketSha256:external};
    },
    // Declared TEST time fault only; production Date.now and native private-key crypto are not replaced there.
    custodyNow(index,until,receiptUntil){if(f.fault==="RECEIPT_WINDOW_EXPIRY")return receiptUntil;return f.fault==="FIRST_KEY_EXPIRY"&&index===0||f.fault==="SECOND_KEY_EXPIRY"&&index===1?until:Date.now();},
    sign(...args){flags.cryptoCalls++;return crypto.sign(...args);},
    afterPreparationSnapshot(){if(f.fault==="AFTER_PREPARATION_SNAPSHOT")flags.drift=true;},
    afterLauncherImport(){if(f.fault==="AFTER_LAUNCH_IMPORT")flags.expired=true;},
    afterRetentionSnapshot(){if(f.fault==="AFTER_RETENTION_SNAPSHOT")flags.drift=true;},
    spawn(...args){
      flags.spawns++;const child=spawn(...args),send=child.send;
      if(f.currentFinite){
        const diagnostic=path.join(c.root,"c291-full-child.stderr.log");
        fs.writeFileSync(diagnostic,"",{flag:"wx",mode:0o600});
        child.stderr.on("data",bytes=>fs.appendFileSync(diagnostic,bytes));
        child.on("message",message=>{
          if(message?.type==="K1_ORIGINAL_FULL_OBSERVATION_PRODUCTION")
            fs.writeFileSync(path.join(c.root,"c291-private-full-terminal.json"),JSON.stringify(message),{flag:"wx",mode:0o600});
        });
      }
      child.send=function(message,...rest){if(message?.type==="K1_ORIGINAL_FULL_RETENTION_OBSERVED_PRODUCTION")flags.acks++;return send.call(this,message,...rest);};
      return child;
    },
    spawnScoped(exec,args,options){
      flags.spawns++;const child=spawn(exec,["--import",f.bootstrap,...args],{...options,env:{...options.env,
        ...(f.currentFinite?{C285_FINITE_FULL_DESCRIPTOR:f.scopedTransportDescriptor}:{} )}}),send=child.send;
      const diagnostic=path.join(c.root,"c217-scoped-child.stderr.log");fs.writeFileSync(diagnostic,"",{flag:"wx",mode:0o600});
      child.stderr.on("data",bytes=>fs.appendFileSync(diagnostic,bytes));
      let frameIndex=0;child.on("message",message=>{
        if(["K1_ORIGINAL_SCOPED_NATIVE_CHILD_PRODUCTION","K1_ORIGINAL_SCOPED_RETENTION_PAUSE_PRODUCTION","K1_ORIGINAL_SCOPED_OBSERVATION_PRODUCTION"].includes(message?.type)&&frameIndex<4)
          fs.writeFileSync(path.join(c.root,"c217-scoped-private-frame-"+(frameIndex++)+".json"),JSON.stringify(message),{flag:"wx",mode:0o600});
      });
      child.send=function(message,...rest){
        if(message?.type==="K1_ORIGINAL_SCOPED_RETENTION_OBSERVED_PRODUCTION")flags.scopedAcks=(flags.scopedAcks??0)+1;
        return send.call(this,message,...rest);
      };return child;
    },
    async runScoped(_root,options){
      const helper=await import("./c217-scoped-test-authority.mjs");
      try { return await helper.runC217SingleAuthorityScopedTest(f,options); }
      catch(error){console.error("C289_SCOPED_BRIDGE_EXCEPTION "+JSON.stringify({code:error.code,message:error.message,stack:error.stack}));throw error;}
    },
    async load(value){
      assert.equal(value.environmentModule,path.join(ROOT,"scripts/freshness-pilot-environment.mjs"));
      assert.equal(value.environmentModuleSha256,hash(fs.readFileSync(value.environmentModule)));
      return {module:await import(pathToFileURL(path.join(f.graph,"freshness-pilot-environment.mjs")).href)};
    },
    fetchLiveness(url, init) {
      assert.ok(liveness);
      return liveness.fetch(url, init);
    },
    async dispatch(token){
      flags.token=token;flags.dispatches++;
      const request=day.readProductionK1PresenceDispatch(token);
      const receipt=await signCatalogEnvelope(JSON.parse(request.canonicalChallengeBytes),{keyId:K1_TOUCHID_KEY_ID,privateKeyPkcs8});
      if(f.fault==="AFTER_PRESENCE_CONTEXT")flags.drift=true;
      return {receiptBytes:canonicalCatalogJson(receipt),publicKeySpki,providerRecordSha256:external,nativeReaped:true};
    },
  };
  for(const fake of [{},Object.freeze({domain:"ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1"})]){
    assert.throws(()=>day.assertPilotK1OriginalFullProductionLaunch(fake));
    await assert.rejects(()=>day.revalidatePilotK1OriginalFullProductionLaunch(fake));
    assert.throws(()=>day.assertPilotK1OriginalFullProductionRetentionAck(fake));
    assert.throws(()=>day.assertPilotK1OriginalFullLaunch(fake));
  }
  if(f.fault==="SCOPED_OBSERVATION"){
      const helper=await import("./c217-scoped-test-authority.mjs");
      if(retainedDay){f.c217=retainedDay.authority;f.c217=await helper.renewC217RetainedTestAuthority(f);}
      else f.c217=await helper.prepareC217SingleAuthorityTestData(c);
      liveness = await prepareTestLiveness(c.root, f.c217.policyFile);
  }
  const workflow=f.fault==="SCOPED_OBSERVATION"?day.runProductionK1ObservedScopedDayWorkflow:
    f.fault.startsWith("ASSOCIATION_")?day.runProductionK1AssociatedDayWorkflow:day.runProductionK1DayWorkflow;
  const before=fs.readFileSync(config.ledgerPath);
  const referenceRootsBefore=fs.readdirSync(path.dirname(c.root)).filter(name=>name.startsWith("original-registration-reference-")).sort();
  flags.missing=["PRODUCTION_PROVIDER_INCOMPLETE"];
  assert.equal((await workflow(path.dirname(c.anchor.configFile))).canonicalClaimCreated,false);
  assert.equal(flags.dispatches,0);assert.deepEqual(fs.readFileSync(config.ledgerPath),before);
  flags.missing=[];
  if(f.entry){
    const root=path.dirname(c.anchor.configFile),wake=f.entry!=="DAILY",lost=f.entry==="WAKE_LOST_ACK";
    const command=await import(pathToFileURL(path.join(f.graph,wake?"freshness-pilot-wake.mjs":"freshness-pilot-daily-cycle.mjs")).href);
    const invoke=()=>wake?command.runPilotWakeCommand(root):command.runPilotDailyCycleCommand({root});
    const result=await invoke(),receipt=wake?result.cycleReceipt:result;
    fs.writeFileSync(path.join(c.root,"c219-private-entry-result.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
    assert.ok(receipt,JSON.stringify({stoppedAt:result.stoppedAt}));
    assert.equal(receipt.type,"scoped-pilot-daily-cycle-receipt");assert.equal(receipt.code,78);assert.equal(receipt.counted,false);
    assert.deepEqual(receipt.completedSteps,["LEDGER_PREFIX","RENEW_ANCHOR","REGISTER_ANCHOR","SCOPED_RUN","ACCEPTANCE"]);
    assert.deepEqual(receipt.verdict.failures,lost?["e1","e4","e7"]:["e7"]);
    assert.equal(receipt.runReceipt.reportAssociation.status,lost?"HOLD":"MATCHED");
    assert.equal(receipt.runReceipt.compilation.accounting.recordDenominator,341);assert.equal(receipt.runReceipt.occurrence.status,lost?"REPORT_PENDING":"COMPLETED");
    assert.equal(flags.dispatches,1);assert.equal(flags.spawns,2);assert.equal(flags.acks,1);assert.equal(flags.scopedAcks,1);assert.equal(flags.cryptoCalls,2);
    assert.equal(day.readPilotDayState(config).state,"REVIEW_REQUIRED");assert.throws(()=>day.readProductionK1PresenceDispatch(flags.token));
    const after=fs.readFileSync(config.ledgerPath);assert.deepEqual(after.subarray(0,before.length),before);
    assert.equal(after.subarray(before.length).toString().trim().split("\n").length,4);
    const again=await invoke();assert.equal(again.stoppedAt,"PILOT_DAY_REVIEW_REQUIRED");assert.equal(again.counted,false);
    assert.equal(flags.dispatches,1);assert.equal(flags.spawns,2);assert.equal(flags.cryptoCalls,2);assert.deepEqual(fs.readFileSync(config.ledgerPath),after);
    let operations=null;
    if(lost){
      assert.equal(f.c219TransportCounts.reports,1);assert.equal(f.c219TransportCounts.lostAcknowledgments,1);
      const statusReadsBefore=f.c219TransportCounts.statusReads;
      const recovered=await f.c219Reconcile();assert.equal(recovered.code,0);assert.equal(recovered.occurrence,null);
      assert.equal(recovered.reconciliation.length,1);assert.equal(recovered.reconciliation[0].status,"COMPLETED");
      assert.equal(f.c219TransportCounts.reports,1);assert.ok(f.c219TransportCounts.statusReads>=1);
      if(c.currentFinite?.c341)assert.equal(f.c219TransportCounts.statusReads-statusReadsBefore,1);
      const {outboxStatus,copyTask,wakeOutbox,manualResend}=await import("../freshness-notification-outbox.mjs");
      const outbox=f.c217.maintenanceRoot,first=outboxStatus(outbox);assert.equal(first.messages.length,1);
      const task=first.messages[0];assert.ok(copyTask(outbox,task.id).includes(receipt.runReceipt.occurrence.occurrence));
      const sends=[],reconciliations=[],transport={mode:"SYNTHETIC",async send(input){sends.push(structuredClone(input));return {kind:sends.length===1?"TRANSIENT":"UNKNOWN"};},
        async reconcile(input){reconciliations.push(structuredClone(input));return {kind:"DELIVERED",providerId:"TEST-C219-ops-provider"};}};
      const own={owner:config.ownerPrincipalId,epoch:config.ownerEpoch,now:new Date().toISOString(),online:true,transport};
      assert.equal((await wakeOutbox(outbox,own)).status,"RETRY");
      const action={owner:own.owner,epoch:own.epoch,now:own.now,id:task.id,actionKey:"TEST-C219-manual-retry"};
      assert.equal(manualResend(outbox,action).deduplicated,false);assert.equal(manualResend(outbox,action).deduplicated,true);
      // Explicit synthetic queue clock input exercises retries; it is not an observation of future time.
      const retryAt=outboxStatus(outbox).messages[0].nextAt;
      assert.equal((await wakeOutbox(outbox,{...own,now:retryAt})).status,"UNKNOWN");
      assert.throws(()=>manualResend(outbox,{...action,actionKey:"TEST-C219-must-reconcile-unknown"}),/RETRY_FAILED_ONLY_RECONCILE_UNKNOWN/);
      assert.equal((await wakeOutbox(outbox,{...own,now:retryAt,reconcileId:task.id})).status,"DELIVERED");
      assert.deepEqual(sends[0],sends[1]);assert.equal(sends[0].idempotencyKey,task.id);assert.equal(reconciliations.length,1);
      const settled=outboxStatus(outbox);assert.equal(settled.messages.length,1);assert.equal(settled.messages[0].attempts,2);assert.equal(settled.messages[0].provider.synthetic,true);
      const {monitorScopedOccurrences}=await import("../../worker/src/routes/catalogControlScopedOccurrence.js");
      const monitored=await monitorScopedOccurrences(f.c217Pipeline.env,{now:new Date()});assert.equal(monitored.ok,true);assert.equal(monitored.checked,true);
      assert.equal(monitored.observations.length,1);assert.equal(monitored.observations[0].missing,false);
      assert.equal(day.readPilotDayState(config).state,"REVIEW_REQUIRED");assert.deepEqual(fs.readFileSync(config.ledgerPath),after);
      assert.equal(flags.spawns,2);assert.equal(flags.cryptoCalls,2);
      operations={reportPosts:1,lostAcknowledgments:1,statusOnlyReconciled:true,nativeReplay:0,manualRetryDeduplicated:true,
        sameSendIdentity:true,syntheticSends:sends.length,syntheticStatusReconciliations:reconciliations.length,outboxMessages:1,outboxStatus:"DELIVERED",
        monitorClock:f.currentFinite?"EXPLICIT_TEST_PROCESS_CLOCK":"ACTUAL_PROCESS_CLOCK",monitorCompletedReportNotMissing:true,canonicalDayNotRewritten:true,syntheticRetryClock:"QUEUE_INPUT_NOT_OBSERVED_FUTURE",realEmailCalls:0};
    }
    if(!lost){
      const {monitorScopedOccurrences}=await import("../../worker/src/routes/catalogControlScopedOccurrence.js");
      const monitored=await monitorScopedOccurrences(f.c217Pipeline.env,{now:new Date()});
      assert.equal(monitored.checked,true);assert.equal(monitored.observations.length,1);assert.equal(monitored.observations[0].missing,false);
      const status=await f.c217Pipeline.status();assert.ok(status.report);assert.equal(status.incident,null);
      const {evaluateCountedCycle}=await import("../freshness-cycle-acceptance.mjs");
      const allocation=JSON.parse(fs.readFileSync(c.anchor.descriptorFile)).acceptance;
      const verdict=evaluateCountedCycle({receipt:receipt.runReceipt,allocation,ledgerPath:config.ledgerPath,
        ledgerPrefixSha256:hash(before),anchorReceipt:receipt.anchorReceipt,asOf:new Date(),
        workerStatus:{reportStatus:"COMPLETED",acceptedReports:1,incident:false},tick:{observed:monitored.checked}});
      assert.deepEqual(verdict.failures,[]);assert.equal(verdict.counted,true);
      fs.writeFileSync(path.join(c.root,"C294-TEST-only-observed-acceptance.json"),JSON.stringify({
        qualification:"OFFLINE_TEST_VERDICT_NO_REAL_CYCLE_CREDIT",verdict,workerStatus:status,monitor:monitored,actualCycles:0,actualDays:0}),{flag:"wx",mode:0o600});
      assert.equal(day.readPilotDayState(config).state,"REVIEW_REQUIRED");
      operations={separateObservedTestAcceptance:true,originalProvisionalReceiptUnchanged:true,monitorCompletedReportNotMissing:true,actualCycles:0};
    }
    if(retainedDay){
      const reports=f.c217Pipeline.snapshot().reports,dayIndex=retainedDay.dayIndex??2;
      assert.equal(reports.length,dayIndex);assert.equal(f.c217.authorityEpoch,dayIndex);
      assert.equal(JSON.stringify(reports.filter(row=>retainedDay.priorReports.some(prior=>prior.occurrence===row.occurrence))),JSON.stringify(retainedDay.priorReports));
      assert.equal(f.c217Pipeline.durableReopen().reports,dayIndex);
      assert.equal(fs.readFileSync(config.ledgerPath,"utf8").trim().split("\n").length,opening+dayIndex*4);
      console.log("C294_COLD_ENTRY_RETAINED_RECOVERY "+JSON.stringify({entry:f.entry,retainedWorkerReports:dayIndex,authorityEpoch:dayIndex,copiedLedgerClosing:opening+dayIndex*4,actualCycles:0}));
    }
    fs.writeFileSync(path.join(c.root,"C294-operations-result.json"),JSON.stringify({entry:f.entry,operations,counted:false,actualCycles:0,actualDays:0}),{flag:"wx",mode:0o600});
    console.log("C215_CONNECTED_OFFLINE_RESULT "+JSON.stringify({package:"C219",fault:f.fault,entry:f.entry,stoppedAt:receipt.stoppedAt,
      completedSteps:receipt.completedSteps,provisionalFailures:receipt.verdict.failures,workerReport:receipt.runReceipt.reportAssociation.status,operations,
      ownerClosed:true,repeatedDispatches:0,childSpawns:flags.spawns,retentionAcks:flags.acks,scopedAcks:flags.scopedAcks,actualTestCryptoCalls:flags.cryptoCalls,
      originalPackageRootHash:f.packaged.runtimeRootHash,observationProtocolHash:f.packaged.observationProtocolHash,
      sourceSubstitutions:f.substitutions,actualNetworkCalls:0,executionAuthority:false,counted:false}));return;
  }
  const result=await workflow(path.dirname(c.anchor.configFile));
  fs.writeFileSync(path.join(c.root,"c215-private-result.json"),JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
  if(f.fault==="SCOPED_OBSERVATION"){
    assert.equal(result.canonicalClaimCreated,true);assert.equal(result.privateOwnerClosed,true);
    assert.equal(result.stoppedAt,null,JSON.stringify({stoppedAt:result.stoppedAt,detail:result.dayOutcome?.detail}));
    assert.deepEqual(result.dayOutcome.completedSteps,["LEDGER_PREFIX","RENEW_ANCHOR","REGISTER_ANCHOR","SCOPED_RUN","ACCEPTANCE"]);
    assert.deepEqual(result.dayOutcome.verdict.failures,["e7"]);
    assert.equal(result.dayOutcome.runReceipt.reportAssociation.status,"MATCHED");
    assert.equal(result.dayOutcome.runReceipt.code,0,JSON.stringify({code:result.dayOutcome.runReceipt.code,association:result.dayOutcome.runReceipt.reportAssociation}));
    assert.equal(result.dayOutcome.runReceipt.occurrence.status,"COMPLETED");
    assert.equal(flags.spawns,2);assert.equal(flags.acks,1);assert.equal(flags.scopedAcks,1);assert.equal(flags.cryptoCalls,2);
    assert.equal(fs.readFileSync(config.ledgerPath).subarray(before.length).toString().trim().split("\n").length,4);
    assert.equal(f.c217.executionEqualsAdmission,true);assert.equal(result.counted,false);
    if (predecessor) {
      assert.ok(flags.workerPublication);
      assert.equal(result.dayOutcome.workerAssociation.adoptionPacketSha256, hash(fs.readFileSync(adoptionPath)));
    }
  }else if(f.fault.startsWith("ASSOCIATION_")){
    const matched=f.fault==="ASSOCIATION_MATCH",association=result.dayOutcome.workerAssociation;
    assert.equal(result.canonicalClaimCreated,true);assert.equal(result.privateOwnerClosed,true);
    assert.deepEqual(result.dayOutcome.completedSteps,["LEDGER_PREFIX","RENEW_ANCHOR","REGISTER_ANCHOR"]);
    assert.equal(result.stoppedAt,matched?"SCOPED_OBSERVED_TRANSITION_MODEL_REQUIRED":"LOCAL_REGISTERED_WORKER_ASSOCIATION_REQUIRED",JSON.stringify(result));
    assert.equal(association.status,matched?"MATCHED":"HOLD");
    if(matched){assert.equal(association.nativeRegistrationIndependentlyCompared,true);assert.match(association.recordControl.manifestBytesHash,/^[a-f0-9]{64}$/);}
    else assert.equal(association.reason,f.fault==="ASSOCIATION_WRONG_WORKER"?"INDEPENDENT_EXACT_WORKER_ASSOCIATION_UNAVAILABLE":
      f.fault==="ASSOCIATION_CONTEXT_DRIFT"?"DAY_K1_WORKER_ASSOCIATION_CONTEXT_CHANGED":"DAY_K1_PRODUCTION_CONTEXT_CHANGED");
    assert.equal(day.readPilotDayState(config).state,"REVIEW_REQUIRED");
    assert.equal(flags.spawns,1);assert.equal(flags.acks,1);assert.equal(flags.cryptoCalls,2);
    assert.equal(fs.existsSync(path.join(config.stateRoot,".run-lock")),false);
    assert.equal(association.executionAuthority,false);assert.equal(association.counted,false);
    const after=fs.readFileSync(config.ledgerPath);assert.deepEqual(after.subarray(0,before.length),before);
    assert.equal(after.subarray(before.length).toString().trim().split("\n").length,2);
  }else if(f.fault==="NONE"){
    assert.equal(flags.spawns,1);assert.equal(flags.acks,1);assert.equal(flags.cryptoCalls,2);
    assert.equal(result.stoppedAt,"LOCAL_REGISTERED_WORKER_ASSOCIATION_REQUIRED",JSON.stringify(result));
    assert.equal(result.privateOwnerClosed,true);
    assert.deepEqual(result.dayOutcome.completedSteps,["LEDGER_PREFIX","RENEW_ANCHOR","REGISTER_ANCHOR"]);
    const state=day.readPilotDayState(config);assert.equal(state.state,"REVIEW_REQUIRED");
    const journal=path.join(config.stateRoot,"pilot-anchor-renewal");
    assert.equal(fs.readdirSync(path.join(journal,"record-signing-reservations")).length,2);
    const rows=fs.readFileSync(path.join(journal,"record-judge-signing.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(rows.map(row=>row.type),["SIGNING_REQUESTED","SIGNED","SIGNING_REQUESTED","SIGNED"]);
    assert.equal(new Set(rows.map(row=>row.recordId)).size,2);
    assert.ok(fs.existsSync(path.join(result.evidenceRoot,"original-full-production-registration-execution.json")));
    assert.equal(fs.existsSync(path.join(config.stateRoot,".run-lock")),false);
    const after=fs.readFileSync(config.ledgerPath);assert.deepEqual(after.subarray(0,before.length),before);
    assert.equal(after.subarray(before.length).toString().trim().split("\n").length,2);
  } else if(["FIRST_KEY_EXPIRY","SECOND_KEY_EXPIRY","RECEIPT_WINDOW_EXPIRY"].includes(f.fault)) {
    assert.equal(result.canonicalClaimCreated,true);assert.equal(result.privateOwnerClosed,true);
    assert.equal(result.stoppedAt,f.fault==="RECEIPT_WINDOW_EXPIRY"?"RECORD_JUDGE_TIME_INVALID":"RECORD_JUDGE_KEY_NOT_LIVE",JSON.stringify(result));
    const second=f.fault==="SECOND_KEY_EXPIRY";assert.equal(flags.cryptoCalls,second?1:0);
    const journal=path.join(config.stateRoot,"pilot-anchor-renewal");
    const rows=fs.readFileSync(path.join(journal,"record-judge-signing.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(rows.map(row=>row.type),second?["SIGNING_REQUESTED","SIGNED","SIGNING_REQUESTED"]:["SIGNING_REQUESTED"]);
    assert.equal(fs.readdirSync(path.join(journal,"record-signing-reservations")).length,second?2:1);
    assert.equal(fs.existsSync(path.join(result.evidenceRoot,"original-full-production-registration-request.json")),false);
  } else if(f.fault==="REGISTRATION_IPC_MISSING") {
    assert.equal(result.privateOwnerClosed,true);assert.equal(flags.cryptoCalls,2);
    assert.equal(result.dayOutcome.detail,"ORIGINAL_PRODUCTION_REGISTRATION_PROTOCOL_REFUSED",JSON.stringify(result));
    assert.deepEqual(result.dayOutcome.completedSteps,["LEDGER_PREFIX","RENEW_ANCHOR"]);
    const evidence=JSON.parse(fs.readFileSync(path.join(result.evidenceRoot,"original-full-production-registration-execution.json")));
    assert.equal(evidence.status,0);assert.equal(evidence.signal,null);assert.equal(evidence.qualifiedForPromotion,false);
    assert.equal(evidence.protocol.frameCount,0);assert.equal(evidence.protocol.frame,null);
    assert.deepEqual(fs.readdirSync(path.dirname(c.root)).filter(name=>name.startsWith("original-registration-reference-")).sort(),referenceRootsBefore);
    const descriptor=JSON.parse(fs.readFileSync(c.anchor.descriptorFile));
    assert.equal(fs.existsSync(descriptor.anchors.currentDirectory),false);
    assert.ok(fs.existsSync(JSON.parse(fs.readFileSync(path.join(result.evidenceRoot,"original-full-production-registration-request.json"))).releaseDirectory));
  } else if(["BEFORE_FIRST_SIGNATURE","BEFORE_SECOND_SIGNATURE"].includes(f.fault)) {
    assert.equal(result.canonicalClaimCreated,true);assert.equal(result.privateOwnerClosed,true);
    assert.equal(result.stoppedAt,"DAY_K1_PRODUCTION_CONTEXT_CHANGED",JSON.stringify(result));
    assert.deepEqual(result.dayOutcome.completedSteps,["LEDGER_PREFIX"]);
    const journal=path.join(config.stateRoot,"pilot-anchor-renewal");
    const rows=fs.readFileSync(path.join(journal,"record-judge-signing.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
    assert.deepEqual(rows.map(row=>row.type),f.fault==="BEFORE_FIRST_SIGNATURE"?["SIGNING_REQUESTED"]:["SIGNING_REQUESTED","SIGNED"]);
    assert.equal(fs.readdirSync(path.join(journal,"record-signing-reservations")).length,1);
    assert.equal(fs.existsSync(path.join(result.evidenceRoot,"original-full-production-registration-request.json")),false);
    const after=fs.readFileSync(config.ledgerPath);assert.deepEqual(after.subarray(0,before.length),before);
    assert.equal(after.subarray(before.length).toString().trim().split("\n").length,2);
  } else {
    assert.equal(result.canonicalClaimCreated,false);assert.deepEqual(fs.readFileSync(config.ledgerPath),before);
  }
  assert.equal(flags.dispatches,1);
  assert.throws(()=>day.readProductionK1PresenceDispatch(flags.token));
  const ledger=fs.readFileSync(config.ledgerPath);
  const again=await workflow(path.dirname(c.anchor.configFile));
  assert.equal(again.canonicalClaimCreated,false);assert.equal(flags.dispatches,1);assert.deepEqual(fs.readFileSync(config.ledgerPath),ledger);
  if (liveness) {
    assert.deepEqual(liveness.methods, ["POST", "GET"]);
    const after = liveness.count();
    assert.equal(after, liveness.opening + 1);
    console.log("C311_CANONICAL_TEST_CAPTURE_LIVENESS " + JSON.stringify({
      signedAnchorReadback: true, retainedRows: after, actualNetworkCalls: 0, counted: false,
    }));
    liveness.close();
  }
  if(f.currentFinite?.retainedNative){
    const {runRetainedFullFixture}=await import("./c290-retained-full-fixture.mjs");
    await runRetainedFullFixture(f,flags.retainedComparison);
  }
  if(c.currentFinite?.canonicalSecondDay&&!retainedDay){
    const prior=f.c217Pipeline.snapshot(),database=f.c217Pipeline.databaseReference();
    assert.equal(prior.reports.length,1);assert.equal(f.c217Pipeline.durableReopen().reports,1);
    const archive=path.join(c.root,"C292-first-day-preserved");fs.mkdirSync(archive,{mode:0o700});
    const fixed=["c215-private-result.json","c217-scoped-child.stderr.log","c291-full-child.stderr.log",
      "c291-private-full-terminal.json","C289-canonical-network.jsonl","C289-scoped-transport.json","C289-child-TEST-substitutions.json"];
    for(const name of fs.readdirSync(c.root))if(fixed.includes(name)||name.startsWith("c217-scoped-private-frame-")
      ||name.startsWith("C289-scoped-TEST-substitutions.json"))fs.renameSync(path.join(c.root,name),path.join(archive,name));
    fs.copyFileSync(f.bootstrap,path.join(archive,"first-day-bootstrap.mjs"),fs.constants.COPYFILE_EXCL);
    const base=Number(JSON.parse(fs.readFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR)).testClockOffsetMs??0);
    const bootstrap=fs.readFileSync(f.bootstrap,"utf8"),token="installExplicitFixtureClock("+base+")";
    assert.equal(bootstrap.split(token).length,2);fs.writeFileSync(f.bootstrap,bootstrap.replace(token,"installExplicitFixtureClock("+(base+86400000)+")"));
    const transport=JSON.parse(fs.readFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR));
    fs.copyFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR,path.join(archive,"first-day-transport.json"),fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR,JSON.stringify({...transport,testClockOffsetMs:base+86400000}));
    if (c.currentFinite.c341) {
      const next=path.join(c.root,"C341-cold-retained-next-date.json");
      fs.writeFileSync(next,JSON.stringify({...f,entry:"WAKE_LOST_ACK",testClockOffsetMs:base+86400000,
        coldContinuation:{database,authority:f.c217,priorReports:prior.reports,dayIndex:2}}),{flag:"wx",mode:0o600});
      const child=spawnSync(process.execPath,["--import",fileURLToPath(new URL("./c289-root-authority-preload.mjs",import.meta.url)),
        fileURLToPath(import.meta.url),next,"--cold-retained"],{cwd:ROOT,env:{...process.env,C289_FINITE_FIXTURE:next},
        encoding:"utf8",timeout:70000,maxBuffer:4*1024*1024});
      fs.writeFileSync(path.join(c.root,"C341-cold-retained-next-date.log"),(child.stdout??"")+(child.stderr??""),{flag:"wx",mode:0o600});
      assert.equal(child.error,undefined);assert.equal(child.status,0,child.stderr);
      console.log("C341_COLD_RETAINED_DATE "+JSON.stringify({ledgerStarts:opening+8,denominator:341,
        retainedReports:2,newProcess:true,authenticatedGetOnlyRecovery:true,counted:false}));
      return;
    }
    const NativeDate=Date;globalThis.Date=class ExplicitRetainedDayDate extends NativeDate{
      constructor(...args){super(...(args.length?args:[NativeDate.now()+86400000]));}static now(){return NativeDate.now()+86400000;}
    };
    const next=path.join(c.root,"C292-second-canonical-fixture.json");fs.writeFileSync(next,JSON.stringify(f),{flag:"wx",mode:0o600});
    await runC215TestDriver(next,{database,authority:f.c217,priorReports:prior.reports});
  }else if(retainedDay){
    const reports=f.c217Pipeline.snapshot().reports;
    const dayIndex=retainedDay.dayIndex??2;
    assert.equal(reports.length,dayIndex);
    assert.equal(JSON.stringify(reports.filter(row=>retainedDay.priorReports.some(prior=>prior.occurrence===row.occurrence))),
      JSON.stringify(retainedDay.priorReports)); // SQLite null prototypes become plain objects across the cold JSON boundary.
    assert.equal(f.c217.authorityEpoch,dayIndex);
    const database=f.c217Pipeline.databaseReference();assert.equal(f.c217Pipeline.durableReopen().reports,dayIndex);
    assert.equal(fs.readFileSync(config.ledgerPath,"utf8").trim().split("\n").length,opening+dayIndex*4);
    console.log((dayIndex===2?"C292_TWO_CANONICAL_TEST_DAYS ":"C293_COLD_CANONICAL_TEST_DAY ")+JSON.stringify({fiveStepsPerDay:true,
      retainedWorkerReports:dayIndex,renewedAuthorityEpoch:dayIndex,copiedLedgerOpening:opening,copiedLedgerClosing:opening+dayIndex*4,
      newActualStarts:0,actualCycles:0,counted:false,freshProcessRecovery:dayIndex===3}));
    if(c.currentFinite.coldRecoveryDay&&dayIndex===2){
      const archive=path.join(c.root,"C293-second-day-preserved");fs.mkdirSync(archive,{mode:0o700});
      for(const name of fs.readdirSync(c.root))if(["c215-private-result.json","c217-scoped-child.stderr.log","c291-full-child.stderr.log",
        "c291-private-full-terminal.json","C289-canonical-network.jsonl","C289-scoped-transport.json","C289-child-TEST-substitutions.json"].includes(name)
        ||name.startsWith("c217-scoped-private-frame-")||name.startsWith("C289-scoped-TEST-substitutions.json"))
        fs.renameSync(path.join(c.root,name),path.join(archive,name));
      const transport=JSON.parse(fs.readFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR)),nextOffset=transport.testClockOffsetMs+86400000;
      fs.copyFileSync(f.bootstrap,path.join(archive,"second-day-bootstrap.mjs"),fs.constants.COPYFILE_EXCL);
      const bootstrap=fs.readFileSync(f.bootstrap,"utf8"),token="installExplicitFixtureClock("+transport.testClockOffsetMs+")";
      assert.equal(bootstrap.split(token).length,2);fs.writeFileSync(f.bootstrap,bootstrap.replace(token,"installExplicitFixtureClock("+nextOffset+")"));
      fs.copyFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR,path.join(archive,"second-day-transport.json"),fs.constants.COPYFILE_EXCL);
      fs.writeFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR,JSON.stringify({...transport,testClockOffsetMs:nextOffset}));
      const next=path.join(c.root,"C293-cold-canonical-fixture.json");
      fs.writeFileSync(next,JSON.stringify({...f,entry:c.currentFinite.coldEntry??null,testClockOffsetMs:nextOffset,coldContinuation:{database,authority:f.c217,priorReports:reports,dayIndex:3}}),{flag:"wx",mode:0o600});
      const child=spawnSync(process.execPath,["--import",fileURLToPath(new URL("./c289-root-authority-preload.mjs",import.meta.url)),
        fileURLToPath(import.meta.url),next,"--cold-retained"],{cwd:ROOT,env:{...process.env,C289_FINITE_FIXTURE:next},encoding:"utf8",timeout:70000,maxBuffer:4*1024*1024});
      fs.writeFileSync(path.join(c.root,"C293-cold-owner.log"),(child.stdout??"")+(child.stderr??""),{flag:"wx",mode:0o600});
      assert.equal(child.error,undefined);assert.equal(child.status,0,child.stderr);
      console.log("C293_COLD_OWNER_CONTINUATION "+JSON.stringify({thirdCanonicalVirtualDay:true,newProcess:true,
        privateHistoryReconstructed:true,authorityEpoch:3,durableReports:3,copiedClosingStarts:1379,actualCycles:0,executionAuthority:false}));
    }
  }
  console.log("C215_CONNECTED_OFFLINE_RESULT "+JSON.stringify({fault:f.fault,stoppedAt:result.stoppedAt,
    compared:result.dayOutcome?.observation?.comparison??null,ownerClosed:true,repeatedDispatches:0,childSpawns:flags.spawns,retentionAcks:flags.acks,actualTestCryptoCalls:flags.cryptoCalls,
    originalPackageRootHash:f.packaged.runtimeRootHash,observationProtocolHash:f.packaged.observationProtocolHash,
    sourceSubstitutions:f.substitutions,actualNetworkCalls:0,executionAuthority:false,counted:false}));
}
if(process.argv[1]===fileURLToPath(import.meta.url))await runC215TestDriver(process.argv[2],
  process.argv[3]==="--cold-retained"?JSON.parse(fs.readFileSync(process.argv[2])).coldContinuation:null);
