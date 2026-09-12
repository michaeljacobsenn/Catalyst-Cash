import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { digest, verifyManifest } from "./source-group-release-package.mjs";
import { acquisitionState } from "./acquisition-grant-ledger.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { buildRewardsEvidenceTargets, evaluateRewardsSemanticEvidence, stableHash, validateRewardsEvidenceArtifact, writeRewardsEvidenceArtifactAtomically } from "./catalog-rewards-evidence-audit.mjs";
import { decodeEvidenceBody, encodeNormalizedEvidenceCapture } from "./catalog-rewards-evidence-security.mjs";

export function validateReleaseCapture(payload, group, index, manifestHash, ledger) {
  if(payload.manifestHash!==manifestHash || payload.index!==index || payload.sourceUrl!==group.sourceUrl) throw new Error("capture identity drift");
  if(!Number.isSafeInteger(payload.before?.starts)||!Number.isSafeInteger(payload.after?.starts)||payload.before.starts<0||payload.after.starts<payload.before.starts) throw new Error("invalid acquisition range");
  const time=(value)=>{const result=Date.parse(value);if(!Number.isFinite(result)) throw new Error("invalid evidence timestamp");return result;};
  if(payload.observations.length!==group.targets.length || payload.captures.length!==payload.after.starts-payload.before.starts || payload.captures.length>5) throw new Error("capture accounting mismatch");
  const starts=ledger.slice(payload.before.starts,payload.after.starts);
  if(starts.length!==payload.captures.length) throw new Error("capture ledger slice mismatch");
  for(const [i,capture] of payload.captures.entries()) {
    const raw=Buffer.from(capture.bodyBase64,"base64");
    if(!capture.complete || raw.length!==capture.retainedBytes || raw.length!==capture.receivedBytes || digest(raw)!==capture.sha256) throw new Error("raw capture bytes drift");
    if(starts[i].campaign!=="approved-release-evidence-20260911" || starts[i].transport!=="https.request" || starts[i].host!==new URL(capture.sourceUrl).hostname || Math.abs(time(starts[i].at)-time(capture.observedAt))>1000) throw new Error("capture ledger binding mismatch");
    if(i===0 && capture.sourceUrl!==group.sourceUrl) throw new Error("capture source mismatch");
  }
  const final=payload.captures.at(-1);
  return group.targets.map((target)=>{
    const matches=payload.observations.filter(o=>o.cardName===target.cardName);
    if(matches.length!==1) throw new Error("observation product isolation mismatch");
    const o=matches[0];
    for(const key of ["sourceUrl","cohort","sourceOrigin","claimSetHash","rowFactHash","sourcePolicyHash"]) {
      if(o[key]!==target[key]) throw new Error("observation contract drift: "+key);
    }
    if(o.fetchStatus!=="OK" || o.finalUrl!==final.sourceUrl || o.httpStatus!==final.status || o.contentType!==final.headers["content-type"]) throw new Error("observation response binding mismatch");
    if(time(o.observedAt)>time(payload.captures[0].observedAt) || time(payload.captures[0].observedAt)-time(o.observedAt)>1000) throw new Error("observation capture timestamp mismatch");
    if(JSON.stringify(o.redirectHosts)!==JSON.stringify(payload.captures.map(c=>new URL(c.sourceUrl).hostname))) throw new Error("observation redirect binding mismatch");
    const bytes=decodeEvidenceBody(Buffer.from(final.bodyBase64,"base64"),String(final.headers["content-encoding"]||"identity").toLowerCase(),8*1024*1024);
    const {normalizedCapture,...semantic}=evaluateRewardsSemanticEvidence(target.cardName,target.claims,bytes,o.contentType,{includeNormalizedCapture:true});
    if(JSON.stringify(encodeNormalizedEvidenceCapture(normalizedCapture))!==JSON.stringify(o.evidenceCapture)) throw new Error("normalized capture differs from exact response bytes");
    for(const [key,value] of Object.entries(semantic)) if(JSON.stringify(o[key])!==JSON.stringify(value)) throw new Error("semantic replay drift: "+key);
    return o;
  });
}

