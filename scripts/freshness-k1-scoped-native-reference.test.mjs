import {expect,it} from "vitest";
import {readOriginalFullRegistrationBaseline} from "./freshness-k1-full-native-views.mjs";
import {prepareOriginalScopedNativeReference,inspectOriginalScopedNativeReference,discardOriginalScopedNativeReference} from "./freshness-k1-scoped-native-reference.mjs";
it.each([null,{},Object.freeze({}),{expectedSql:{tables:[]}}])("refuses forged registration/reference capabilities before namespace access",registration=>{
  expect(()=>readOriginalFullRegistrationBaseline(registration)).toThrow();
  expect(()=>prepareOriginalScopedNativeReference({registration,beforeFiles:[]})).toThrow();
  expect(()=>inspectOriginalScopedNativeReference(registration)).toThrow();
  expect(()=>discardOriginalScopedNativeReference(registration)).toThrow();
});
it("refuses accessors and proxies without invoking caller hooks",()=>{
  let hooks=0;const getter={registration:{},beforeFiles:[]};Object.defineProperty(getter,"registration",{enumerable:true,get(){hooks++;throw Error("hook");}});
  const proxy=new Proxy({},{ownKeys(){hooks++;return[];}});
  for(const value of [getter,proxy,{registration:{},beforeFiles:[],root:"/not-opened"}])expect(()=>prepareOriginalScopedNativeReference(value)).toThrow();
  expect(hooks).toBe(0);
});
