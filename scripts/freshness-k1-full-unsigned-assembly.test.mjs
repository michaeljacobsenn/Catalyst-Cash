// Conditional replay over retained C175 inputs only. No original owner is reopened and no FULL, START, signing or release runs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import {beforeAll,describe,it} from "vitest";
import {assertOriginalFullPredictionConnection,readOriginalFullComparedModel} from "./freshness-k1-full-prediction-connection.mjs";
import {deriveOriginalFullComparedUnsignedAssembly as assemble} from "./freshness-k1-full-native-views.mjs";
const fixtureRoot=process.env.CURRENT884_C175_PRIVATE_COMPARISON_ROOT;
const hash=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
function inventory(root){
  const found=[];const walk=dir=>{for(const name of fs.readdirSync(dir).sort()){
    const file=path.join(dir,name),stat=fs.lstatSync(file);
    assert.equal(stat.isSymbolicLink(),false);assert.ok(stat.isDirectory()||stat.isFile());
    found.push([path.relative(root,file),stat.mode,stat.ino,stat.nlink,stat.isFile()?hash(fs.readFileSync(file)):null]);
    if(stat.isDirectory())walk(file);
  }};walk(root);return found;
}
it("refuses caller handles, behavior and context substitutions without invoking getters",async()=>{
  let calls=0;
  await assert.rejects(assemble(new Proxy({},{getPrototypeOf(){calls++;return Object.prototype;}})));
  await assert.rejects(assemble({get comparison(){calls++;return {};}}));assert.equal(calls,0);
  assert.throws(()=>readOriginalFullComparedModel({}));
});
describe.runIf(Boolean(fixtureRoot))("retained C175 conditional scratch unsigned assembly",()=>{
  let input,sourceRoot,original,ledgerBytes,scratchBefore;
  beforeAll(async()=>{
    const raw=fs.readFileSync(path.join(fixtureRoot,"original-full-TEST-comparison-inputs.json"));
    assert.equal(hash(raw),"b56e516134e0b60be9db314a4037e953bb70f240bfe031831bab2131e11d57ad");
    const retained=JSON.parse(raw);assert.equal(retained.qualification,"UNQUALIFIED_OWNER_OBSERVATIONS_NOT_EXECUTION_PROOF");
    const comparison=await assertOriginalFullPredictionConnection(retained.comparisonInput);
    const context=JSON.parse(fs.readFileSync(path.join(fixtureRoot,"runtime-context.json")));
    const descriptor=JSON.parse(fs.readFileSync(context.anchor.descriptorFile));
    const specBytes=fs.readFileSync(descriptor.proofSpec.file);assert.equal(hash(specBytes),descriptor.proofSpec.sha256);
    const generatedAt=new Date(Date.parse(retained.comparisonInput.witnessInput.completedAt)+1).toISOString();
    input={comparison,generatedAt,evaluationClocks:Array(12).fill(generatedAt),proofSpec:JSON.parse(specBytes),guidance:descriptor.guidance,stagingDirectory:descriptor.anchors.stagingDirectory};
    sourceRoot=descriptor.stateRoot;original=inventory(sourceRoot);ledgerBytes=fs.readFileSync(context.anchor.ledgerPath);
    scratchBefore=fs.readdirSync(fs.realpathSync(os.tmpdir())).filter(name=>name.startsWith("original-full-predicted-sql-")).sort();
  },15000);
  it("reaches two unsigned native bindings and settles both HOLD requests before cleanup",async()=>{
    const result=await assemble(input);
    assert.equal(result.nativeAssemblyReached,true);assert.equal(result.unsignedBindings,2);assert.equal(result.evaluationClockInputs,12);
    assert.equal(result.heldBeforeSigningReservation,true);assert.equal(result.signingReservations,0);assert.equal(result.signatures,0);assert.equal(result.releaseWritten,false);
    assert.equal(result.predictedSqlOnly,true);assert.match(result.unsignedBridgeHash,/^[a-f0-9]{64}$/);
    for(const key of ["completeSqlAndFiles","inputOwnerProvenanceQualified","ownerContinuationAllowed","executionAuthority","captureAllowed","counted"])assert.equal(result[key],false);
    assert.deepEqual(inventory(sourceRoot),original);
    const context=JSON.parse(fs.readFileSync(path.join(fixtureRoot,"runtime-context.json")));
    assert.deepEqual(fs.readFileSync(context.anchor.ledgerPath),ledgerBytes);
    assert.deepEqual(fs.readdirSync(fs.realpathSync(os.tmpdir())).filter(name=>name.startsWith("original-full-predicted-sql-")).sort(),scratchBefore);
  });
  it("keeps the final predicted SQL and native context privately associated and immutable",()=>{
    const model=readOriginalFullComparedModel(input.comparison);
    assert.equal(Object.isFrozen(model.sqlModel.expected.tables[0].rows),true);assert.equal(Object.isFrozen(model.nativeContext.policies.officialHostTrustPolicy),true);
    assert.throws(()=>readOriginalFullComparedModel(structuredClone(input.comparison)));
    assert.throws(()=>{model.nativeContext.runtimeRoot="/";});
  });
  it.each(["cloned-comparison","extra-sql","foreign-attempt","missing-clock","extra-clock","clock-before-full","stale-evaluation","invalid-proof","guidance-drift","outside-staging","runtime-substitution"])("refuses %s and leaves original state unchanged",async fault=>{
    const candidate={...input,evaluationClocks:[...input.evaluationClocks],proofSpec:structuredClone(input.proofSpec),guidance:{...input.guidance}};
    if(fault==="cloned-comparison")candidate.comparison=structuredClone(input.comparison);
    if(fault==="extra-sql")candidate.sql=readOriginalFullComparedModel(input.comparison).sqlModel.expected;
    if(fault==="foreign-attempt")candidate.attemptId="full-00000000-0000-4000-8000-000000000001";
    if(fault==="missing-clock")candidate.evaluationClocks.pop();if(fault==="extra-clock")candidate.evaluationClocks.push(candidate.generatedAt);
    if(fault==="clock-before-full")candidate.evaluationClocks[0]="2000-01-01T00:00:00.000Z";
    if(fault==="stale-evaluation")candidate.generatedAt=new Date(Date.parse(candidate.generatedAt)+60001).toISOString();
    if(fault==="invalid-proof")candidate.proofSpec={};
    if(fault==="guidance-drift")candidate.guidance.controlContractHash="0".repeat(64);
    if(fault==="outside-staging")candidate.stagingDirectory=path.dirname(sourceRoot);
    if(fault==="runtime-substitution")candidate.runtimeRootHash="0".repeat(64);
    await assert.rejects(assemble(candidate));assert.deepEqual(inventory(sourceRoot),original);
    assert.deepEqual(fs.readdirSync(fs.realpathSync(os.tmpdir())).filter(name=>name.startsWith("original-full-predicted-sql-")).sort(),scratchBefore);
  });
});
