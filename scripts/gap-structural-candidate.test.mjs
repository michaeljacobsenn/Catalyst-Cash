import fs from "node:fs";
import {describe,it,expect} from "vitest";
import {validateCensusSupersessionAuthorization} from "./catalog-supersession-authorization.mjs";
const original=JSON.parse(fs.readFileSync(new URL("../catalog/census-role-migration-v29.1.json",import.meta.url)));
describe("exact identity-preserving v29 correction authorization",()=>{
 it("accepts only the prepared three fact bindings",()=>{expect(original.identityMappings).toHaveLength(3);expect(validateCensusSupersessionAuthorization(original)).toEqual([]);});
 for(const [name,mutate] of [
 ["forged source identity",a=>a.identityMappings[0].source.entityPath="$/forged/the athletic"],
 ["changed target surface",a=>a.identityMappings[0].target.surfaceId="REWARDS_CATALOG"],
 ["suffix-only target",a=>a.identityMappings[1].target.entityPath="$/forged/L.L.Bean Mastercard"],
 ["substituted proof reference",a=>a.identityMappings[0].rationale=a.identityMappings[0].rationale.replace(/#[a-f0-9]{64}/,"#"+"a".repeat(64))],
 ["unrelated addition",a=>a.additions.push({target:a.identityMappings[0].target,reason:"NEW_SUPERSEDING_RECORD"})],
 ["unrelated removal",a=>a.collapseMappings.push(a.identityMappings[0])],
 ["historical delisting",a=>a.delistedEntities=[]],
 ["wrong predecessor",a=>a.sourceSnapshot.sourceCommit="0".repeat(40)]
 ])it("refuses "+name,()=>{const a=structuredClone(original);mutate(a);expect(validateCensusSupersessionAuthorization(a)).not.toEqual([]);});
});
