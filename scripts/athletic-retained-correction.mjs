import fs from "node:fs";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {buildRetainedCancellationArtifact} from "./retained-cancellation-evidence.mjs";
import {writeCancellationObservationArtifactAtomically} from "./catalog-cancellation-link-audit.mjs";
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
const root=new URL("../",import.meta.url),read=p=>JSON.parse(fs.readFileSync(new URL(p,root)));
export function buildAthleticCorrection(artifact,links,payload,now) {
  const url="https://help.nytimes.com/hc/en-us/articles/360003499613";
  if(links["the athletic"]!==url||JSON.stringify(payload.group.contract.aliases)!==JSON.stringify(["the athletic"]))throw Error("Athletic identity drift");
  const entry={http:{url,...payload.http},destination:payload.content,brandPhrase:"the athletic",actionPhrase:"if your subscription is billed through the athletic, you can cancel your subscription in your account settings for the athletic. select cancel subscription and follow the instructions to cancel."};
  const built=buildRetainedCancellationArtifact({artifact,links,entries:[entry],now});
  if(!built.reports[0].supported)throw Error("Athletic exact action not supported");
  return built;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const head=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();
  if(head!=="1ffcce0c94bf7e104f059f039253aa2ae7b4fa82")throw Error("Athletic HEAD drift");
  const file="catalog/evidence/cancellation-link-observations.json",bytes=fs.readFileSync(new URL(file,root));
  if(sha(bytes)!=="b3c9f251e73d999e2c1e31adcb092ff0fb231c23bb5d97e47c1bdaefc6427357")throw Error("cancellation baseline drift");
  const capturePath="/Users/michaeljacobsen/Desktop/CatalystCash Docs/Testing and QA/real-source-evidence-20260910/release-evidence-gap-package/capture-5.json";
  const captureBytes=fs.readFileSync(capturePath);
  if(sha(captureBytes)!=="d76814370bed5c6855a1b1c9311c295ba4d2856badf56133569e322938f32310")throw Error("accepted capture drift");
  const catalog=read("public/data/catalog.json");
  const expected=JSON.parse(execFileSync("git",["show","HEAD:public/data/catalog.json"],{cwd:root,encoding:"utf8"})).CANCELLATION_LINKS;
  expected["the athletic"]="https://help.nytimes.com/hc/en-us/articles/360003499613";
  if(JSON.stringify(expected)!==JSON.stringify(catalog.CANCELLATION_LINKS)||JSON.stringify(expected)!==JSON.stringify(read("site/data/catalog.json").CANCELLATION_LINKS))throw Error("unrelated cancellation change");
  const now=new Date(),built=buildAthleticCorrection(JSON.parse(bytes),catalog.CANCELLATION_LINKS,JSON.parse(captureBytes),now);
  if(process.argv.includes("--write"))writeCancellationObservationArtifactAtomically(new URL(file,root).pathname,built.artifact);
  console.log(JSON.stringify({now:now.toISOString(),report:built.reports[0],before:sha(bytes),after:sha(JSON.stringify(built.artifact,null,2)+"\n")}));
}
