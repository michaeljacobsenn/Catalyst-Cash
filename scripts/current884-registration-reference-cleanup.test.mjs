// Real opaque reference-copy cleanup; comparison provenance is component injected.
import fs from "node:fs";import os from "node:os";import path from "node:path";import crypto from "node:crypto";
import{expect,it,vi}from"vitest";
import{prepareOriginalFullRegistrationReference,discardOriginalFullRegistrationReference}from"./freshness-k1-full-native-views.mjs";
const hash=b=>crypto.createHash("sha256").update(b).digest("hex");
it("C190 cleans only its disposable copy of sealed0550 witness directories",async()=>{
  const source=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"registration-cleanup-source-TEST-")));
  fs.chmodSync(source,0o700);const sealed=path.join(source,"artifacts/attempts/full-TEST");fs.mkdirSync(sealed,{recursive:true,mode:0o700});
  const file=path.join(sealed,"proof.json"),bytes=Buffer.from("{\"TEST\":true}\n");fs.writeFileSync(file,bytes,{mode:0o440});fs.chmodSync(sealed,0o550);
  const before=[];const collect=name=>{const stat=fs.lstatSync(name,{bigint:true});before.push([name,{kind:stat.isDirectory()?"directory":"file",
    identity:["dev","ino","uid","mode","nlink","size","mtimeNs","ctimeNs"].map(key=>String(stat[key])),...(stat.isFile()?{sha256:hash(fs.readFileSync(name))}:{})}]);
    if(stat.isDirectory())for(const child of fs.readdirSync(name))collect(path.join(name,child));};collect(source);
  const comparison=Object.freeze({});let copyRoot=null;const mkdtemp=fs.mkdtempSync;
  vi.spyOn(fs,"mkdtempSync").mockImplementation((prefix,...rest)=>{const result=mkdtemp(prefix,...rest);if(String(prefix).includes("original-registration-reference-"))copyRoot=result;return result;});
  vi.doMock("./freshness-k1-full-prediction-connection.mjs",async()=>({...await vi.importActual("./freshness-k1-full-prediction-connection.mjs"),
    readOriginalFullComparedModel:value=>{if(value!==comparison)throw Error("component comparison refused");return{stateRoot:source};}}));
  const cleanup=root=>{if(!root||!fs.existsSync(root))return;const visit=name=>{const stat=fs.lstatSync(name);if(stat.isDirectory()&&!stat.isSymbolicLink()){
    fs.chmodSync(name,(stat.mode&0o777)|0o200);for(const child of fs.readdirSync(name))visit(path.join(name,child));}};visit(root);fs.rmSync(root,{recursive:true});};
  try{
    const ticket=await prepareOriginalFullRegistrationReference({comparison,directory:path.join(source,"pilot-anchors/staging/full-TEST"),beforeFiles:before});
    expect(copyRoot).not.toBe(null);expect(fs.statSync(path.join(copyRoot,"artifacts/attempts/full-TEST")).mode&0o777).toBe(0o550);
    expect(()=>discardOriginalFullRegistrationReference(ticket)).not.toThrow();expect(fs.existsSync(copyRoot)).toBe(false);
    expect(fs.statSync(sealed).mode&0o777).toBe(0o550);expect(fs.readFileSync(file)).toEqual(bytes);
  }finally{vi.restoreAllMocks();vi.doUnmock("./freshness-k1-full-prediction-connection.mjs");cleanup(copyRoot);cleanup(source);}
});
