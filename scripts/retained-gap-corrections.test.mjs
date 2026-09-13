import fs from "node:fs";
import {execFileSync} from "node:child_process";
import {describe,it,expect} from "vitest";
import {buildAthleticCorrection} from "./athletic-retained-correction.mjs";
import {buildRewardsEvidenceTargets,evaluateNormalizedRewardsCapture} from "./catalog-rewards-evidence-audit.mjs";
import {decodeNormalizedEvidenceCapture} from "./catalog-rewards-evidence-security.mjs";
const fixture=new URL("./test-fixtures/retained-evidence/",import.meta.url);
const read=p=>JSON.parse(fs.readFileSync(p));
describe("exact retained gap corrections",()=>{
 it("proves LLBean5 percent and refuses the retired4 percent contract",()=>{
  const c=read("public/data/catalog.json"),artifact=read("catalog/evidence/rewards-evidence-observations.json");
  const observation=artifact.observations.find(row=>row.cardName==="L.L.Bean Mastercard");
  const capture=decodeNormalizedEvidenceCapture(observation.evidenceCapture);
  const target=buildRewardsEvidenceTargets(c).find(t=>t.cardName==="L.L.Bean Mastercard");
  const proposed=target.claims.find(c=>c.id==="bonus:0:merchantBrand:0:llbean");
  proposed.expectedValue=5;proposed.valueTokens=["5%","5 percent","5 cash back"];
  expect(evaluateNormalizedRewardsCapture(target.cardName,target.claims,capture).semanticStatus).toBe("VERIFIED");
  const wrong=structuredClone(target.claims);
  const rate=wrong.find(c=>c.id==="bonus:0:merchantBrand:0:llbean");rate.expectedValue=4;rate.valueTokens=["4%","4 percent","4 cash back"];
  expect(evaluateNormalizedRewardsCapture(target.cardName,wrong,capture).semanticStatus).toBe("EVIDENCE_DEBT");
 });
 it("binds Athletic instructions and refuses product or raw-byte substitution",()=>{
  const artifact=JSON.parse(execFileSync("git",["show","1ffcce0c:catalog/evidence/cancellation-link-observations.json"],{encoding:"utf8"}));
  const links=JSON.parse(execFileSync("git",["show","1ffcce0c:public/data/catalog.json"],{encoding:"utf8"})).CANCELLATION_LINKS;
  links["the athletic"]="https://help.nytimes.com/hc/en-us/articles/360003499613";
  const payload=read(new URL("athletic-capture-5.json",fixture));
  const now=new Date(payload.http.result.observedAt);
  const result=buildAthleticCorrection(artifact,links,payload,now);
  expect(result.reports[0].supported).toBe(true);
  expect(result.reports[0].observedAt).toBe(payload.http.result.observedAt);
  const wrong=structuredClone(payload);wrong.group.contract.aliases=["different product"];
  expect(()=>buildAthleticCorrection(artifact,links,wrong,now)).toThrow(/identity/);
  const forged=structuredClone(payload);forged.content.captures.at(-1).bodyBase64=Buffer.from("cancel another product").toString("base64");
  expect(()=>buildAthleticCorrection(artifact,links,forged,now)).toThrow();
 });
});
