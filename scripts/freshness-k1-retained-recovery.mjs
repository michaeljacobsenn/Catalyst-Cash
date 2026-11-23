// Fixed-root historical reconstruction. Replays models in isolated scratch namespaces only;
// no consumed owner, PID, nonce, release, acquisition, signature or delivery is executed again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {canonicalCatalogJson as canonical} from "../shared/catalogEnvelopeSignature.js";
import {readAnchorRenewalConfiguration,civilDateOf} from "./freshness-pilot-anchor-renewal.mjs";
import {readPilotEnvironmentDescriptor} from "./freshness-pilot-environment.mjs";
import {scopedRunConfiguration} from "./freshness-maintenance-bridge.mjs";
import {RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS} from "./acquisition-prospective-window.mjs";
import {a6IssuancePolicyHash,validateA6IssuancePolicy} from "../shared/a6BoundedPilotAuthority.js";
import {validateScopedCaptureLivenessReport,verifyScopedCaptureLiveness} from "../shared/a6ScopedCaptureLiveness.js";
import {inspectHistoricalK1Presence} from "./freshness-k1-presence.mjs";
import {assertOriginalFullPredictionConnection,readOriginalFullComparedModel} from "./freshness-k1-full-prediction-connection.mjs";
import {prepareOriginalHistoricalRegistrationReference,deriveOriginalFullRegistrationReference,
  discardOriginalFullRegistrationReference} from "./freshness-k1-full-native-views.mjs";
