// Refusal-only boundary tests. No native driver, context, owner, capture or production authority.
import assert from "node:assert/strict";
import {it} from "vitest";
import {authenticateCurrent884OriginalFullConfiguration,assertCurrent884OriginalFullConfigurationFiles} from "./test-helpers/current884-original-full-binding.mjs";
import {recheckOriginalPilotTestFullBinding} from "./freshness-pilot-environment.mjs";
import {assertPilotK1OriginalFullLaunch} from "./freshness-pilot-day-state.mjs";
it.each([null,{}, {descriptor:{},config:{}}, {descriptor:{},config:{},authority:true}])("refuses ambient or incomplete TEST configuration %j",async input=>{
  await assert.rejects(()=>authenticateCurrent884OriginalFullConfiguration(input));
});
it.each([null,{},Object.freeze({type:"CURRENT884_ORIGINAL_FULL_CONFIGURATION_BINDING_TEST_ONLY",files:[],executionAuthority:false})])("refuses forged configuration brand %j",input=>{
  assert.throws(()=>assertCurrent884OriginalFullConfigurationFiles(input),/K1_ORIGINAL_FULL_CONFIGURATION_REFUSED/);
});
it("refuses synthetic FullBinding and caller request without opening an owner or reading files",async()=>{
  await assert.rejects(()=>recheckOriginalPilotTestFullBinding(Object.freeze({})),/ORIGINAL_FULL_BINDING_REQUIRED/);
  assert.throws(()=>assertPilotK1OriginalFullLaunch(Object.freeze({})),/DAY_K1_FULL_REQUEST_REFUSED/);
});
it("refuses hostile configuration without invoking a getter or proxy trap",async()=>{
  let calls=0;const getter=Object.defineProperty({},"descriptor",{get(){calls++;throw new Error("unused");}});
  const proxy=new Proxy({},{ownKeys(){calls++;throw new Error("unused");}});
  await assert.rejects(()=>authenticateCurrent884OriginalFullConfiguration(getter));
  await assert.rejects(()=>authenticateCurrent884OriginalFullConfiguration(proxy));assert.equal(calls,0);
});
