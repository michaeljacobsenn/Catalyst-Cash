import { retainedCensusChain } from "./test-helpers/census-retained-chain.mjs";
import { V42_CHAIN_POLICY } from "./catalog-census-material-bonus-authorization.mjs";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { sha256Canonical } from "./catalog-maintenance-adapter-contracts.mjs";
import { V41_CHAIN_POLICY, V41_AUTHORIZED_HASH } from "./catalog-census-source-refresh-authorization.mjs";
import { preflightExactCatalogCensusSourcePolicy, reproduceExactCatalogCensusSource, validateCatalogCensusRoleMigration } from "./catalog-census-role-migration.mjs";
const root = path.resolve(import.meta.dirname, "..");
const read = relative => { const rawBytes = fs.readFileSync(path.join(root, relative)); return { artifact: JSON.parse(rawBytes), rawBytes }; };
const candidate = read("catalog/census-role-migration-v41.1.json").artifact;
const previous = read(V41_CHAIN_POLICY.artifactPath);
const gitJson = (relative,ref=V41_CHAIN_POLICY.sourceCommit) => JSON.parse(execFileSync("git", ["show", ref + ":" + relative], {cwd:root,encoding:"utf8",maxBuffer:8*1024*1024}));
const oldCatalog = gitJson("public/data/catalog.json");
// The v41 facts remain tested against their exact committed target after newer successors.
const currentCatalog = gitJson("public/data/catalog.json",V42_CHAIN_POLICY.sourceCommit);
function validate(artifact = candidate, options = {}) { return validateCatalogCensusRoleMigration({artifact,predecessorArtifact:previous.artifact,predecessorRawBytes:previous.rawBytes,resolveChainedArtifact:read,...options}); }
function rehash(artifact) { const {artifactCanonicalHash:_ignored,...base} = artifact; return {...base,artifactCanonicalHash:sha256Canonical(base)}; }
describe("exact source-backed unchanged offers and Hinge destination successor", () => {
  it("retains the exact source-backed v41 predecessor beneath the material successor", () => {
    expect(retainedCensusChain(root)).toMatchObject({ errors: [], paths: expect.arrayContaining(["catalog/census-role-migration-v41.1.json"]) });
    expect(candidate.artifactCanonicalHash).toBe(V41_AUTHORIZED_HASH);
    expect(validate()).toEqual([]);
    expect(candidate.reconciliation).toMatchObject({sourceUnitCount:15715,targetUnitCount:15715,unchangedUnitCount:15639,mappedUnitCount:76,identityMappedUnitCount:10,collapsedSourceUnitCount:0,addedUnitCount:0,removedUnitCount:0});
  });
  it("changes exactly nine bonus review dates while preserving every numeric term and identity", () => {
    const prior = new Map(oldCatalog.PUBLIC_WELCOME_BONUSES.map(row=>[row.id,row]));
    const changed = currentCatalog.PUBLIC_WELCOME_BONUSES.filter(row=>JSON.stringify(row)!==JSON.stringify(prior.get(row.id)));
    expect(changed).toHaveLength(9);
    expect(changed.map(row=>row.id).sort()).toEqual([
      "bonus:us-bank-triple-cash-business-750-6000-180", "bonus:chase-marriott-bonvoy-bountiful-85000-4000-90", "bonus:chase-southwest-performance-business-80000-5000-90", "bonus:becu-cash-back-200-2000-90", "bonus:td-cash-200-1000-90", "bonus:td-double-up-200-1500-90", "bonus:barclays-emirates-premium-70000-3000-90", "bonus:barclays-emirates-rewards-40000-3000-90", "bonus:barclays-jetblue-10000-1000-90",
    ].sort());
    for (const row of changed) expect(row).toEqual({...prior.get(row.id),verifiedAt:"2026-10-04"});
    expect(currentCatalog.version).toBe(oldCatalog.version);
    expect(currentCatalog.generatedAt).toBe(oldCatalog.generatedAt);
    expect(currentCatalog.REWARDS_CATALOG).toEqual(oldCatalog.REWARDS_CATALOG);
  });
  it("replaces only Hinge with the source-identified current article and preserves all other observations", () => {
    const url = "https://help.hinge.co/hc/en-us/articles/36311108859411-Adjusting-or-Canceling-Your-Subscription";
    expect(currentCatalog.CANCELLATION_LINKS).toEqual({...oldCatalog.CANCELLATION_LINKS,hinge:url});
    const prior = gitJson("catalog/evidence/cancellation-link-observations.json");
    const current = gitJson("catalog/evidence/cancellation-link-observations.json",V42_CHAIN_POLICY.sourceCommit);
    expect(current.observations.filter(row=>!row.aliases.includes("hinge"))).toEqual(prior.observations.filter(row=>!row.aliases.includes("hinge")));
    expect(current.observations.find(row=>row.aliases.includes("hinge"))).toMatchObject({url,httpStatus:200,reachability:"REACHABLE",cancellationFlowProof:"NOT_REVIEWED"});
    expect(current.summary.reachability.BROKEN).toBeUndefined();
    expect(current.summary.cancellationFlowProof.NOT_REVIEWED).toBe(137);
    expect(current.observations.every(row=>row.cancellationFlowProof==="NOT_REVIEWED")).toBe(true);
  });
  it.each([
    artifact=>{artifact.identityMappings[0].target.valueHash="0".repeat(64);},
    artifact=>{artifact.identityMappings.pop();},
    artifact=>{artifact.reconciliation.removedUnitCount=1;},
    artifact=>{artifact.sourceAttestation.sourceCommit="a".repeat(40);},
  ])("rejects evidence, accounting or source tampering after self rehash", change => {
    const altered=structuredClone(candidate);change(altered);
    expect(validate(rehash(altered))).toContain("SOURCE_CENSUS_REFRESH_EXACT_AUTHORIZATION_MISMATCH");
  });
  it("rejects changed retained predecessor bytes",()=>{
    expect(validate(candidate,{predecessorRawBytes:Buffer.concat([previous.rawBytes,Buffer.from(" ")])})).toContain("predecessorAttestation:RAW_HASH_MISMATCH");
  });
  it("authenticates exact source before any subprocess",()=>{
    const altered=structuredClone(candidate);altered.sourceAttestation.surfaceContractSha256="0".repeat(64);
    expect(preflightExactCatalogCensusSourcePolicy({artifact:altered}).ok).toBe(false);
    const stages=[];expect(reproduceExactCatalogCensusSource({artifact:altered,root,onSubprocess:stage=>stages.push(stage)}).ok).toBe(false);expect(stages).toEqual([]);
  });
});