import * as model from "./freshness-k1-scoped-native-reference.mjs";
import {verifyOriginalScopedObservedWitnesses} from "./freshness-k1-scoped-witness-inputs.mjs";
import {assertK1OriginalFiniteFullStartSuffix,assertK1OriginalFiniteStart} from "./freshness-k1-full-starts.mjs";
import {inspectOriginalFullHttpsInputTrace,inspectOriginalScopedHttpsInputTrace} from "./freshness-k1-original-full-input-contract.mjs";
import {copyOriginalScopedCumulativeReceipt} from "./freshness-k1-full-artifact-bytes.mjs";
import {inspectPilotReadonlyLogicalState} from "./freshness-pilot-readonly-snapshot.mjs";
const recovered=new WeakMap(),hash=v=>crypto.createHash("sha256").update(v).digest("hex");
const digest=v=>hash(canonical(v)),equal=(a,b)=>canonical(a)===canonical(b);
const fail=()=>{throw new Error("K1_RETAINED_HISTORY_REFUSED");};
const identity=s=>["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(k=>String(s[k])).join("|");
function inputs(){
  const watched=new Map();
  const read=file=>{
    const stat=fs.lstatSync(file,{bigint:true});
    if(!stat.isFile()||stat.isSymbolicLink()||stat.uid!==BigInt(process.getuid())||stat.nlink!==1n
      ||(stat.mode&0o077n)!==0n||stat.size>4*1024*1024||fs.realpathSync(file)!==file)fail();
    const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);let bytes;
    try{if(identity(fs.fstatSync(fd,{bigint:true}))!==identity(stat))fail();bytes=fs.readFileSync(fd);
      if(identity(fs.fstatSync(fd,{bigint:true}))!==identity(stat)||BigInt(bytes.length)!==stat.size)fail();}
    finally{fs.closeSync(fd);}
    const record={identity:identity(stat),sha256:hash(bytes)};
    if(watched.has(file)&&!equal(watched.get(file),record))fail();watched.set(file,record);return bytes;
  };
  return {read,json:file=>JSON.parse(read(file)),verify(){for(const[file,value]of watched){
    if(identity(fs.lstatSync(file,{bigint:true}))!==value.identity||hash(read(file))!==value.sha256)fail();
  }}};
}
function directory(root){
  const s=fs.lstatSync(root);if(typeof root!=="string"||!path.isAbsolute(root)||path.resolve(root)!==root
    ||fs.realpathSync(root)!==root||!s.isDirectory()||s.uid!==process.getuid()||(s.mode&0o777)!==0o700)fail();
}
function inventory(snapshot,root,label,stateRoot){
  const value=snapshot.json(path.join(root,label+"-files.json"));
  if(value.type!=="ORIGINAL_HISTORICAL_WITNESS_NAMESPACE_DATA"||value.stateRoot!==stateRoot
    ||!Array.isArray(value.files)||value.files.length>20000||new Map(value.files).size!==value.files.length)fail();
  return value.files;
}
function sources(sql){const t=sql.tables.find(t=>t.name==="sources");return t.rows.map(([,cells])=>{
  const row=Object.fromEntries(t.columns.map((c,i)=>[c.name,cells[i][0]==="text"?Buffer.from(cells[i][1],"hex").toString("utf8"):null]));
  const source=JSON.parse(row.registry_json);if(source.urls.length!==1)fail();return {sourceId:row.source_id,url:source.urls[0].url};
});}
function prefix(bytes,lines){
  if(!Number.isSafeInteger(lines)||lines<0)fail();let offset=0;
  for(let i=0;i<lines;i++){offset=bytes.indexOf(10,offset);if(offset<0)fail();offset++;}
  return bytes.subarray(0,offset);
}
function preclaimFiles(binding,claim,before,state){
  const base=binding.files;
  if(!Array.isArray(base)||digest([...base].sort(([a],[b])=>a<b?-1:a>b?1:0))!==claim.k1.ownedContext.managedFileInventorySha256)fail();
  const initial=new Map(base),after=new Map(before),journal=path.join(state,"pilot-anchor-renewal"),day=claim.civilDate;
  if(initial.size!==base.length||after.size!==before.length)fail();
  const additions=new Set([journal,...["cycle-days","anchor-days","k1-nonces","capture-proofs"].map(n=>path.join(journal,n)),
    path.join(journal,"cycle-days",day+".k1-attempt.json"),path.join(journal,"cycle-days",day+".claim.json"),
    path.join(journal,"cycle-days",day+".step-1-LEDGER_PREFIX.json"),path.join(journal,"anchor-days",day+".claim.json"),
    path.join(journal,"k1-nonces",claim.k1.challenge.nonce+".json")]);
  const touched=new Set([state,journal,path.join(journal,"cycle-days"),path.join(journal,"anchor-days"),path.join(journal,"k1-nonces")]);
  for(const[name,prior]of initial){
    const actual=after.get(name);if(!actual||prior.kind!==actual.kind)fail();
    if(prior.kind==="file"&&!equal(prior,actual)||prior.kind==="directory"&&
      !equal(touched.has(name)?prior.identity.slice(0,4):prior.identity,touched.has(name)?actual.identity.slice(0,4):actual.identity))fail();
  }
  for(const[name,entry]of after)if(!initial.has(name)){
    if(!additions.has(name)||!name.startsWith(journal+path.sep)&&name!==journal
      ||entry.identity[2]!==String(process.getuid())||(Number(entry.identity[3])&0o777)!==(entry.kind==="directory"?0o700:0o600))fail();
  }
}
function scopedStarts(bytes,opening,terminal,window,urls,ledgerPath){
  const before=prefix(bytes,opening),after=prefix(bytes,opening+2),result=[];
  const bindings=terminal.trace.find(r=>r.method==="writeArtifact"&&r.arguments?.[1]==="bounded-dispatch-bindings.json")?.arguments[2];
  let offset=before.length;
  for(const line of after.subarray(before.length).toString("utf8").trimEnd().split("\n")){
    const row=JSON.parse(line),matches=bindings.map(b=>({binding:b.binding,d:b.binding?.dispatches?.[0]}))
      .filter(b=>b.d?.offset===offset&&b.d?.recordHash===hash(Buffer.from(line+"\n")));
    if(matches.length!==1)fail();const{binding,d}=matches[0],source=urls.find(u=>u.sourceId===binding.sourceId);
    if(!source||binding.dispatches.length!==1||d.ledgerPath!==ledgerPath)fail();
    const receipt=copyOriginalScopedCumulativeReceipt({ledgerPath:d.ledgerPath,offset:d.offset,recordHash:d.recordHash,request:d.request},
      {attemptId:terminal.attempt.attemptId,sourceId:source.sourceId,url:source.url});
    assertK1OriginalFiniteStart(row,{recordedWindow:window,phase:"scoped",initialUrl:source.url});
    if(row.transport!=="watcher-pinned-https:"+hash(JSON.stringify(receipt.request))||row.at<terminal.attempt.startedAt||row.at>terminal.completedAt)fail();
    offset+=Buffer.byteLength(line+"\n");result.push(row);
  }
  if(offset!==after.length||result.length!==2)fail();return result;
}

