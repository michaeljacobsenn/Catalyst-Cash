// Explicit TEST edges only: kernel-denied DNS/HTTPS and held issuer substitution.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {installExplicitFixtureClock} from "./c291-explicit-fixture-clock.mjs";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
export function installOfflinePages({ ledgerPath, pages, log }) {
  const priorLookup = dns.promises.lookup, priorRequest = https.request;
  const record = (type, hostname) => {
    const starts = fs.readFileSync(ledgerPath,"utf8").trimEnd().split("\n").filter(Boolean).length;
    assert.ok(Object.hasOwn(pages,hostname),"fixed retained page required");
    fs.appendFileSync(log,JSON.stringify({type,hostname,starts})+"\n",{mode:0o600});
  };
  dns.promises.lookup = async hostname => { record("DNS",hostname); return [{address:"8.8.8.8",family:4}]; };
  https.request = (options, callback) => {
    record("HTTPS",options.hostname);
    const request = new EventEmitter();
    request.destroy = error => queueMicrotask(()=>request.emit("error",error));
    request.end = () => queueMicrotask(()=>{
      const bytes = Buffer.from(pages[options.hostname], "base64");
      const response = new PassThrough();
      response.statusCode = 200;
      response.headers = { "content-type": "text/html; charset=utf-8", "content-length": String(bytes.length) };
      response.setTimeout = () => response;
      callback(response);
      queueMicrotask(() => response.end(bytes));
    });
    return request;
  };
  return () => { dns.promises.lookup=priorLookup;https.request=priorRequest; };
}
if (process.env.C285_FINITE_FULL_DESCRIPTOR) {
  const f=JSON.parse(fs.readFileSync(process.env.C285_FINITE_FULL_DESCRIPTOR));
  installExplicitFixtureClock(f.testClockOffsetMs);
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
  const issuer=pathToFileURL(path.join(root,"scripts/acquisition-prospective-full.mjs")).href;
  const preload=pathToFileURL(path.join(root,"scripts/freshness-anchor-accounting-preload.mjs")).href;
  const originalIssuer=fs.readFileSync(fileURLToPath(issuer),"utf8");
  const originalPreload=fs.readFileSync(fileURLToPath(preload),"utf8");
  const replace=(text,before,after)=>{assert.equal(text.split(before).length,2);return text.replace(before,after);};
  let copied=replace(originalIssuer,
    "staged.verify(); const nativeRoot = verifyAcceptedNativeRuntimeRoot(nativeRuntimeRoot);",
    "staged.verify(); const packagedNative = packagedRuntime !== undefined && nativeRuntimeRoot === packagedRuntime; const nativeRoot = packagedNative ? staged.runtime : verifyAcceptedNativeRuntimeRoot(nativeRuntimeRoot);");
  copied=replace(copied,"staged.verify(); verifyAcceptedNativeRuntimeRoot(nativeRoot);",
    "staged.verify(); if (!packagedNative) verifyAcceptedNativeRuntimeRoot(nativeRoot);");
  copied=replace(copied,'const run = configuration.qualification ? await import(pathToFileURL(path.join(staged.runtime, "run.mjs")).href) : null;',
    'const run = configuration.qualification && process.argv[1] !== path.join(staged.runtime, "run.mjs") ? await import(pathToFileURL(path.join(staged.runtime, "run.mjs")).href) : null;');
  const copiedPreload=replace(originalPreload,
    "createProspectiveFullCapture({ request: productionFullRequest })",
    'globalThis[Symbol.for("CatalystCash.C285.EXPLICIT_TEST_ISSUER")](productionFullRequest)');
  const substitutions=[{file:"acquisition-prospective-full.mjs",role:"TEST_PACKAGED_NATIVE_CLASS_AND_ENTRY_DEFERRAL",atRestSha256:hash(originalIssuer),executingTestSha256:hash(copied)},
    {file:"freshness-anchor-accounting-preload.mjs",role:"TEST_HELD_FACTORY_ONLY",atRestSha256:hash(originalPreload),executingTestSha256:hash(copiedPreload)}];
  const overlays = new Map([
    [issuer, { original: originalIssuer, replacement: copied }],
    [preload, { original: originalPreload, replacement: copiedPreload }],
  ]);
  if (f.scoped) {
    const consumer = pathToFileURL(path.join(root, "scripts/freshness-scoped-accounting-preload.mjs")).href;
    const nativeCampaign = pathToFileURL(path.join(f.packaged.runtimeRoot, "lib/bounded-campaign.mjs")).href;
    const consumerBytes = fs.readFileSync(fileURLToPath(consumer), "utf8");
    const campaignBytes = fs.readFileSync(fileURLToPath(nativeCampaign), "utf8");
    const consumerCopy = replace(consumerBytes,
      "await createProspectiveScopedCapture({ request: JSON.parse(encoded) })",
      'await globalThis[Symbol.for("CatalystCash.C287.EXPLICIT_SCOPED_TEST_ISSUER")](JSON.parse(encoded))');
    let campaignCopy = replace(campaignBytes, "    installOfflineTransport(authority.offlineTransport);",
      "    // Explicit C287 TEST already installed the retained transport before its metering guard.");
    campaignCopy = replace(campaignCopy, "validateA6PilotAllocation(authority.allocation, authority);",
      "validateA6PilotAllocation(authority.allocation, { ...authority, ledgerPath: authority.allocation.ledgerPath });");
    overlays.set(consumer, { original: consumerBytes, replacement: consumerCopy });
    overlays.set(nativeCampaign, { original: campaignBytes, replacement: campaignCopy });
    const wrapper = pathToFileURL(path.join(f.packaged.runtimeRoot, "tools/run-bounded-pilot.mjs")).href;
    const wrapperBytes = fs.readFileSync(fileURLToPath(wrapper), "utf8");
    const wrapperCopy = replace(wrapperBytes,
      '...(observed ? ["--import", path.join(HERE, "..", "lib/k1-production-scoped-preload.mjs")] : [])',
      '...(observed ? ["--import", ' + JSON.stringify(fileURLToPath(import.meta.url))
        + ', "--import", path.join(HERE, "..", "lib/k1-production-scoped-preload.mjs")] : [])');
    overlays.set(wrapper, { original: wrapperBytes, replacement: wrapperCopy });
    if (f.scoped.publicPin) {
      const keys = pathToFileURL(path.join(f.packaged.runtimeRoot, "lib/catalog-signing-keys.mjs")).href;
      const original = fs.readFileSync(fileURLToPath(keys), "utf8");
      const replacement = 'export const ACTIVE_CATALOG_SIGNING_KEY_ID="catalog-p256-2026-07-30";\n'
        + 'export const PINNED_CATALOG_PUBLIC_KEYS=Object.freeze({[ACTIVE_CATALOG_SIGNING_KEY_ID]:'
        + JSON.stringify(f.scoped.publicPin) + '});\n';
      overlays.set(keys, { original, replacement });
      substitutions.push({ file: "packaged-catalog-signing-keys.mjs", role: "DISPOSABLE_TEST_SIGNER",
        atRestSha256: hash(original), executingTestSha256: hash(replacement) });
    }
    for (const [file, original, replacement] of [
      ["freshness-scoped-accounting-preload.mjs", consumerBytes, consumerCopy],
      ["packaged-bounded-campaign.mjs", campaignBytes, campaignCopy],
      ["packaged-scoped-wrapper.mjs", wrapperBytes, wrapperCopy],
    ]) substitutions.push({ file, role: "EXPLICIT_TEST_ONLY", atRestSha256: hash(original), executingTestSha256: hash(replacement) });
    globalThis[Symbol.for("CatalystCash.C287.EXPLICIT_SCOPED_TEST_ISSUER")] = async request => {
      assert.equal(request.runtimeRoot, f.packaged.runtimeRoot);
      assert.equal(request.ledgerPath, f.ledgerPath);
      const { createProspectiveScopedCaptureUnder } = await import("../acquisition-grant-ledger.mjs");
      return createProspectiveScopedCaptureUnder({
        root: f.root, records: f.records, packagedRuntime: f.packaged.runtimeRoot,
        nativeRuntimeRoot: f.packaged.runtimeRoot, initialUrl: request.sourceUrls[0].url,
        clock: () => Date.now(), wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
        scoped: f.scoped,
      });
    };
  }
  fs.writeFileSync(f.scoped ? f.substitutionsFile + "." + process.pid + ".json" : f.substitutionsFile,
    JSON.stringify(substitutions,null,2)+"\n",{flag:"wx",mode:0o600});
  registerHooks({load(url,context,next){
    const loaded=next(url,context);
    const overlay = overlays.get(url);
    if (!overlay) return loaded;
    assert.equal(hash(Buffer.from(loaded.source)), hash(overlay.original));
    return { ...loaded, source: overlay.replacement, shortCircuit: true };
  }});
  globalThis[Symbol.for("CatalystCash.C285.EXPLICIT_TEST_ISSUER")]=async request=>{
    assert.equal(request.runtimeRoot,f.packaged.runtimeRoot);assert.equal(request.ledgerPath,f.ledgerPath);
    const {createProspectiveFullCaptureUnder}=await import("../acquisition-grant-ledger.mjs");
    return createProspectiveFullCaptureUnder({root:f.root,records:f.records,packagedRuntime:f.packaged.runtimeRoot,
      nativeRuntimeRoot:f.packaged.runtimeRoot,ownedFull:true,initialUrl:request.sourceUrls[0].url,
      clock:()=>Date.now(),wait:ms=>new Promise(resolve=>setTimeout(resolve,ms))});
  };
  installOfflinePages({ledgerPath:f.ledgerPath,pages:f.pages,log:f.networkLog});
}
