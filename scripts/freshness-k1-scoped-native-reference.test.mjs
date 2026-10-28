import {expect,it} from "vitest";
import {readOriginalFullRegistrationBaseline} from "./freshness-k1-full-native-views.mjs";
import {prepareOriginalScopedNativeReference,inspectOriginalScopedNativeReference,discardOriginalScopedNativeReference,deriveOriginalScopedPreRetentionReference,compareOriginalScopedPreRetentionReference,deriveOriginalScopedPublishedReference,compareOriginalScopedPublishedReference} from "./freshness-k1-scoped-native-reference.mjs";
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

it("SCOPED reference and witness derivation reject forged or accessor-bearing data before filesystem access",async()=>{
  const {verifyOriginalScopedObservedWitnesses,readOriginalScopedVerifiedWitnesses}=await import("./freshness-k1-scoped-witness-inputs.mjs");
  let hooks=0;const getter={ticket:{},frame:{},witnesses:{}};
  Object.defineProperty(getter,"ticket",{enumerable:true,get(){hooks++;throw Error("forbidden");}});
  const proxy=new Proxy({},{ownKeys(){hooks++;return[];},getPrototypeOf(){hooks++;return Object.prototype;}});
  for(const input of [getter,proxy,{ticket:{},frame:{},witnesses:{}}])await expect(deriveOriginalScopedPreRetentionReference(input)).rejects.toThrow();
  await expect(verifyOriginalScopedObservedWitnesses({registration:{},frame:{}})).rejects.toThrow();
  expect(()=>readOriginalScopedVerifiedWitnesses({},{})).toThrow();
  expect(()=>compareOriginalScopedPreRetentionReference({expectedSql:{tables:[]}}, {tables:[]})).toThrow();
  expect(hooks).toBe(0);
});

it("published SCOPED models cannot be created or replayed from caller SQL/files/prefix diagnostics",()=>{
  for(const prefix of [{},Object.freeze({}),{expectedSql:{tables:[]}}]){
    expect(()=>deriveOriginalScopedPublishedReference({prefix,frame:{},retentionInventory:[]})).toThrow();
    expect(()=>compareOriginalScopedPublishedReference({reference:prefix,sql:{tables:[]},files:[]})).toThrow();
  }
});
it("published SCOPED inputs refuse proxies and accessors without invoking hooks",()=>{
  let hooks=0;
  const proxy=new Proxy({},{ownKeys(){hooks++;return[];},getPrototypeOf(){hooks++;return Object.prototype;}});
  const getter={prefix:{},frame:{},retentionInventory:[]};
  Object.defineProperty(getter,"frame",{enumerable:true,get(){hooks++;throw Error("forbidden");}});
  expect(()=>deriveOriginalScopedPublishedReference(proxy)).toThrow();
  expect(()=>deriveOriginalScopedPublishedReference(getter)).toThrow();
  expect(()=>compareOriginalScopedPublishedReference(proxy)).toThrow();
  const comparison={reference:{},sql:{},files:[]};
  Object.defineProperty(comparison,"sql",{enumerable:true,get(){hooks++;throw Error("forbidden");}});
  expect(()=>compareOriginalScopedPublishedReference(comparison)).toThrow();
  expect(hooks).toBe(0);
});