// Supplies only a historical SQL seed to an independently authenticated daily owner.
// The initial anchor changes no record registration and has no SCOPED or daily claim.
async function recoverWindowZeroBootstrap(config, descriptor, ledger, snapshot, evidence, window, policyFile, allowUnconfirmed = false) {
  directory(evidence);
  const policy = validateA6IssuancePolicy(snapshot.json(policyFile));
  if (policy.stateRoot !== config.stateRoot || policy.appSnapshotCommit !== config.appSnapshotCommit
    || policy.runtimeRootHash !== descriptor.runtime.rootHash || policy.releaseBinding !== descriptor.governedRelease.binding
    || !window || window.windowIndex !== 0 || digest(window) !== digest(policy.allocation.acquisitionWindow)) fail();
  const claimBytes = snapshot.read(path.join(evidence,"anchor.intent.json")), claim = JSON.parse(claimBytes);
  const capture = snapshot.json(path.join(evidence,"anchor.outcome.json"));
  const signed = snapshot.json(path.join(evidence,"anchor.signing.outcome.json"));
  const report = validateScopedCaptureLivenessReport(snapshot.json(path.join(evidence,"anchor.liveness.report.json")));
  const outcomeFile = path.join(evidence,"anchor.liveness.outcome.json");
  const outcomeExists = Boolean(fs.lstatSync(outcomeFile,{throwIfNoEntry:false}));
  if (!outcomeExists && !allowUnconfirmed) fail();
  const {receipt: confirmation, ...reportOutcome} = outcomeExists ? snapshot.json(outcomeFile) : {};
  const data = snapshot.read(path.join(evidence,"anchor.comparison-inputs.json"));
  const {comparisonInputs: input} = JSON.parse(data);
  const {result: child} = snapshot.json(path.join(evidence,"anchor.raw-child.json")), terminal = child.fullFrame;
  const {attemptId, completedAt} = capture, request = claim.request;
  if (claim.type !== "window-zero-anchor-intent" || capture.type !== "window-zero-anchor-outcome"
    || capture.claimSha256 !== hash(claimBytes) || claim.windowRecordSha256 !== digest(window)
    || claim.approvalReceiptSha256 !== window.approvalReceiptSha256 || claim.ledgerSha256 !== capture.openingLedgerSha256
    || request.openingStarts !== capture.openingStarts || request.stateRoot !== config.stateRoot || request.ledgerPath !== config.ledgerPath
    || request.runtimeRoot !== descriptor.runtime.root || request.runtimeRootHash !== descriptor.runtime.rootHash
    || signed.type !== "window-zero-signed-anchor-outcome" || signed.attemptId !== attemptId
    || report.outcome !== "SUCCEEDED" || report.attemptId !== attemptId || report.completedAt !== signed.receipt.generatedAt
    || report.completedAt < completedAt || report.completedAt >= window.expiresAt
    || signed.receipt.stateRoot !== config.stateRoot || signed.receipt.appSnapshotCommit !== config.appSnapshotCommit
    || signed.receipt.bindingCount !== 2 || signed.receipt.readerAccepted !== true
    || hash(data) !== capture.inputsSha256 || signed.captureInputsSha256 !== capture.inputsSha256
    || report.policyHash !== await a6IssuancePolicyHash(policy)
    || child.status !== 4 || child.signal !== null || child.fullFrameCount !== 1 || child.fullPauseCount !== 1
    || terminal.pid !== child.pid || terminal.ppid !== claim.parentPid || terminal.nonce !== request.nonce
    || terminal.diagnosticError !== null || terminal.ledgerClosed !== true || terminal.released !== true
    || terminal.retentionAcknowledgments !== 1 || terminal.attempt.attemptId !== attemptId || terminal.completedAt !== completedAt
    || !equal(terminal.trace,input.witnessInput.trace) || !equal(terminal.inputTrace,input.witnessInput.provider.inputTrace)
    || input.witnessInput.stateRoot !== config.stateRoot || input.witnessInput.runtimeRootHash !== descriptor.runtime.rootHash
    || input.witnessInput.expectedAppCommit !== config.appSnapshotCommit || input.witnessInput.attemptId !== attemptId
    || input.witnessInput.completedAt !== completedAt || input.proofPath !== request.proofPath) fail();
  if (outcomeExists && (reportOutcome.type !== "window-zero-initial-worker-liveness-outcome" || reportOutcome.attemptId !== attemptId
    || reportOutcome.captureInputsSha256 !== capture.inputsSha256 || confirmation?.usable !== true
    || confirmation.attemptId !== attemptId || confirmation.completedAt !== report.completedAt
    || confirmation.outcome !== "SUCCEEDED" || confirmation.payloadSha256 !== hash(JSON.stringify(report))
    || confirmation.policyHash !== report.policyHash)) fail();
  await verifyScopedCaptureLiveness(report,{policy,now:new Date(report.completedAt)});
  const closing = request.openingStarts + capture.starts;
  const before = prefix(ledger,request.openingStarts), after = prefix(ledger,closing);
  if (hash(before) !== capture.openingLedgerSha256 || hash(after) !== capture.ledgerSha256
    || terminal.accounting?.appendedStarts !== capture.starts) fail();
  const starts = assertK1OriginalFiniteFullStartSuffix({beforeBytes:before,afterBytes:after,attemptId,
    startedAt:claim.at,completedAt,expectedHosts:config.expectedHosts,expectedSources:request.sourceUrls,
    recordedWindow:{status:"RECORDED_WINDOW_BOUND_METADATA",window,recordSha256:claim.windowRecordSha256}});
  inspectOriginalFullHttpsInputTrace({inputTrace:terminal.inputTrace,trace:terminal.trace,attemptId,stateRoot:config.stateRoot,
    prefix:terminal.inputPrefix,terminal:true,starts,bindings:request.sourceUrls});
  const comparison = await assertOriginalFullPredictionConnection(input);
  const expectedSql = readOriginalFullComparedModel(comparison).sqlModel.expected;
  if (hash(JSON.stringify(expectedSql)) !== capture.logicalStateSha256) fail();
  snapshot.verify();
  return {comparison, expectedSql, closing, civilDate:civilDateOf(new Date(report.completedAt)), ledger:after,
    stateRoot:config.stateRoot, appSnapshotCommit:config.appSnapshotCommit, runtimeRootHash:descriptor.runtime.rootHash,
    logicalStateSha256:capture.logicalStateSha256, ownerPrincipalId:config.ownerPrincipalId, ownerEpoch:config.ownerEpoch,
    windowZero:true,...(allowUnconfirmed ? {report,policy,confirmation,capture,claim} : {})};
}

