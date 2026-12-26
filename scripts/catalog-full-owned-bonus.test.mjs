import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {execFileSync} from "node:child_process";
import {afterEach,describe,expect,it} from "vitest";
import {sha256Canonical} from "./catalog-maintenance-adapter-contracts.mjs";
import {loadBundledRewardsPayload} from "./sync-rewards-catalog.mjs";
import {extractCatalogRecordSelectors,deriveExternalRecordRows,validateCatalogRecordResults} from "./catalog-record-census.mjs";
import {auditRecordMaintenanceReclassification} from "./catalog-record-maintenance-reclassification.mjs";
import {auditAdoptedRecordSupersessions} from "./catalog-record-supersession.mjs";
import {buildTypedRecordAdapterAudit} from "./catalog-typed-record-adapters.mjs";
import {V46_ID,V46_AUTHORIZED_HASH,V46_CHAIN_POLICY,V19_8_ID,V19_8_AUTHORIZED_HASH,V19_7_V45_COMPLETE_SELECTOR,readV19_7V45CompleteSelector} from "./catalog-full-owned-bonus-authorization.mjs";
import {preflightExactCatalogCensusSourcePolicy,reproduceExactCatalogCensusSource,validateCatalogCensusRoleMigration} from "./catalog-census-role-migration.mjs";
const root=path.resolve(import.meta.dirname,"..");const read=p=>fs.readFileSync(path.join(root,p));const json=p=>JSON.parse(read(p));
const source=JSON.parse(execFileSync("git",["show",V46_CHAIN_POLICY.sourceCommit+":public/data/catalog.json"],{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024}));
const FROZEN_TARGET = "6400ec67910604e290b6cacbc119b94c5b235615";
const FROZEN_TARGET_SHA256 = "e7157c2a90c085f1f868c6d8485f92d6b9a5868e1404dc89768a9865db6f60c7";
const MIRROR_TARGET = "c2cb119d6417d95ec3252590d2bd1648dac2c2eb";
const MIRROR_TARGET_SHA256 = "b5f5e74896fc2c70eae314f9921fb54cc4140e52f62c90784f9b91f8c097bce4";
function readPinnedCatalog(commit, expectedHash, relative = "public/data/catalog.json") {
  const bytes = execFileSync("/usr/bin/git", ["show", commit + ":" + relative], {
    cwd: root, maxBuffer: 8 * 1024 * 1024, timeout: 15000,
    env: { PATH: "/usr/bin:/bin", GIT_NO_REPLACE_OBJECTS: "1",
      GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== expectedHash) {
    throw new Error("owned bonus frozen catalog bytes differ");
  }
  return JSON.parse(bytes.toString("utf8"));
}
// The exact V46 bonus change is tested against its immutable target.
// Current mirror checks prove serialization consistency only; retained evidence
// remains subject to separate stale-source and evaluator-identity refusals.
const current=readPinnedCatalog(FROZEN_TARGET,FROZEN_TARGET_SHA256);const before=new Map(source.PUBLIC_WELCOME_BONUSES.map(r=>[r.id,r]));const after=new Map(current.PUBLIC_WELCOME_BONUSES.map(r=>[r.id,r]));
const selected=await extractCatalogRecordSelectors({root});const adopted=["catalog-record-supersession-v19.2","catalog-record-supersession-v19.3","catalog-record-supersession-v19.5","catalog-record-supersession-v19.6","catalog-record-supersession-v19.7",V19_8_ID];
const artifact=json("catalog/census-role-migration-v46.1.json");const previousBytes=read(V46_CHAIN_POLICY.artifactPath);const previous=JSON.parse(previousBytes);
const pairs=[["amex-marriott-brilliant-150000-8000-180","amex-marriott-brilliant-100000-6000-180",100000,6000],["amex-marriott-bevy-135000-7000-180","amex-marriott-bevy-85000-5000-180",85000,5000]];
const reviews=["bonus:bofa-business-advantage-unlimited-cash-500-5000-90","bonus:bofa-business-advantage-customized-cash-500-5000-90","bonus:bofa-business-advantage-travel-50000-5000-90"];
const validate=a=>validateCatalogCensusRoleMigration({artifact:a,predecessorArtifact:previous,predecessorRawBytes:previousBytes,resolveChainedArtifact:p=>({artifact:json(p),rawBytes:read(p)})});
const rehash=a=>{const {artifactCanonicalHash:_ignored,...base}=a;return {...base,artifactCanonicalHash:sha256Canonical(base)}};
const temporaryRoots=[];
afterEach(()=>{for(const directory of temporaryRoots.splice(0))fs.rmSync(directory,{recursive:true,force:true})});
async function assertCurrentMirrors(physicalRoot){
  const acceptedMirror=readPinnedCatalog(MIRROR_TARGET,MIRROR_TARGET_SHA256);
  const expectedCurrent={...current,REWARDS_EVIDENCE:acceptedMirror.REWARDS_EVIDENCE};
  expect(acceptedMirror).toEqual(expectedCurrent);
  // ClassPass moved its cancellation page after this mirror was accepted; the old address returns 404.
  const superseded={classpass:"https://help.classpass.com/hc/en-us/articles/204578119-How-do-I-cancel-my-ClassPass-membership"};
  const publicBytes=fs.readFileSync(path.join(physicalRoot,"public/data/catalog.json"));
  const siteBytes=fs.readFileSync(path.join(physicalRoot,"site/data/catalog.json"));
  const live=JSON.parse(publicBytes);
  expect(acceptedMirror.CANCELLATION_LINKS.classpass).not.toBe(superseded.classpass);
  const expectedLive={...expectedCurrent,CANCELLATION_LINKS:{...expectedCurrent.CANCELLATION_LINKS,...superseded}};
  expect(live).toEqual(expectedLive);
  expect(JSON.parse(siteBytes)).toEqual(expectedLive);
  expect(publicBytes.equals(siteBytes)).toBe(true);
  const bundled=await loadBundledRewardsPayload(root);
  expect(live.REWARDS_EVIDENCE).toEqual(bundled.REWARDS_EVIDENCE);
  expect(live.PUBLIC_WELCOME_BONUSES).toEqual(current.PUBLIC_WELCOME_BONUSES);
}
describe("exact product-owned Marriott and Bank of America bonus source review",()=>{
 it("retains both old identities and no removed census units",()=>{expect(artifact.migrationId).toBe(V46_ID);expect(artifact.artifactCanonicalHash).toBe(V46_AUTHORIZED_HASH);expect(validate(artifact)).toEqual([]);expect(artifact.reconciliation).toMatchObject({sourceUnitCount:15784,identityMappedUnitCount:5,collapsedSourceUnitCount:4,removedUnitCount:0});expect(artifact.identityMappings.filter(r=>r.reasons.includes("RECORD_TOMBSTONE"))).toHaveLength(2);expect(artifact.additions.filter(r=>r.reason==="NEW_SUPERSEDING_RECORD")).toHaveLength(2)});
 it("replaces staged Marriott offers with current product-owned base offers",()=>{for(const [oldId,newId,rewardAmount,spendRequired]of pairs){const prior=before.get("bonus:"+oldId),row=after.get("bonus:"+newId);expect(prior.spendStages).toHaveLength(2);expect(row).toMatchObject({rewardAmount,spendRequired,rewardCurrency:"MARRIOTT_BONVOY",spendWindowDays:180,verifiedAt:"2026-10-05",supersedesId:prior.id});expect(row).not.toHaveProperty("spendStages");expect(after.has(prior.id)).toBe(false);const keep=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!["id","rewardAmount","spendRequired","spendStages","verifiedAt","notes","supersedesId"].includes(k)));expect(keep(row)).toEqual(keep(prior));expect(selected.selectorResults["public-welcome-bonuses-v1"].records.find(r=>r.recordId===prior.id)).toMatchObject({tombstone:true,value:{id:prior.id,status:"retired"}})}});
 it("preserves exact Bofa reward and spend while retaining online-only qualifiers",()=>{for(const id of reviews){const prior=before.get(id),row=after.get(id);const keep=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!["verifiedAt","notes"].includes(k)));expect(keep(row)).toEqual(keep(prior));expect(row.verifiedAt).toBe("2026-10-05");expect(row.notes).toContain("online-only")}expect(after.get(reviews[2]).notes).toContain("card-specific");expect(after.get(reviews[2]).notes).toContain("family-page modal differs")});
 it("preserves every unrelated row and payload field with exact mirrors",()=>{expect([...before.keys()].filter(id=>!after.has(id)).sort()).toEqual(pairs.map(r=>"bonus:"+r[0]).sort());expect([...after.keys()].filter(id=>!before.has(id)).sort()).toEqual(pairs.map(r=>"bonus:"+r[1]).sort());for(const [id,row]of after)if(before.has(id)&&!reviews.includes(id))expect(row).toEqual(before.get(id));expect(current).toEqual(readPinnedCatalog(FROZEN_TARGET,FROZEN_TARGET_SHA256,"site/data/catalog.json"));expect({...current,PUBLIC_WELCOME_BONUSES:source.PUBLIC_WELCOME_BONUSES}).toEqual(source)});
 it("proves the actual current mirrors differ only by the exact separately adopted bundled evidence",async()=>{
  await assertCurrentMirrors(root);
 });
 it.each([
  ["unrelated payload drift",directory=>{
    const file=path.join(directory,"public/data/catalog.json");
    const payload=JSON.parse(fs.readFileSync(file));
    payload.VALUATIONS.CASH+=1;
    fs.writeFileSync(file,JSON.stringify(payload));
  }],
  ["evidence field drift",directory=>{
    const file=path.join(directory,"public/data/catalog.json");
    const payload=JSON.parse(fs.readFileSync(file));
    payload.REWARDS_EVIDENCE={...payload.REWARDS_EVIDENCE,unexpectedField:true};
    fs.writeFileSync(file,JSON.stringify(payload));
  }],
  ["mirror byte divergence",directory=>{
    fs.appendFileSync(path.join(directory,"site/data/catalog.json")," ");
  }],
 ])("refuses actual physical %s",async(_name,change)=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"catalyst-bonus-mirror-test-"));
  temporaryRoots.push(directory);
  for(const relative of ["public/data/catalog.json","site/data/catalog.json"]){
    const target=path.join(directory,relative);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,read(relative));
  }
  change(directory);
  await expect(assertCurrentMirrors(directory)).rejects.toThrow();
 });
 it.each([
  [FROZEN_TARGET,"0".repeat(64)],
  [MIRROR_TARGET,FROZEN_TARGET_SHA256],
  ["0".repeat(40),FROZEN_TARGET_SHA256],
 ])("refuses wrong bytes or an unavailable frozen object %s",(commit,expectedHash)=>{
  expect(()=>readPinnedCatalog(commit,expectedHash)).toThrow();
 });
 it("qualifies all 2059 exact records and authenticated prior 169 identities",async()=>{expect(selected.errors).toEqual([]);const result=await auditRecordMaintenanceReclassification({root,...selected,adoptedSupersessions:adopted});expect(result.errors).toEqual([]);expect(result.targetExternalRecordCount).toBe(2059);expect(result.supersessions.replacementRecordCount).toBe(33);const rows=deriveExternalRecordRows(selected.registry,selected.selectorResults);expect(rows).toHaveLength(2059);expect(validateCatalogRecordResults({root,...selected,contract:json("catalog/surface-contract.json")}).errors).toEqual([]);expect(buildTypedRecordAdapterAudit({records:rows,pins:json(selected.registry.typedRecordAdapterPinsPath)}).errors).toEqual([]);expect(json("catalog/record-supersession-v19.8.json").artifactCanonicalHash).toBe(V19_8_AUTHORIZED_HASH);const previous=readV19_7V45CompleteSelector(read);expect(previous.selectorResult.records).toHaveLength(169);for(const [oldId]of pairs)expect(previous.selectorResult.records.find(r=>r.recordId==="bonus:"+oldId).value).toEqual(before.get("bonus:"+oldId))});
 it("refuses changed historical fixture bytes with zero credit",()=>{const result=auditAdoptedRecordSupersessions({root,...selected,adopted,readFile:p=>p===V19_7_V45_COMPLETE_SELECTOR.path?Buffer.concat([read(p),Buffer.from(" ")]):read(p)});expect(result.errors).toContain("FULL_OWNED_PREDECESSOR_SELECTOR_HASH_MISMATCH");expect(result.replacementRecordCount).toBe(0)});
 it.each([a=>{a.supersessions[0].evidence.sha256="0".repeat(64)},a=>{a.supersessions[0].replacementRecordId=a.supersessions[1].replacementRecordId},a=>{a.selector.successorPins.expectedCount++}])("refuses self-rehashed record tampering",change=>{const p="catalog/record-supersession-v19.8.json",a=json(p);change(a);const result=auditAdoptedRecordSupersessions({root,...selected,adopted,readFile:file=>file===p?Buffer.from(JSON.stringify(rehash(a))):read(file)});expect(result.errors).toContain(V19_8_ID+":FULL_OWNED_RECORD_EXACT_AUTHORIZATION_MISMATCH");expect(result.replacementRecordCount).toBe(0)});
 it.each([a=>{a.identityMappings[0].target.valueHash="0".repeat(64)},a=>{a.additions.pop()},a=>{a.collapseMappings.pop()},a=>{a.reconciliation.removedUnitCount=1}])("refuses self-rehashed census tampering",change=>{const a=structuredClone(artifact);change(a);expect(validate(rehash(a))).toContain("FULL_OWNED_CENSUS_EXACT_AUTHORIZATION_MISMATCH")});
 it("rejects untrusted source pins before any subprocess",()=>{const a=structuredClone(artifact);a.sourceAttestation.sourceCommit="a".repeat(40);expect(preflightExactCatalogCensusSourcePolicy({artifact:a}).ok).toBe(false);const stages=[];expect(reproduceExactCatalogCensusSource({artifact:a,root,onSubprocess:s=>stages.push(s)}).ok).toBe(false);expect(stages).toEqual([])});
 it("rejects reordered or disconnected successor adoption",()=>{for(const order of [[...adopted.slice(0,4),V19_8_ID,adopted[4]],adopted.filter(id=>id!==adopted[4])]){const result=auditAdoptedRecordSupersessions({root,...selected,adopted:order});expect(result.errors.length).toBeGreaterThan(0);expect(result.replacementRecordCount).toBe(0)}});
});
