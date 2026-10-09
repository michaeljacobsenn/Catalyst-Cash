import {describe,it,expect} from "vitest";
import {retainedLinks,hash,validateGapManifest,GAP_HEAD} from "./source-group-gap-package.mjs";
describe("retained official gap preparation",()=>{
  it("extracts exact links without running scripts and rejects byte drift",()=>{
    const bytes=Buffer.from('<a href="/terms?a=1#details">terms</a><script>throw new Error("execute")</script>');
    const payload={captures:[{complete:true,sourceUrl:"https://www.example.com/product",bodyBase64:bytes.toString("base64"),sha256:hash(bytes),headers:{}}]};
    expect(retainedLinks(payload)).toEqual(["https://www.example.com/terms?a=1"]);
    payload.captures[0].sha256="forged";
    expect(()=>retainedLinks(payload)).toThrow(/corrupt/);
  });
  it("refuses old HEAD, substituted contracts and forged baseline",()=>{
    const body={sourceHead:GAP_HEAD,inputs:{a:"pinned"},groups:[{sourceUrl:"https://example.com",maximumStarts:5}],maximumStarts:5};
    const m={...body,manifestHash:hash(JSON.stringify(body))};
    expect(()=>validateGapManifest(m,"old",body.inputs,body.groups,Buffer.from(""),{})).toThrow(/HEAD/);
    expect(()=>validateGapManifest(m,GAP_HEAD,body.inputs,[{...body.groups[0],sourceUrl:"https://forged.example"}],Buffer.from(""),{})).toThrow(/content/);
    expect(()=>validateGapManifest(m,GAP_HEAD,{a:"changed"},body.groups,Buffer.from(""),{})).toThrow(/content/);
    expect(()=>validateGapManifest(m,GAP_HEAD,body.inputs,body.groups,Buffer.from("forged\n"),{})).toThrow(/prefix/);
  });
});