/** Fixed read-only recovery basis. The dated permit and dispatch remain separately checked. */
export async function prepareWindowZeroLivenessRecovery(root) {
  if (arguments.length !== 1) fail();
  directory(root);
  const snapshot = inputs(), config = readAnchorRenewalConfiguration(root), descriptor = readPilotEnvironmentDescriptor(root);
  const configFile = path.join(root,"pilot-anchor-renewal.json"), descriptorFile = path.join(root,"pilot-environment.json");
  if (hash(snapshot.read(configFile)) !== config.configSha256 || hash(snapshot.read(descriptorFile)) !== descriptor.descriptorSha256
    || config.activation !== "ACTIVE" || config.signingPath !== "K1_SUPERVISED") fail();
  const selectionFile = path.join(descriptor.scopedRun.selectionRoot,"scoped-run.json");
  snapshot.read(selectionFile);
  const evidence = path.join(path.dirname(root),".k1-window-zero-"+hash(root).slice(0,24));
  const window = RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.find(row=>row.schemaVersion===15&&row.windowIndex===0);
  const ledger = snapshot.read(config.ledgerPath);
  const restored = await recoverWindowZeroBootstrap(config,descriptor,ledger,snapshot,evidence,window,
    scopedRunConfiguration(descriptor.scopedRun.selectionRoot).policyFile,true);
  if (!restored.ledger.equals(ledger)) fail();
  return {root,config,descriptor,evidence,window,...restored,verify:snapshot.verify};
}

