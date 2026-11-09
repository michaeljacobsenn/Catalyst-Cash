// Component routing only: provenance/dependency reconstruction is stubbed; no acquisition or native execution.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {it,expect,vi} from "vitest";

it.each(["matching","root","candidate","tuple"])("C192 direct and retained bootstrap reconstruction forwards only%s FULL context",async fault=>{
  const local=process.cwd(),root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"bootstrap-routing-TEST-")));
  const implementationRoot=path.join(root,"implementation"),applicationRoot=path.join(root,"application"),candidateRoot=path.join(root,"candidate");
  for(const dir of [implementationRoot,applicationRoot,candidateRoot])fs.mkdirSync(dir,{mode:0o700});
  const copied=["scripts/disposable-governed-tuple.mjs","scripts/freshness-exact-tuple.mjs","scripts/catalog-maintenance-adapter-contracts.mjs",
    "scripts/test-helpers/current341-test-derivative.mjs","scripts/test-helpers/current884-test-data.mjs","scripts/freshness-maintenance-bridge.mjs"];
  for(const name of copied){const file=path.join(implementationRoot,name);fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});fs.copyFileSync(path.join(local,name),file);}
  const selector="export const componentOnly = true;\n",contract="export const componentContractOnly = true;\n";
  fs.writeFileSync(path.join(implementationRoot,"scripts/disposable-option-b-protected-selection.mjs"),selector);
  fs.writeFileSync(path.join(implementationRoot,"scripts/disposable-option-b-installation-contract.mjs"),contract);
  const runtimeRootHash="a".repeat(64),manifestDigest="b".repeat(64),exactTuple={digest:"c".repeat(64)},manifest={manifestDigest};
  const manifestFile=path.join(root,"manifest.json"),bytes=Buffer.from(JSON.stringify(manifest));fs.writeFileSync(manifestFile,bytes);
  const context={root,implementationRoot,candidateRoot,tuple:exactTuple,anchor:{originalFullRegistrationTest:true}};
  if(fault==="root")context.root=root+"-foreign";
  if(fault==="candidate")context.candidateRoot=candidateRoot+"-foreign";
  if(fault==="tuple")context.tuple={digest:"d".repeat(64)};
  const symbol=Symbol.for("CatalystCash.current884.runtimeTest"),prior=globalThis[symbol],calls=[];
  const bridgeURL=pathToFileURL(path.join(implementationRoot,"scripts/freshness-maintenance-bridge.mjs")).href;
  vi.resetModules();
  vi.doMock("./disposable-governed-tuple.mjs",async()=>({...await vi.importActual("./disposable-governed-tuple.mjs"),
    verifyReviewedCandidate:async()=>({rootHash:runtimeRootHash}),
    buildDisposableSelector:()=>({content:selector,generatedHash:"e".repeat(64)}),
    buildDisposableContract:()=>({content:contract,generatedHash:"f".repeat(64)}),
  }));
  vi.doMock("./freshness-exact-tuple.mjs",async()=>({...await vi.importActual("./freshness-exact-tuple.mjs"),verifyExactTuple:()=>{}}));
  vi.doMock("./test-helpers/current341-test-derivative.mjs",async()=>({...await vi.importActual("./test-helpers/current341-test-derivative.mjs"),
    buildCurrent341TestDerivative:async(options,bound=null)=>{calls.push({kind:"build",options,bound});return{manifest,bytes};},
    authenticateCurrent341TestDerivative:async(value,options,bound=null)=>{expect(value).toEqual(bytes);calls.push({kind:"authenticate",options,bound});return{};},
  }));
  vi.doMock(bridgeURL,()=>({simulatedMaintenanceBridge:{componentOnly:true}}));
  try{
    globalThis[symbol]=context;
    const module=await import("./test-helpers/scoped-qualification-bootstrap.mjs");
    const capability=await module.bootstrapScopedQualification({implementationRoot,applicationRoot,candidateRoot,runtimeRootHash,manifestDigest,manifestFile,exactTuple,
      current341Test:{root,at:new Date().toISOString(),basisManifestFile:"TEST-not-opened",basisTupleFile:"TEST-not-opened"}});
    await module.verifiedScopedQualification(capability);
    expect(calls.map(row=>row.kind)).toEqual(["build","authenticate","build","authenticate","build","authenticate","build","authenticate"]);
    for(const call of calls){expect(call.bound).toBe(fault==="matching"?context:null);expect(call.options.root).toBe(root);}
  }finally{
    if(prior===undefined)delete globalThis[symbol];else globalThis[symbol]=prior;
    for(const file of ["./disposable-governed-tuple.mjs","./freshness-exact-tuple.mjs","./test-helpers/current341-test-derivative.mjs",bridgeURL])vi.doUnmock(file);
    vi.resetModules();fs.rmSync(root,{recursive:true,force:true});
  }
});