export function integrateReleaseObservations(baseline, observations, catalog, now) {
  const names=new Set(Object.keys(catalog.REWARDS_EVIDENCE.rows));
  if(observations.length!==names.size || new Set(observations.map(o=>o.cardName)).size!==names.size || observations.some(o=>!names.has(o.cardName))) throw new Error("release integration membership mismatch");
  const byName=new Map(baseline.observations.map(o=>[o.cardName,o]));
  for(const observation of observations) byName.set(observation.cardName,observation);
  const artifact={...baseline,generatedAt:now,observations:[...byName.values()].sort((a,b)=>a.cardName.localeCompare(b.cardName))};
  artifact.observationsHash=stableHash(artifact.observations);
  const result=validateRewardsEvidenceArtifact(artifact,catalog,{now:new Date(now),freshnessSlaDays:1,enforcePromotedGate:true,requiredPromotedCardNames:[...names]});
  if(result.structuralErrors.length) throw new Error(result.structuralErrors.join("; "));
  artifact.summary={...baseline.summary,verifiedPromotedCount:result.verifiedPromotedCount,promotedDebtCount:result.promotedDebtCount,fetchedThisRun:observations.length,replayedThisRun:observations.length};
  return {artifact,result};
}

export function buildReleaseIntegration() {
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
  const directory=path.join(path.dirname(APPROVED_ACQUISITION_LEDGER),"release-evidence-package");
  const read=(file)=>JSON.parse(fs.readFileSync(file));
  const manifest=read(path.join(directory,"manifest.json"));
  const expected="ec8f334e00e8080d74a8c7fdc798b6c86f69e51c49fae4d2d06a615558eb9d39";
  if(manifest.manifestHash!==expected) throw new Error("unrecognized prepared release manifest");
  const evidencePath=path.join(root,"catalog/evidence/rewards-evidence-observations.json");
  const backup=path.join(directory,"backups/rewards-evidence-observations.json");
  const baselineBytes=fs.readFileSync(fs.existsSync(backup)?backup:evidencePath);
  const inputPins=Object.fromEntries(Object.keys(manifest.inputs).map(name=>[name,digest(name==="catalog/evidence/rewards-evidence-observations.json"?baselineBytes:fs.readFileSync(path.resolve(root,name)))]));
  const ledgerBytes=fs.readFileSync(APPROVED_ACQUISITION_LEDGER);
  const state=acquisitionState(APPROVED_ACQUISITION_LEDGER);
  const head=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();
  verifyManifest(manifest,inputPins,head,ledgerBytes,state);
  const ledger=ledgerBytes.toString().trimEnd().split("\n").map(JSON.parse);
  const catalog=read(path.join(root,"public/data/catalog.json"));
  const targets=buildRewardsEvidenceTargets(catalog);
  const observations=[];
  const provenance=[];
  let priorStarts=397;
  for(const [index,group] of manifest.selection.rewards.entries()) {
    for(const target of group.targets) if(JSON.stringify(target)!==JSON.stringify(targets.find(t=>t.cardName===target.cardName))) throw new Error("prepared target drift");
    const file=path.join(directory,`capture-${index}.json`);
    const payload=read(file);
    if(payload.before.starts!==priorStarts) throw new Error("acquisition sequence gap");
    priorStarts=payload.after.starts;
    observations.push(...validateReleaseCapture(payload,group,index,manifest.manifestHash,ledger));
    provenance.push({index,captureFile:path.basename(file),sha256:digest(fs.readFileSync(file)),rawHashes:payload.captures.map(c=>c.sha256),observedAt:payload.observations.map(o=>o.observedAt)});
  }
  if(state.starts!==priorStarts) throw new Error("unreconciled acquisition starts");
  const now=observations.map(o=>o.observedAt).sort().at(-1);
  const {artifact,result}=integrateReleaseObservations(JSON.parse(baselineBytes),observations,catalog,now);
  const outputBytes=JSON.stringify(artifact,null,2)+"\n";
  const currentHash=digest(fs.readFileSync(evidencePath));
  if(currentHash!==digest(baselineBytes)&&currentHash!==digest(outputBytes)&&currentHash!=="c0bb17fbecaf391fb65fff722b7bf5e3a31a291928a34337fb72c95886c0297a") throw new Error("evidence changed outside this package");
  return {artifact,result,provenance,evidencePath,backup,baselineBytes,outputBytes,directory,state,manifestHash:manifest.manifestHash};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const built=buildReleaseIntegration();
  if(process.argv.includes("--write")) {
    if(!fs.existsSync(built.backup)) fs.copyFileSync(built.evidencePath,built.backup,fs.constants.COPYFILE_EXCL);
    writeRewardsEvidenceArtifactAtomically(built.evidencePath,built.artifact);
  } else if(process.argv.includes("--candidate")) {
    writeRewardsEvidenceArtifactAtomically(path.join(built.directory,"rewards-evidence.expected.json"),built.artifact);
  }
  console.log(JSON.stringify({manifestHash:built.manifestHash,beforeHash:digest(built.baselineBytes),afterHash:digest(built.outputBytes),state:built.state,provenance:built.provenance,result:built.result},null,2));
}
