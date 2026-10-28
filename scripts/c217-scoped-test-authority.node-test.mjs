// Do not import real expired capacity before the existing TEST loader is installed.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {test} from "node:test";
test("C217 scoped TEST producer imports no authority/capacity policy before the existing data hook",()=>{
  const module=new URL("./test-helpers/c217-scoped-test-authority.mjs",import.meta.url).href;
  const result=spawnSync(process.execPath,["--input-type=module","-e",
    'const {registerHooks}=await import("node:module");registerHooks({load(url,c,next){if(url.endsWith("/shared/a6FreshnessCapacity.js"))throw Error("PREMATURE_CAPACITY_IMPORT");return next(url,c);}});'
    +'const helper=await import('+JSON.stringify(module)+');if(typeof helper.addC217ScopedRuntimeTestOverlays!=="function")throw Error("MISSING_FIXED_OVERLAY");'],
    {cwd:new URL("..",pathToFileURL(import.meta.filename)),encoding:"utf8",timeout:10000});
  assert.equal(result.error,undefined);assert.equal(result.signal,null);assert.equal(result.status,0,result.stderr);
});
