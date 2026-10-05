import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { extractCatalogRecordSelectors, deriveExternalRecordRows, validateCatalogRecordResults } from "./catalog-record-census.mjs";
import { auditRecordMaintenanceReclassification } from "./catalog-record-maintenance-reclassification.mjs";
import { auditAdoptedRecordSupersessions } from "./catalog-record-supersession.mjs";
import { buildTypedRecordAdapterAudit } from "./catalog-typed-record-adapters.mjs";
import { V19_5_ID, V19_5_AUTHORIZED_HASH, V19_4_COMPLETE_SELECTOR } from "./catalog-record-material-refresh-authorization.mjs";
import { V42_ID, V42_AUTHORIZED_HASH, V42_CHAIN_POLICY } from "./catalog-census-material-bonus-authorization.mjs";
import { preflightExactCatalogCensusSourcePolicy, reproduceExactCatalogCensusSource, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
import { V43_CHAIN_POLICY, readV19_5CompleteSelector } from "./catalog-consolidated-bonus-authorization.mjs";
const root=path.resolve(import.meta.dirname,"..");
const read=relative=>fs.readFileSync(path.join(root,relative));
const json=relative=>JSON.parse(read(relative));
const sourceCatalog=JSON.parse(execFileSync("git",["show",V42_CHAIN_POLICY.sourceCommit+":public/data/catalog.json"],{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024}));
const current=JSON.parse(execFileSync("git",["show",V43_CHAIN_POLICY.sourceCommit+":public/data/catalog.json"],{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024}));
const historical=readV19_5CompleteSelector(read);
const extracted=await extractCatalogRecordSelectors({root});
const selected={...extracted,registry:historical.registry,selectorResults:{...extracted.selectorResults,"public-welcome-bonuses-v1":historical.selectorResult}};
const adopted=["catalog-record-supersession-v19.2","catalog-record-supersession-v19.3",V19_5_ID];
const artifact=json("catalog/census-role-migration-v42.1.json");
const previousBytes=read(V42_CHAIN_POLICY.artifactPath);
const previous=JSON.parse(previousBytes);
const pairs=[
 ["us-bank-cash-plus-250-1000-90","us-bank-cash-plus-200-1000-90",200],
 ["chase-marriott-bonvoy-bold-60000-1000-90","chase-marriott-bonvoy-bold-45000-1000-90",45000],
 ["chase-ihg-premier-140000-3000-90","chase-ihg-premier-180000-3000-90",180000],
 ["chase-ihg-traveler-80000-2000-90","chase-ihg-traveler-125000-2000-90",125000],
];
const validate=candidate=>validateCatalogCensusRoleMigration({artifact:candidate,predecessorArtifact:previous,predecessorRawBytes:previousBytes,resolveChainedArtifact:relative=>({artifact:json(relative),rawBytes:read(relative)})});
const rehash=candidate=>{const {artifactCanonicalHash:_ignored,...base}=candidate;return {...base,artifactCanonicalHash:sha256Canonical(base)};};
describe("exact material bonus successor after activation",()=>{
 it("retains the exact reviewed material predecessor",()=>{
  expect(artifact.migrationId).toBe(V42_ID);expect(artifact.artifactCanonicalHash).toBe(V42_AUTHORIZED_HASH);expect(validate(artifact)).toEqual([]);
  expect(artifact.identityMappings.filter(row=>row.reasons.includes("RECORD_TOMBSTONE"))).toHaveLength(4);
  expect(artifact.additions.filter(row=>row.reason==="NEW_SUPERSEDING_RECORD")).toHaveLength(4);
  expect(artifact.reconciliation.removedUnitCount).toBe(0);
 });
 it("changes exactly four complete offers and one unchanged-terms review date",()=>{
  const prior=new Map(sourceCatalog.PUBLIC_WELCOME_BONUSES.map(row=>[row.id,row]));const target=new Map(current.PUBLIC_WELCOME_BONUSES.map(row=>[row.id,row]));
  expect([...prior.keys()].filter(id=>!target.has(id)).sort()).toEqual(pairs.map(row=>"bonus:"+row[0]).sort());
  expect([...target.keys()].filter(id=>!prior.has(id)).sort()).toEqual(pairs.map(row=>"bonus:"+row[1]).sort());
  for(const [oldId,newId,amount] of pairs){const before=prior.get("bonus:"+oldId);const after=target.get("bonus:"+newId);const {id:_id,rewardAmount:_amount,verifiedAt:_date,supersedesId:_supersedes,notes:_notes,...preserved}=after;const {id:_oldId,rewardAmount:_oldAmount,verifiedAt:_oldDate,notes:_oldNotes,...expected}=before;expect(preserved).toEqual(expected);expect(after).toMatchObject({rewardAmount:amount,verifiedAt:"2026-10-04",supersedesId:before.id});expect(selected.selectorResults["public-welcome-bonuses-v1"].records.find(row=>row.recordId===before.id)).toMatchObject({tombstone:true,value:{id:before.id,status:"retired"}});}
  for(const [id,row] of target)if(prior.has(id))expect(row).toEqual(id==="bonus:citi-double-cash-200-1500-180"?{...prior.get(id),verifiedAt:"2026-10-05"}:prior.get(id));
  expect(current).toEqual(JSON.parse(execFileSync("git",["show",V43_CHAIN_POLICY.sourceCommit+":site/data/catalog.json"],{cwd:root,encoding:"utf8",maxBuffer:8*1024*1024})));
  expect({...current,PUBLIC_WELCOME_BONUSES:sourceCatalog.PUBLIC_WELCOME_BONUSES}).toEqual(sourceCatalog);
  expect(target.get("bonus:chase-ihg-premier-business-140000-4000-90")).toEqual(prior.get("bonus:chase-ihg-premier-business-140000-4000-90"));
 });
 it("qualifies all 2037 records and unchanged adapter shapes after four retained tombstones",async()=>{
  expect(selected.errors).toEqual([]);const audit=await auditRecordMaintenanceReclassification({root,...selected,adoptedSupersessions:adopted});expect(audit.errors).toEqual([]);expect(audit.targetExternalRecordCount).toBe(2037);expect(audit.supersessions.replacementRecordCount).toBe(11);expect(audit.activations.activatedRecordCount).toBe(2);
  const rows=deriveExternalRecordRows(selected.registry,selected.selectorResults);expect(rows).toHaveLength(2037);expect(validateCatalogRecordResults({root,...selected,contract:json("catalog/surface-contract.json")}).errors).toEqual([]);expect(buildTypedRecordAdapterAudit({records:rows,pins:json(selected.registry.typedRecordAdapterPinsPath)}).errors).toEqual([]);expect(json("catalog/record-supersession-v19.5.json").artifactCanonicalHash).toBe(V19_5_AUTHORIZED_HASH);
 });
 it("rejects a modified complete historical selector with no replacement credit",()=>{
  const result=auditAdoptedRecordSupersessions({root,...selected,adopted,readFile:relative=>relative===V19_4_COMPLETE_SELECTOR.path?Buffer.concat([read(relative),Buffer.from(" ")]):read(relative)});expect(result.errors).toContain("ACTIVATED_PREDECESSOR_SELECTOR_HASH_MISMATCH");expect(result.replacementRecordCount).toBe(0);
 });
 it.each([
  candidate=>{candidate.supersessions[0].evidence.sha256="0".repeat(64);},
  candidate=>{candidate.supersessions[0].replacementRecordId=candidate.supersessions[1].replacementRecordId;},
  candidate=>{candidate.selector.successorPins.expectedCount++;},
 ])("rejects record evidence or membership tampering after self rehash",change=>{
  const relative="catalog/record-supersession-v19.5.json";const candidate=json(relative);change(candidate);
  const result=auditAdoptedRecordSupersessions({root,...selected,adopted,readFile:file=>file===relative?Buffer.from(JSON.stringify(rehash(candidate))):read(file)});
  expect(result.errors).toContain(V19_5_ID+":MATERIAL_RECORD_REFRESH_EXACT_AUTHORIZATION_MISMATCH");expect(result.replacementRecordCount).toBe(0);
 });
 it.each([
  candidate=>{candidate.identityMappings[0].target.valueHash="0".repeat(64);},
  candidate=>{candidate.additions.pop();},
  candidate=>{candidate.collapseMappings.pop();},
  candidate=>{candidate.reconciliation.removedUnitCount=1;},
 ])("rejects source or no-loss tampering even after self rehash",change=>{const candidate=structuredClone(artifact);change(candidate);expect(validate(rehash(candidate))).toContain("MATERIAL_BONUS_CENSUS_EXACT_AUTHORIZATION_MISMATCH");});
 it("rejects untrusted source pins before any subprocess",()=>{const candidate=structuredClone(artifact);candidate.sourceAttestation.sourceCommit="a".repeat(40);expect(preflightExactCatalogCensusSourcePolicy({artifact:candidate}).ok).toBe(false);const stages=[];expect(reproduceExactCatalogCensusSource({artifact:candidate,root,onSubprocess:stage=>stages.push(stage)}).ok).toBe(false);expect(stages).toEqual([]);});
 it("refuses reordered adoption and disconnected activation",()=>{const result=auditAdoptedRecordSupersessions({root,...selected,adopted:[adopted[0],V19_5_ID,adopted[1]]});expect(result.replacementRecordCount).toBe(0);expect(result.errors.length).toBeGreaterThan(0);});
});
