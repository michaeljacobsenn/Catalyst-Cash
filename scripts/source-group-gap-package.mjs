import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";
import { acquisitionState, installAcquisitionAccounting } from "./acquisition-grant-ledger.mjs";
import { APPROVED_ACQUISITION_LEDGER } from "./acquisition-approved-extension.mjs";
import { acquireRewardsSourceGroup, captureExistingHttpsOperation } from "./source-group-evidence.mjs";
import { fetchCancellationLinkObservation, groupCancellationLinks } from "./catalog-cancellation-link-audit.mjs";
import { buildRewardsEvidenceTargets } from "./catalog-rewards-evidence-audit.mjs";
import { decodeEvidenceBody } from "./catalog-rewards-evidence-security.mjs";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const qa=path.dirname(APPROVED_ACQUISITION_LEDGER);
const directory=path.join(qa,"release-evidence-gap-package");
export const GAP_HEAD="1ffcce0c94bf7e104f059f039253aa2ae7b4fa82";
export const GAP_LEDGER="0535a579d028e92c0f6f6aa5c63590e41fff970303aede506cba421b6353e2a2";
export const hash=(v)=>crypto.createHash("sha256").update(v).digest("hex");
const read=(p)=>JSON.parse(fs.readFileSync(p));
const oldCapture=(index)=>path.join(qa,"release-evidence-package",`capture-${index}.json`);
const cancellationCapture=(url)=>path.join(qa,"captures",`approved-destination-${hash(url)}.json`);
export function retainedLinks(payload) {
  const capture=payload.captures.at(-1);
  const raw=Buffer.from(capture.bodyBase64,"base64");
  if(!capture.complete || hash(raw)!==capture.sha256) throw new Error("retained lead capture corrupt");
  const body=decodeEvidenceBody(raw,capture.headers["content-encoding"]||"identity",8388608);
  const document=new JSDOM(body.toString(),{virtualConsole:new VirtualConsole()}).window.document;
  return [...new Set([...document.querySelectorAll("a[href]")].map(a=>{
    try {const url=new URL(a.getAttribute("href"),capture.sourceUrl);url.hash="";return url.href;}catch{return null;}
  }).filter(Boolean))];
}
function selection() {
  const catalog=read(path.join(root,"public/data/catalog.json"));
  const targets=buildRewardsEvidenceTargets(catalog);
  const specs=[
    ...[2,3,4].map(index=>({file:oldCapture(index),kind:"reward",pattern:"/apply/prospect/terms/"})),
    {file:oldCapture(12),kind:"reward",pattern:"https://onboarding.usbank.com/access/terms-"},
    {file:cancellationCapture("https://help.nytimes.com/hc/en-us/articles/115015385887-Contact-The-New-York-Times"),kind:"cancellation",pattern:"/hc/en-us/articles/360003499613"},
    {file:cancellationCapture("https://my.lifetime.life/account.html"),kind:"cancellation",pattern:"/faq.html"},
    {file:cancellationCapture("https://my.lifetime.life/account.html"),kind:"cancellation",pattern:"/policy/digital-membership-terms.html"},
  ];
  const groups=[];
  for(const spec of specs) {
    const payload=read(spec.file);
    const matches=retainedLinks(payload).filter(url=>url.includes(spec.pattern));
    if(matches.length!==(spec.pattern.includes("onboarding")?2:1)) throw new Error("concrete lead census drift");
    for(const sourceUrl of matches) {
      const sourceHost=new URL(sourceUrl).hostname;
      const originUrl=payload.sourceUrl;
      const group=spec.kind==="reward"?null:groupCancellationLinks(catalog.CANCELLATION_LINKS).find(g=>g.url===originUrl);
      const contract=spec.kind==="reward"?targets.find(t=>t.cardName===payload.observations[0].cardName):group;
      if(!contract || new URL(sourceUrl).protocol!=="https:" || (spec.kind==="cancellation" && sourceHost!==new URL(originUrl).hostname)) throw new Error("lead authority or product drift");
      groups.push({sourceUrl,kind:spec.kind,contract,leadFile:spec.file,leadFileHash:hash(fs.readFileSync(spec.file)),allowedHosts:[sourceHost],maximumStarts:spec.kind==="reward"?5:17});
    }
  }
  if(groups.length!==8)throw new Error("gap source selection drift");
  return groups;
}
const inputs=()=>Object.fromEntries(["public/data/catalog.json","site/data/catalog.json","catalog/evidence/rewards-evidence-observations.json","catalog/evidence/cancellation-link-observations.json","scripts/source-group-gap-package.mjs","scripts/source-group-evidence.mjs","scripts/catalog-rewards-evidence-audit.mjs","scripts/catalog-rewards-evidence-security.mjs","scripts/catalog-cancellation-link-audit.mjs","scripts/acquisition-grant-ledger.mjs","scripts/acquisition-approved-extension.mjs"].map(p=>[p,hash(fs.readFileSync(path.join(root,p)))]));
export function validateGapManifest(manifest,head,pins,groups,bytes,state) {
  if(head!==GAP_HEAD||manifest.sourceHead!==GAP_HEAD)throw new Error("gap manifest HEAD drift");
  const {manifestHash,...body}=manifest;
  if(hash(JSON.stringify(body))!==manifestHash||JSON.stringify(pins)!==JSON.stringify(manifest.inputs)||JSON.stringify(groups)!==JSON.stringify(manifest.groups))throw new Error("gap manifest content drift");
  const lines=bytes.toString().split("\n");
  if(lines.at(-1)!==""||hash(lines.slice(0,416).join("\n")+"\n")!==GAP_LEDGER)throw new Error("gap ledger prefix drift");
  if(!state.accountingKnown||state.malformedLines||state.starts!==lines.length-1||state.starts<416||state.starts>600||state.reportedBrowserSeconds!==0)throw new Error("gap accounting unknown");
  if(manifest.maximumStarts!==groups.reduce((n,g)=>n+g.maximumStarts,0)||manifest.maximumStarts>184)throw new Error("gap envelope drift");
}
function save(file,data) {
  const fd=fs.openSync(file,"wx",0o600);
  try{fs.writeFileSync(fd,JSON.stringify(data,null,2)+"\n");fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
export async function runGapPackage(args=process.argv.slice(2)) {
  const head=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();
  const pins=inputs(),groups=selection(),bytes=fs.readFileSync(APPROVED_ACQUISITION_LEDGER),state=acquisitionState(APPROVED_ACQUISITION_LEDGER);
  const file=path.join(directory,"manifest.json");
  if(args.includes("--prepare")) {
    if(state.starts!==416||hash(bytes)!==GAP_LEDGER)throw new Error("gap preparation baseline changed");
    const manifest={kind:"OFFICIAL_RETAINED_LINK_GAP_BATCH",sourceHead:head,inputs:pins,groups,maximumStarts:groups.reduce((n,g)=>n+g.maximumStarts,0),preparedAt:new Date().toISOString(),ceiling:600,baselineStarts:416,baselineHash:GAP_LEDGER};
    manifest.manifestHash=hash(JSON.stringify(manifest));
    validateGapManifest(manifest,head,pins,groups,bytes,state);
    fs.mkdirSync(directory,{recursive:true});
    if(fs.existsSync(file))validateGapManifest(read(file),head,pins,groups,bytes,state);else save(file,manifest);
    console.log(JSON.stringify({manifestHash:read(file).manifestHash,maximumStarts:manifest.maximumStarts,groups:groups.length}));return;
  }
  const manifest=read(file);validateGapManifest(manifest,head,pins,groups,bytes,state);
  const age=Date.now()-Date.parse(manifest.preparedAt);
  if(!Number.isFinite(age)||age<0||age>86400000)throw new Error("gap manifest expired");
  if(args.includes("--check")){console.log(JSON.stringify({state,manifestHash:manifest.manifestHash}));return;}
  const arg=args.find(a=>a.startsWith("--index=")),index=Number(arg?.slice(8));
  if(!arg||!Number.isInteger(index)||!groups[index])throw new Error("select valid gap index");
  const group=groups[index],output=path.join(directory,`capture-${index}.json`);
  if(fs.existsSync(output))throw new Error("capture already retained; no reacquisition");
  save(path.join(directory,`attempt-${index}.json`),{manifestHash:manifest.manifestHash,index,before:state});
  const accounting=installAcquisitionAccounting({ledgerPath:APPROVED_ACQUISITION_LEDGER,campaign:"approved-evidence-gaps-20260912"});
  let http=null,content;
  try {
    const guard=accounting.planLocalAllowance(group.maximumStarts,group.sourceUrl);guard.release();
    if(group.kind==="cancellation") {
      const plan=accounting.planLocalAllowance(12,group.sourceUrl);
      try{http=await captureExistingHttpsOperation(()=>fetchCancellationLinkObservation({url:group.sourceUrl,aliases:group.contract.aliases},8000));}finally{plan.release();}
    }
    // A lead capture is not a catalog observation or an authority-policy change.
    const target={...(group.kind==="reward"?group.contract:{}),cardName:group.contract.cardName||group.contract.aliases.join(" / "),sourceUrl:group.sourceUrl,allowedHosts:group.allowedHosts,urlPolicyStatus:"ALLOWED",cohort:"OFFICIAL_LEAD_ONLY",sourceOrigin:"RETAINED_OFFICIAL_LINK",claims:group.kind==="reward"?group.contract.claims:[],claimSetHash:group.kind==="reward"?group.contract.claimSetHash:null,rowFactHash:null,sourcePolicyHash:null};
    content=await acquireRewardsSourceGroup([target],{accounting,timeoutMs:8000});
  }finally{accounting.restore();}
  const after=acquisitionState(APPROVED_ACQUISITION_LEDGER);
  if(after.starts-state.starts>group.maximumStarts)throw new Error("gap request bound exceeded");
  save(output,{manifestHash:manifest.manifestHash,index,group,before:state,after,http,content});
  console.log(JSON.stringify({index,starts:after.starts-state.starts,remaining:after.remainingStarts,http:http?.result.reachability,fetch:content.observations[0]?.fetchStatus,semantic:content.observations[0]?.semanticStatus}));
}
