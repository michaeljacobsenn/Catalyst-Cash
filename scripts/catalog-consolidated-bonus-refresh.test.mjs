import { V44_CHAIN_POLICY, readV19_6CompleteSelector } from "./catalog-next-bonus-authorization.mjs";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { extractCatalogRecordSelectors, deriveExternalRecordRows, validateCatalogRecordResults } from "./catalog-record-census.mjs";
import { auditRecordMaintenanceReclassification } from "./catalog-record-maintenance-reclassification.mjs";
import { auditAdoptedRecordSupersessions } from "./catalog-record-supersession.mjs";
import { buildTypedRecordAdapterAudit } from "./catalog-typed-record-adapters.mjs";
import { V43_ID, V43_AUTHORIZED_HASH, V43_CHAIN_POLICY, V19_6_ID, V19_6_AUTHORIZED_HASH, V19_5_COMPLETE_SELECTOR, readV19_5CompleteSelector } from "./catalog-consolidated-bonus-authorization.mjs";
import { preflightExactCatalogCensusSourcePolicy, reproduceExactCatalogCensusSource, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
const root=path.resolve(import.meta.dirname,"..");
const read=p=>fs.readFileSync(path.join(root,p));
const json=p=>JSON.parse(read(p));
const sourceCatalog=JSON.parse(execFileSync("git",["show",V43_CHAIN_POLICY.sourceCommit+":public/data/catalog.json"],{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024}));
const historical=readV19_6CompleteSelector(read);
const current=JSON.parse(execFileSync("git",["show",V44_CHAIN_POLICY.sourceCommit+":public/data/catalog.json"],{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024}));
const selected=await extractCatalogRecordSelectors({root});
selected.registry=historical.registry;selected.selectorResults["public-welcome-bonuses-v1"]=historical.selectorResult;
const adopted=["catalog-record-supersession-v19.2","catalog-record-supersession-v19.3","catalog-record-supersession-v19.5",V19_6_ID];
const artifact=json("catalog/census-role-migration-v43.1.json");
const previousBytes=read(V43_CHAIN_POLICY.artifactPath);
const previous=JSON.parse(previousBytes);
const pairs=[
 ["td-business-solutions-400-3000-90","td-business-solutions-250-1500-90",250,1500],
 ["chase-ihg-premier-business-140000-4000-90","chase-ihg-business-190000-5000-90",190000,5000],
 ["chase-southwest-premier-business-60000-3000-90","chase-southwest-premier-business-80000-3000-90",80000,3000],
 ["chase-united-business-100000-5000-90","chase-united-business-90000-5000-90",90000,5000],
 ["chase-united-club-business-100000-5000-90","chase-united-club-business-90000-5000-90",90000,5000],
 ["chase-united-explorer-50000-3000-90","chase-united-explorer-70000-3000-90",70000,3000],
 ["chase-united-quest-60000-4000-90","chase-united-quest-80000-4000-90",80000,4000],
 ["chase-united-gateway-30000-1000-90","chase-united-gateway-40000-1000-90",40000,1000],
 ["chase-united-club-infinite-80000-5000-90","chase-united-club-90000-5000-90",90000,5000],
 ["chase-aeroplan-60000-3000-90","chase-aeroplan-75000-4000-90",75000,4000],
];
const reviews=["bonus:barclays-wyndham-earner-business-45000-3000-90","bonus:citi-aadvantage-mileup-15000-500-90"];
const byId=new Map(current.PUBLIC_WELCOME_BONUSES.map(r=>[r.id,r]));
const validate=a=>validateCatalogCensusRoleMigration({artifact:a,predecessorArtifact:previous,predecessorRawBytes:previousBytes,resolveChainedArtifact:p=>({artifact:json(p),rawBytes:read(p)})});
const rehash=a=>{const {artifactCanonicalHash:_ignored,...base}=a;return {...base,artifactCanonicalHash:sha256Canonical(base)};};
describe("consolidated exact source-backed bonus correction",()=>{
 it("retains ten old identities and accounts for every added unit",()=>{
  expect(artifact.migrationId).toBe(V43_ID);expect(artifact.artifactCanonicalHash).toBe(V43_AUTHORIZED_HASH);expect(validate(artifact)).toEqual([]);
  expect(artifact.reconciliation).toMatchObject({sourceUnitCount:15723,targetUnitCount:15743,identityMappedUnitCount:12,collapsedSourceUnitCount:20,addedUnitCount:40,removedUnitCount:0});
  expect(artifact.identityMappings.filter(r=>r.reasons.includes("RECORD_TOMBSTONE"))).toHaveLength(10);
  expect(artifact.additions.filter(r=>r.reason==="NEW_SUPERSEDING_RECORD")).toHaveLength(10);
 });
 it("changes only ten material offers and two explicitly scoped component reviews",()=>{
  const prior=new Map(sourceCatalog.PUBLIC_WELCOME_BONUSES.map(r=>[r.id,r]));
  expect([...prior.keys()].filter(id=>!byId.has(id)).sort()).toEqual(pairs.map(r=>"bonus:"+r[0]).sort());
  expect([...byId.keys()].filter(id=>!prior.has(id)).sort()).toEqual(pairs.map(r=>"bonus:"+r[1]).sort());
  for(const [oldId,newId,amount,spend] of pairs){
   const before=prior.get("bonus:"+oldId);const after=byId.get("bonus:"+newId);
   expect(after).toMatchObject({rewardAmount:amount,spendRequired:spend,spendWindowDays:90,verifiedAt:oldId.includes("ihg")?"2026-10-05":"2026-10-04",supersedesId:before.id});
   const allowed=["id","rewardAmount","spendRequired","verifiedAt","notes","supersedesId",...(oldId.includes("ihg")?["cardName","title","source","cardMatchers"]:oldId.includes("club-infinite")?["cardName","cardMatchers"]:[])];
   const exclude=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!allowed.includes(k)));expect(exclude(after)).toEqual(exclude(before));
   expect(selected.selectorResults["public-welcome-bonuses-v1"].records.find(r=>r.recordId===before.id)).toMatchObject({tombstone:true,value:{id:before.id,status:"retired"}});
  }
  for(const [id,row] of byId)if(prior.has(id)){const before=prior.get(id);if(reviews.includes(id)){const {notes:_notes,verifiedAt:_date,...terms}=row;const {notes:_beforeNotes,verifiedAt:_beforeDate,...expected}=before;expect(terms).toEqual(expected);expect(row.verifiedAt).toBe("2026-10-04");}else expect(row).toEqual(before);}
  expect(current).toEqual(JSON.parse(execFileSync("git",["show",V44_CHAIN_POLICY.sourceCommit+":site/data/catalog.json"],{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024})));expect({...current,PUBLIC_WELCOME_BONUSES:sourceCatalog.PUBLIC_WELCOME_BONUSES}).toEqual(sourceCatalog);
 });
 it("keeps conditional miles, status points, hotel tier and credit out of base quantities",()=>{
  for(const [,id] of pairs.filter(r=>r[0].includes("united"))){expect(byId.get("bonus:"+id).notes).toContain("10,000 miles");expect(byId.get("bonus:"+id).notes).toContain("not represented");expect(byId.get("bonus:"+id).notes).toContain("six months");}
  expect(byId.get("bonus:chase-united-quest-80000-4000-90").notes).toContain("500 PQP after first purchase");
  expect(byId.get("bonus:chase-aeroplan-75000-4000-90").notes).toContain("40,000 points after $20,000");
  expect(byId.get(reviews[0]).notes).toContain("55,000 points after $500");expect(byId.get(reviews[0]).notes).toContain("Timeshare down payment");
  expect(byId.get(reviews[1]).notes).toContain("$100 statement credit is not represented");
 });
 it("preserves legacy identity aliases while binding the actual current product",()=>{
  const ihg=byId.get("bonus:chase-ihg-business-190000-5000-90");expect(ihg).toMatchObject({cardName:"IHG One Rewards Business",source:"https://creditcards.chase.com/business-credit-cards/IHG/business"});
  expect(ihg.cardMatchers[0].names).toEqual(["IHG One Rewards Premier Business","IHG Premier Business","IHG One Rewards Business","IHG One Rewards Business Credit Card"]);
  const club=byId.get("bonus:chase-united-club-90000-5000-90");expect(club.cardName).toBe("United Club");expect(club.cardMatchers[0].names).toContain("United Club Infinite");expect(club.cardMatchers[0].names).toContain("United Club");
 });
 it("qualifies all 2047 typed records with immutable predecessor membership",async()=>{
  expect(selected.errors).toEqual([]);const audit=await auditRecordMaintenanceReclassification({root,...selected,adoptedSupersessions:adopted});expect(audit.errors).toEqual([]);expect(audit.targetExternalRecordCount).toBe(2047);expect(audit.supersessions.replacementRecordCount).toBe(21);expect(audit.activations.activatedRecordCount).toBe(2);
  const rows=deriveExternalRecordRows(selected.registry,selected.selectorResults);expect(rows).toHaveLength(2047);expect(validateCatalogRecordResults({root,...selected,contract:json("catalog/surface-contract.json")}).errors).toEqual([]);expect(buildTypedRecordAdapterAudit({records:rows,pins:json(selected.registry.typedRecordAdapterPinsPath)}).errors).toEqual([]);expect(json("catalog/record-supersession-v19.6.json").artifactCanonicalHash).toBe(V19_6_AUTHORIZED_HASH);
  expect(readV19_5CompleteSelector(read).selectorResult.records).toHaveLength(149);
 });
 it("rejects historical selector modification with zero replacement credit",()=>{const result=auditAdoptedRecordSupersessions({root,...selected,adopted,readFile:p=>p===V19_5_COMPLETE_SELECTOR.path?Buffer.concat([read(p),Buffer.from(" ")]):read(p)});expect(result.errors).toContain("MATERIAL_PREDECESSOR_SELECTOR_HASH_MISMATCH");expect(result.replacementRecordCount).toBe(0);});
 it.each([a=>{a.supersessions[0].evidence.sha256="0".repeat(64);},a=>{a.supersessions[0].replacementRecordId=a.supersessions[1].replacementRecordId;},a=>{a.selector.successorPins.expectedCount++;}])("rejects modified record evidence even after self rehash",change=>{const p="catalog/record-supersession-v19.6.json";const a=json(p);change(a);const result=auditAdoptedRecordSupersessions({root,...selected,adopted,readFile:file=>file===p?Buffer.from(JSON.stringify(rehash(a))):read(file)});expect(result.errors).toContain(V19_6_ID+":CONSOLIDATED_RECORD_EXACT_AUTHORIZATION_MISMATCH");expect(result.replacementRecordCount).toBe(0);});
 it.each([a=>{a.identityMappings[0].target.valueHash="0".repeat(64);},a=>{a.additions.pop();},a=>{a.collapseMappings.pop();},a=>{a.reconciliation.removedUnitCount=1;}])("rejects census tampering even after self rehash",change=>{const a=structuredClone(artifact);change(a);expect(validate(rehash(a))).toContain("CONSOLIDATED_CENSUS_EXACT_AUTHORIZATION_MISMATCH");});
 it("refuses untrusted source pins before invoking a subprocess",()=>{const a=structuredClone(artifact);a.sourceAttestation.sourceCommit="a".repeat(40);expect(preflightExactCatalogCensusSourcePolicy({artifact:a}).ok).toBe(false);const stages=[];expect(reproduceExactCatalogCensusSource({artifact:a,root,onSubprocess:s=>stages.push(s)}).ok).toBe(false);expect(stages).toEqual([]);});
 it("refuses reordered and disconnected candidate adoption",()=>{for(const order of [[...adopted.slice(0,2),V19_6_ID,adopted[2]],adopted.filter(id=>id!==adopted[2])]){const result=auditAdoptedRecordSupersessions({root,...selected,adopted:order});expect(result.errors.length).toBeGreaterThan(0);expect(result.replacementRecordCount).toBe(0);}});
});
