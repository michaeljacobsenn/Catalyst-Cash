// Fresh-process, kernel-denied TEST signature boundary. Public disposable keys only;
// original recovery/native model code runs unchanged except this declared historical-key seam.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {registerHooks} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {inspectK1PresenceSignature,K1_TOUCHID_KEY_ID} from "../freshness-k1-presence.mjs";
const fixture=JSON.parse(fs.readFileSync(process.argv[2])),root=fixture.context.root;
assert.equal(fixture.context.operationalAuthorization,false);assert.equal(fixture.context.counted,false);
assert.equal(fs.realpathSync(process.env.HOME),root);
assert.ok(root.split(path.sep).some(n=>n.startsWith("bounded-offline-C287-")));
const configRoot=path.dirname(fixture.context.anchor.configFile),state=fixture.context.anchor.stateRoot;
const days=path.join(state,"pilot-anchor-renewal/cycle-days");
const claims=fs.readdirSync(days).filter(n=>/^\d{4}-\d{2}-\d{2}\.claim\.json$/.test(n)).sort().map(n=>JSON.parse(fs.readFileSync(path.join(days,n))));
assert.ok([2,3].includes(claims.length));
const pins=new Set(claims.map(c=>c.k1.publicKeySpki));
const key=Symbol.for("CatalystCash.C293.EXPLICIT_HISTORICAL_TEST_KEYS");
globalThis[key]=async k1=>{
  assert.ok(pins.has(k1.publicKeySpki));
  return inspectK1PresenceSignature({receipt:k1.receipt,expectedChallenge:k1.challenge,
    now:new Date(k1.challenge.issuedAt),pinnedKeys:{[K1_TOUCHID_KEY_ID]:k1.publicKeySpki}});
};
const url=new URL("../freshness-k1-retained-recovery.mjs",import.meta.url).href;
const original=fs.readFileSync(fileURLToPath(url),"utf8"),before='import {inspectHistoricalK1Presence} from "./freshness-k1-presence.mjs";';
assert.equal(original.split(before).length,2);
registerHooks({load(target,context,next){const value=next(target,context);if(target!==url)return value;
  assert.equal(Buffer.from(value.source).toString(),original);
  return {...value,source:original.replace(before,'const inspectHistoricalK1Presence=globalThis[Symbol.for("CatalystCash.C293.EXPLICIT_HISTORICAL_TEST_KEYS")];'),shortCircuit:true};
}});
const native=Date,offset=Date.parse(claims.at(-1).k1.challenge.issuedAt)+86400000-Date.now();
globalThis.Date=class HistoricalTestInspectionDate extends native{
  constructor(...args){super(...(args.length?args:[native.now()+offset]));}static now(){return native.now()+offset;}
};
const {reconstructK1RetainedHistory,readRecoveredK1RetainedHistory}=await import(url);
const fault=process.argv[3]??null;
if(fault){
  const first=claims[0],evidence=path.join(path.dirname(configRoot),".k1-evidence-"+crypto.createHash("sha256").update(configRoot).digest("hex").slice(0,24),
    first.civilDate+"."+first.claimToken);
  const target=fault==="CLAIM_SIGNATURE"?path.join(days,first.civilDate+".claim.json")
    :fault==="INCOMPLETE_DAY"?path.join(days,first.civilDate+".outcome.json")
      :fault==="BEFORE_SQL"?path.join(evidence,"original-full-production-comparison-inputs.json")
        :fault==="SCOPED_FRAME"?path.join(evidence,"original-scoped-terminal.json")
          :fault==="WITNESS_BYTES"?path.join(evidence,"before-registration","capture-cache.json"):null;
  assert.ok(target&&path.resolve(target).startsWith(root+path.sep));
  let file=target;
  if(fault==="WITNESS_BYTES"){
    const entries=JSON.parse(fs.readFileSync(path.join(evidence,"before-registration-files.json"))).files;
    const selected=entries.find(([name,entry])=>entry.kind==="file"&&!path.basename(name).startsWith("catalog-control.sqlite"));
    file=path.join(evidence,"before-registration",path.relative(state,selected[0]));
  }
  const originalBytes=fs.readFileSync(file),mode=fs.statSync(file).mode&0o777;
  let changed;
  if(fault==="WITNESS_BYTES")changed=Buffer.concat([originalBytes,Buffer.from("TAMPER")]);
  else{
    const value=JSON.parse(originalBytes);
    if(fault==="CLAIM_SIGNATURE")value.k1.receipt.signature.value="A".repeat(value.k1.receipt.signature.value.length);
    if(fault==="INCOMPLETE_DAY")value.receipt.completedSteps.pop();
    if(fault==="BEFORE_SQL")value.comparisonInput.witnessInput.before.tables[0].name="forged";
    if(fault==="SCOPED_FRAME")value.trace[1].returned={...value.trace[1].returned,attemptId:"full-00000000-0000-4000-8000-000000000000"};
    changed=Buffer.from(JSON.stringify(value));assert.notDeepEqual(changed,originalBytes);
  }
  fs.chmodSync(file,0o600);fs.writeFileSync(file,changed);
  try{await assert.rejects(reconstructK1RetainedHistory(configRoot));}
  finally{fs.writeFileSync(file,originalBytes);fs.chmodSync(file,mode);assert.deepEqual(fs.readFileSync(file),originalBytes);}
  console.log("C293_HISTORY_TAMPER_REFUSED "+JSON.stringify({fault,originalBytesRestored:true,newActualStarts:0,executionAuthority:false}));
  process.exit(0);
}
const start=performance.now(),result=await reconstructK1RetainedHistory(configRoot),data=readRecoveredK1RetainedHistory(result);
assert.equal(result.days,claims.length);assert.equal(result.comparedTables,23);assert.equal(result.executionAuthority,false);
assert.equal(data.stateRoot,state);assert.equal(data.ledger.toString().trim().split("\n").length,1367+4*claims.length);
assert.throws(()=>readRecoveredK1RetainedHistory(structuredClone(result)));
console.log("C293_FRESH_PROCESS_HISTORY_RECONSTRUCTED "+JSON.stringify({days:result.days,comparedTables:23,
  actualNetworkCalls:0,actualActionsReexecuted:0,privateKeyReads:0,executionAuthority:false,counted:false,
  expectedSqlSHA256:data.logicalStateSha256,milliseconds:performance.now()-start,
  declaredSubstitution:{file:pathToFileURL(fileURLToPath(url)).href,originalSHA256:crypto.createHash("sha256").update(original).digest("hex"),role:"TWO_DISPOSABLE_TEST_PUBLIC_KEYS_ONLY"}}));
