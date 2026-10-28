// Adapter-only TEST substitutions. No original provider, claim, capture or signing is invoked here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {afterEach,expect,it,vi} from "vitest";
const seam=vi.hoisted(()=>({preclaim:null,boundary:vi.fn()}));
vi.mock("./freshness-pilot-preclaim-readiness.mjs",async original=>({...await original(),inspectPilotPreclaimReadiness:()=>seam.preclaim}));
vi.mock("./freshness-pilot-day-state.mjs",async original=>({...await original(),runProductionK1ObservedScopedDayWorkflow:root=>seam.boundary(root)}));
import {runPilotDailyCycleCommand} from "./freshness-pilot-daily-cycle.mjs";
const roots=[];
afterEach(()=>{seam.preclaim=null;seam.boundary.mockReset();for(const r of roots.splice(0))fs.rmSync(r,{recursive:true});});
function fixture(activation="ACTIVE"){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"C219-daily-entry-TEST-")));fs.chmodSync(root,0o700);roots.push(root);
  const ledgerPath=path.join(root,"TEST-ledger.jsonl");fs.writeFileSync(ledgerPath,"{}\n",{mode:0o600});
  const config={schemaVersion:2,type:"pilot-anchor-renewal",activation,signingPath:"K1_SUPERVISED",stateRoot:root,ledgerPath,
    appSnapshotCommit:"a".repeat(40),implementationCommit:"b".repeat(40),implementationInputDigest:"c".repeat(64),ownerPrincipalId:"TEST-C219-owner",ownerEpoch:1,
    expectedHosts:["paypal.com","onepay.com"],expectedSourceCount:2,maximumStarts:4,environmentModule:activation==="ACTIVE"?path.join(root,"NEVER-IMPORT.mjs"):null,environmentModuleSha256:activation==="ACTIVE"?"d".repeat(64):null,delegation:null,revocation:null};
  fs.writeFileSync(path.join(root,"pilot-anchor-renewal.json"),JSON.stringify(config),{mode:0o600});return root;
}
it.each(["PILOT_BEFORE_0900","PILOT_DAY_REVIEW_REQUIRED","PILOT_ACQUISITION_GRANT_UNAVAILABLE"])("keeps %s held before original workflow",async code=>{
  const root=fixture();seam.preclaim={stoppedAt:code,action:"Retain hold",launchAllowed:false};
  expect((await runPilotDailyCycleCommand({root})).stoppedAt).toBe(code);expect(seam.boundary).not.toHaveBeenCalled();
});
it.each([{supervisor:"caller-name"},{workerStatus:{reportStatus:"COMPLETED"}},{tick:{observed:true}},{dayOwnership:{}}])("production cannot accept caller evidence: %j",async supplied=>{
  const root=fixture();seam.preclaim={stoppedAt:"PILOT_K1_PRESENCE_UNAVAILABLE"};
  expect((await runPilotDailyCycleCommand({root,...supplied})).stoppedAt).toBe("PILOT_PRODUCTION_ROOT_ONLY");expect(seam.boundary).not.toHaveBeenCalled();
});
it("inactive configuration never reaches the fixed workflow",async()=>{
  expect((await runPilotDailyCycleCommand({root:fixture("INACTIVE")})).stoppedAt).toBe("RENEWAL_CONFIGURATION_INACTIVE");expect(seam.boundary).not.toHaveBeenCalled();
});
it("today-only diagnostic eligibility dispatches the original root once and preserves its provisional day",async()=>{
  const root=fixture(),dayOutcome={schemaVersion:1,type:"scoped-pilot-daily-cycle-receipt",completedSteps:["LEDGER_PREFIX","RENEW_ANCHOR","REGISTER_ANCHOR","SCOPED_RUN","ACCEPTANCE"],code:78,counted:false,stoppedAt:null,verdict:{failures:["e7"]}};
  seam.preclaim={stoppedAt:"PILOT_K1_PRESENCE_UNAVAILABLE",launchAllowed:false};seam.boundary.mockResolvedValue({dayOutcome});
  expect(await runPilotDailyCycleCommand({root})).toEqual({...dayOutcome,preclaim:seam.preclaim});expect(seam.boundary.mock.calls).toEqual([[root]]);
  expect(fs.existsSync(path.join(root,"pilot-anchor-renewal"))).toBe(false);
});
it("the original boundary still refuses missing actual provider/authority before any day",async()=>{
  const root=fixture();seam.preclaim={stoppedAt:"PILOT_K1_PRESENCE_UNAVAILABLE",launchAllowed:false};
  seam.boundary.mockResolvedValue({stoppedAt:"K1_PRODUCTION_CONTEXT_UNAVAILABLE",canonicalClaimCreated:false});
  const result=await runPilotDailyCycleCommand({root});expect(result.code).toBe(78);expect(result.counted).toBe(false);expect(result.stoppedAt).toBe("K1_PRODUCTION_CONTEXT_UNAVAILABLE");expect(result.boundary.canonicalClaimCreated).toBe(false);
});