/** Root-only inspection. The result supplies privately reconstructed data, never execution authority. */
export async function reconstructK1RetainedHistory(root){
  if(arguments.length!==1||typeof root!=="string")fail();directory(root);
  const snapshot=inputs(),config=readAnchorRenewalConfiguration(root);
  snapshot.read(path.join(root,"pilot-anchor-renewal.json"));
  snapshot.read(path.join(root,"pilot-environment.json"));
  const descriptor=readPilotEnvironmentDescriptor(root),state=config.stateRoot;
  if(config.signingPath!=="K1_SUPERVISED"||descriptor.stateRoot!==state||descriptor.appSnapshotCommit!==config.appSnapshotCommit)fail();
  directory(state);const days=path.join(state,"pilot-anchor-renewal/cycle-days"),
    home=path.join(path.dirname(root),".k1-evidence-"+hash(root).slice(0,24));
  const today=civilDateOf(new Date()), daysExist=fs.lstatSync(days,{throwIfNoEntry:false});
  if(daysExist)directory(days);
  const names=(daysExist?fs.readdirSync(days):[]).filter(n=>/^\d{4}-\d{2}-\d{2}\.claim\.json$/.test(n)&&n.slice(0,10)<today).sort();
  if(names.length>8)fail();
  if(names.length)directory(home);
  const ledger=snapshot.read(config.ledgerPath);let prior=null,expectedBefore=null,closing=0,previousCivil=null;
  const windowZeroDirectory = path.join(path.dirname(root),".k1-window-zero-"+hash(root).slice(0,24));
  const bootstrap = fs.lstatSync(windowZeroDirectory,{throwIfNoEntry:false})
    ? await recoverWindowZeroBootstrap(config,descriptor,ledger,snapshot,windowZeroDirectory,
      RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.find(window=>window.schemaVersion===15&&window.windowIndex===0),
      scopedRunConfiguration(descriptor.scopedRun.selectionRoot).policyFile) : null;
  if (bootstrap) {
    if (bootstrap.civilDate >= today) fail();
    ({comparison:prior,expectedSql:expectedBefore,closing,civilDate:previousCivil}=bootstrap);
  } else if (!names.length) fail();
  const nonces=new Set();
  for(const name of names){
    const claimBytes=snapshot.read(path.join(days,name)),claim=JSON.parse(claimBytes),k1=claim.k1,day=claim.civilDate;
    if(name!==day+".claim.json"||previousCivil&&day<=previousCivil||claim.schemaVersion!==3||claim.type!=="pilot-cycle-day-claim"
      ||claim.route!=="DAILY"||claim.signingPath!=="K1_SUPERVISED"||claim.executionAuthority!==false||claim.claimAllowed!==false
      ||claim.stateRoot!==state||claim.ledgerPath!==config.ledgerPath||claim.configSha256!==config.configSha256
      ||claim.appSnapshotCommit!==config.appSnapshotCommit||claim.ownerPrincipalId!==config.ownerPrincipalId||claim.ownerEpoch!==config.ownerEpoch)fail();
    if(!(await inspectHistoricalK1Presence(k1)).valid||nonces.has(k1.challenge.nonce)||nonces.has(claim.claimToken)
      ||k1.challenge.civilDate!==day||k1.challenge.contextDigest!==digest(k1.ownedContext)
      ||k1.receiptSha256!==hash(canonical(k1.receipt))||k1.ownedContext.configSha256!==config.configSha256
      ||k1.ownedContext.appSnapshotCommit!==config.appSnapshotCommit||k1.ownedContext.stateRoot!==state
      ||k1.ownedContext.ledgerPath!==config.ledgerPath||k1.ownedContext.ownerEpoch!==config.ownerEpoch
      ||k1.ownedContext.ownerPrincipalId!==config.ownerPrincipalId)fail();
    nonces.add(k1.challenge.nonce);nonces.add(claim.claimToken);
    const evidence=path.join(home,day+"."+claim.claimToken);directory(evidence);
    const binding=snapshot.json(path.join(evidence,"original-preclaim-protected-bindings.json"));
    if(binding.canonicalClaimSha256!==hash(claimBytes)||digest(binding.bindings)!==k1.ownedContext.projection.protectedContextDigest
      ||binding.protectedContextDigest!==k1.ownedContext.projection.protectedContextDigest
      ||binding.nativeLogicalStateSha256!==k1.ownedContext.nativeLogicalStateSha256)fail();
    const outcomeRecord=snapshot.json(path.join(days,day+".outcome.json")),outcome=outcomeRecord.receipt;
    if(outcomeRecord.claimSha256!==hash(claimBytes)||outcomeRecord.receiptSha256!==hash(JSON.stringify(outcome,null,2)+"\n"))fail();
    if(!equal(outcome.completedSteps,["LEDGER_PREFIX","RENEW_ANCHOR","REGISTER_ANCHOR","SCOPED_RUN","ACCEPTANCE"])
      ||outcome.stoppedAt!==null||outcomeRecord.civilDate!==day)fail();
    const input=snapshot.json(path.join(evidence,"original-full-production-comparison-inputs.json")).comparisonInput;
    if(hash(JSON.stringify(input.witnessInput.before))!==binding.nativeLogicalStateSha256
      ||expectedBefore&&!equal(expectedBefore,input.witnessInput.before)||input.witnessInput.runtimeRoot!==descriptor.runtime.root
      ||input.witnessInput.runtimeRootHash!==descriptor.runtime.rootHash||input.witnessInput.expectedAppCommit!==config.appSnapshotCommit
      ||input.witnessInput.stateRoot!==state)fail();
    preclaimFiles(binding,claim,input.filesBefore,state);
    const raw=snapshot.json(path.join(evidence,"raw-child-observation.json")).value,terminal=raw.fullFrame;
    const pause=snapshot.json(path.join(evidence,"original-full-pause.json")),completion=snapshot.json(path.join(evidence,"original-full-production-completion-prefix.json"));
    if(!equal(input.witnessInput.trace,terminal.trace)||!equal(input.witnessInput.provider.inputTrace,terminal.inputTrace)
      ||input.witnessInput.attemptId!==terminal.attempt.attemptId||input.witnessInput.completedAt!==terminal.completedAt)fail();
    const before=prefix(ledger,completion.openingStarts),fullAfter=prefix(ledger,completion.fullClosingStarts),urls=sources(input.witnessInput.before);
    if(hash(before)!==k1.ownedContext.ledgerPrefixSha256||closing&&completion.openingStarts!==closing
      ||completion.canonicalClaimSha256!==hash(claimBytes)||completion.civilDate!==day
      ||completion.captureAttemptId!==terminal.attempt.attemptId||hash(fullAfter)!==completion.fullPrefixSha256
      ||raw.status!==4||raw.signal!==null||raw.timedOut||raw.fullPauseCount!==1||raw.fullFrameCount!==1)fail();
    const window=binding.bindings.window;
    const starts=assertK1OriginalFiniteFullStartSuffix({beforeBytes:before,afterBytes:fullAfter,attemptId:terminal.attempt.attemptId,
      startedAt:terminal.attempt.startedAt,completedAt:terminal.completedAt,expectedHosts:["paypal.com","onepay.com"],expectedSources:urls,recordedWindow:window});
    inspectOriginalFullHttpsInputTrace({inputTrace:terminal.inputTrace,trace:terminal.trace,attemptId:terminal.attempt.attemptId,
      stateRoot:state,prefix:terminal.inputPrefix,terminal:true,starts,bindings:urls});
    let fullComparison;
    if(!prior)fullComparison=await assertOriginalFullPredictionConnection(input);
    else{
      const ticket=bootstrap && prior===bootstrap.comparison
        ? await model.prepareOriginalWindowZeroRetainedFullBaseline({comparison:prior,files:input.filesBefore,witnessSnapshotRoot:path.join(evidence,"before-full")})
        : model.prepareOriginalHistoricalRetainedFullBaseline({comparison:prior,files:input.filesBefore,witnessSnapshotRoot:path.join(evidence,"before-full")});
      try{
        const baseline=model.readOriginalRetainedFullBaseline(ticket);
        const w={...input.witnessInput,before:baseline.expectedSql,trace:pause.trace,completedAt:pause.pausedAt,
          provider:{kind:"ORIGINAL_FINITE_HTTPS_PREWRITE_INPUTS",inputTrace:pause.inputTrace,prefix:pause.inputPrefix},maxBundleAgeSeconds:descriptor.governedRelease.maxBundleAgeSeconds};
        const pre=await model.deriveOriginalRetainedFullPreRetentionReference({ticket,frame:pause,witnessInput:w,proofPath:input.proofPath,proofBytes:input.proofBytes});
        model.compareOriginalScopedPreRetentionReference(pre,input.logicalAtRetention);model.compareOriginalScopedPreRetentionFiles({prefix:pre,files:input.filesAtRetention});
        const predicted=model.deriveOriginalRetainedFullPublishedReference({prefix:pre,frame:terminal,retentionInventory:input.filesAtRetention,proofPath:input.proofPath,proofBytes:input.proofBytes});
        fullComparison=model.compareOriginalScopedPublishedReference({reference:predicted,sql:input.logicalAfter,files:input.filesAfter});
      }finally{model.discardOriginalScopedNativeReference(ticket);}
    }
    if(!equal(readOriginalFullComparedModel(fullComparison).sqlModel.expected,input.logicalAfter))fail();
    const request=snapshot.json(path.join(evidence,"original-full-production-registration-request.json")),execution=snapshot.json(path.join(evidence,"original-full-production-registration-execution.json"));
    const registrationFiles=inventory(snapshot,evidence,"before-registration",state);
    const registrationTicket=await prepareOriginalHistoricalRegistrationReference({comparison:fullComparison,directory:request.releaseDirectory,
      beforeFiles:registrationFiles,witnessSnapshotRoot:path.join(evidence,"before-registration")});let registration;
    try{
      if(execution.status!==0||execution.signal!==null||execution.timedOut||execution.protocol.frameCount!==1
        ||execution.protocol.frame.requestSha256!==execution.requestSha256||execution.protocol.frame.nonce!==request.nonce
        ||request.claimSha256!==hash(claimBytes)||request.runtimeRootHash!==descriptor.runtime.rootHash)fail();
      registration=await deriveOriginalFullRegistrationReference({ticket:registrationTicket,clocks:execution.protocol.frame.clocks});
    const scopedPause=snapshot.json(path.join(evidence,"original-scoped-pause.json")),scopedTerminal=snapshot.json(path.join(evidence,"original-scoped-terminal.json"));
    const pauseState=snapshot.json(path.join(evidence,"original-scoped-pause-state.json"));
    const final=snapshot.json(path.join(evidence,"original-scoped-compared-state.json"));
    if(scopedPause.canonicalClaimSha256!==hash(claimBytes)||scopedTerminal.canonicalClaimSha256!==hash(claimBytes)
      ||final.canonicalClaimSha256!==hash(claimBytes)||final.civilDate!==day||final.runtimeRootHash!==descriptor.runtime.rootHash)fail();
    const ticket=model.prepareOriginalHistoricalScopedNativeReference({registration,beforeFiles:inventory(snapshot,evidence,"before-scoped",state),witnessSnapshotRoot:path.join(evidence,"before-scoped")});
    try{
      const witnesses=await verifyOriginalScopedObservedWitnesses({registration,frame:scopedPause});
      const pre=await model.deriveOriginalScopedPreRetentionReference({ticket,frame:scopedPause,witnesses});
      model.compareOriginalScopedPreRetentionReference(pre,pauseState.logicalState);
      model.compareOriginalScopedPreRetentionFiles({prefix:pre,files:pauseState.files});
      const predicted=model.deriveOriginalScopedPublishedReference({prefix:pre,frame:scopedTerminal,retentionInventory:pauseState.files});
      prior=model.compareOriginalScopedPublishedReference({reference:predicted,sql:final.logicalAfter,files:final.files});
      expectedBefore=predicted.expectedSql;
    }finally{model.discardOriginalScopedNativeReference(ticket);}
    closing=completion.fullClosingStarts+2;const after=prefix(ledger,closing);
    const scoped=scopedStarts(ledger,completion.fullClosingStarts,scopedTerminal,window,urls,config.ledgerPath);
    inspectOriginalScopedHttpsInputTrace({inputTrace:scopedTerminal.inputTrace,trace:scopedTerminal.trace,attemptId:scopedTerminal.attempt.attemptId,
      stateRoot:state,prefix:scopedTerminal.inputPrefix,terminal:true,starts:scoped,bindings:urls});
    if(hash(after)!==final.ledgerSha256)fail();previousCivil=day;
    }finally{discardOriginalFullRegistrationReference(registrationTicket);}
  }
  if(!prefix(ledger,closing).equals(ledger))fail();
  const logical=await inspectPilotReadonlyLogicalState(state);if(!equal(logical.logicalState,expectedBefore))fail();snapshot.verify();
  const result=Object.freeze({type:"K1_RETAINED_HISTORY_RECONSTRUCTED_DATA_ONLY",days:names.length,comparedTables:23,
    counted:false,executionAuthority:false,currentPresenceQualified:false});
  recovered.set(result,{comparison:prior,ledger,civilDate:previousCivil,appSnapshotCommit:config.appSnapshotCommit,
    runtimeRootHash:descriptor.runtime.rootHash,ownerPrincipalId:config.ownerPrincipalId,ownerEpoch:config.ownerEpoch,
    logicalStateSha256:hash(JSON.stringify(expectedBefore)),stateRoot:state,
    ...(bootstrap && !names.length ? {windowZero:true} : {})});return result;
}
/** Private original-controller data, never a restored spent owner or a dispatch permit. */
export function readRecoveredK1RetainedHistory(result){if(arguments.length!==1||!recovered.has(result))fail();return recovered.get(result);}

/** Only the first day needs this extra preclaim proof. Existing daily histories retain their checks. */
export async function inspectFirstK1DayBootstrap(root, stateRoot) {
  const evidence = path.join(path.dirname(root), ".k1-window-zero-" + hash(root).slice(0,24));
  if (!fs.lstatSync(evidence,{throwIfNoEntry:false})) return null;
  const days = path.join(stateRoot,"pilot-anchor-renewal/cycle-days");
  if (fs.lstatSync(days,{throwIfNoEntry:false})) {
    directory(days);
    if (fs.readdirSync(days).some(name=>/^\d{4}-\d{2}-\d{2}\.claim\.json$/u.test(name))) return null;
  }
  const recovered = await reconstructK1RetainedHistory(root), lineage = readRecoveredK1RetainedHistory(recovered);
  if (recovered.days !== 0 || !lineage.windowZero || lineage.stateRoot !== stateRoot) fail();
  return lineage;
}
