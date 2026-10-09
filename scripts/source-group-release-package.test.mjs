import {execFileSync} from "node:child_process";
const historical=p=>JSON.parse(execFileSync("git",["show","df8791c09b88123aed763305110449039fd955ed:"+p],{encoding:"utf8"}));
import { describe, it, expect } from "vitest";
import { digest, RELEASE_HEAD, selectReleaseGroups, verifyManifest } from "./source-group-release-package.mjs";
const catalog=historical("public/data/catalog.json");
const cancellations=historical("catalog/evidence/cancellation-link-observations.json");
const contract=historical("catalog/surface-contract.json");
const select=(c=catalog,a=cancellations)=>selectReleaseGroups(c,a,contract,"2026-09-11T23:00:00.000Z");
describe("release source-group requalification",()=>{
  it("covers all 16 exact release identities without adding bonus overlaps",()=>{
    const selected=select();
    expect(selected.rewards.flatMap(g=>g.targets.map(t=>t.cardName)).sort()).toEqual(Object.keys(catalog.REWARDS_EVIDENCE.rows).sort());
    expect(selected.rewards).toHaveLength(16);
    expect(selected.cancellations).toHaveLength(12);
    expect(selected.rewards.reduce((sum,g)=>sum+g.maximumStarts,0)).toBe(80);
  });
  it("refuses changed release membership instead of accepting equal-count substitutions",()=>{
    const changed=structuredClone(catalog);
    delete changed.REWARDS_EVIDENCE.rows["T-Mobile Visa"];
    changed.REWARDS_EVIDENCE.rows["forged product"]={};
    expect(()=>select(changed)).toThrow(/identity/);
    delete changed.REWARDS_EVIDENCE.rows["forged product"];
    expect(()=>select(changed)).toThrow(/census/);
  });
  it("refuses changed cancellation membership and aliases",()=>{
    const changed=structuredClone(cancellations);
    changed.observations[0].aliases=["forged"];
    expect(()=>select(catalog,changed)).toThrow(/aliases/);
    changed.observations.shift();
    expect(()=>select(catalog,changed)).toThrow(/membership/);
  });
  it("groups equal sources while preserving each complete product contract",()=>{
    const changed=structuredClone(catalog);
    const names=["American Express Blue Business Cash Card","American Express Blue Business Plus Card"];
    changed.REWARDS_CATALOG[names[1]].source=changed.REWARDS_CATALOG[names[0]].source;
    const grouped=select(changed).rewards.find(g=>g.targets.length===2);
    expect(grouped.targets.map(t=>t.cardName).sort()).toEqual(names.sort());
    expect(new Set(grouped.targets.map(t=>t.claimSetHash)).size).toBe(2);
  });
  it("refuses old HEAD, altered inputs, corrupt manifest and forged ledger prefix",()=>{
    const body={kind:"REQUALIFIED_RELEASE_SOURCE_GROUPS",sourceHead:RELEASE_HEAD,inputs:{catalog:"current"}};
    const manifest={...body,manifestHash:digest(JSON.stringify(body))};
    expect(()=>verifyManifest(manifest,body.inputs,"old",Buffer.from(""),{})).toThrow(/HEAD/);
    expect(()=>verifyManifest({...manifest,manifestHash:"forged"},body.inputs,RELEASE_HEAD,Buffer.from(""),{})).toThrow(/digest/);
    expect(()=>verifyManifest(manifest,{catalog:"changed"},RELEASE_HEAD,Buffer.from(""),{})).toThrow(/input/);
    expect(()=>verifyManifest(manifest,body.inputs,RELEASE_HEAD,Buffer.from("forged\n"),{})).toThrow(/prefix/);
  });
});
