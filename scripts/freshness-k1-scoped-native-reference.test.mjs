import {expect,it} from "vitest";
import {readOriginalFullRegistrationBaseline} from "./freshness-k1-full-native-views.mjs";
import {prepareOriginalScopedNativeReference,inspectOriginalScopedNativeReference,discardOriginalScopedNativeReference,deriveOriginalScopedPreRetentionReference,compareOriginalScopedPreRetentionReference,deriveOriginalScopedPublishedReference,compareOriginalScopedPublishedReference,compareOriginalScopedPreRetentionFiles} from "./freshness-k1-scoped-native-reference.mjs";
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

it("C217 original production SCOPED dispatch cannot adopt fabricated owner,frame,reference or cleanup data",async()=>{
  const day=await import("./freshness-pilot-day-state.mjs");
  for(const token of [{},Object.freeze({}),null]){
    expect(day.isPilotK1OriginalScopedConnectionArmed(token)).toBe(false);
    await expect(day.observePilotK1OriginalScopedProductionPause(token,{},1,2)).rejects.toThrow();
    await expect(day.completePilotK1OriginalScopedProductionDispatch(token,{})).rejects.toThrow();
    expect(()=>day.finishPilotK1OriginalScopedContextCleanup(token)).toThrow();
    expect(()=>day.abortPilotK1OriginalScopedProductionDispatch(token)).toThrow();
    expect(()=>compareOriginalScopedPreRetentionFiles({prefix:token,files:[]})).toThrow();
  }
  await expect(day.takePilotK1OriginalScopedProductionDispatch({stage:{},authority:{stateRoot:"/never-open"},
    expected:{},contextFile:"/never-open/context.json"})).rejects.toThrow("DAY_K1_SCOPED_ORIGINAL_OWNER_REQUIRED");
});
it("C217 dispatch rejects nested behavioral inputs without invoking hooks",async()=>{
  const day=await import("./freshness-pilot-day-state.mjs");let hooks=0;
  const authority={};Object.defineProperty(authority,"stateRoot",{enumerable:true,get(){hooks++;throw Error("forbidden");}});
  const proxy=new Proxy({},{ownKeys(){hooks++;return[];},getPrototypeOf(){hooks++;return Object.prototype;}});
  for(const value of [authority,proxy])await expect(day.takePilotK1OriginalScopedProductionDispatch({
    stage:{},authority:value,expected:{},contextFile:"/never-open/context.json"})).rejects.toThrow();
  expect(hooks).toBe(0);
});
it("C217 root-only SCOPED workflow retains HOLD when original production preparation is unavailable",async()=>{
  const day=await import("./freshness-pilot-day-state.mjs");
  const result=await day.runProductionK1ObservedScopedDayWorkflow("/never-open-c217-production");
  expect(result.status).toBe("HOLD");expect(result.code).toBe(78);expect(result.counted).toBe(false);
  expect(result.canonicalClaimCreated).toBe(false);
});

it("C217 prepared ownership is opaque and production package dispatch refuses before any context or child",async()=>{
  const day=await import("./freshness-pilot-day-state.mjs");
  const {executeVerifiedScopedSelection}=await import("./bounded-scoped-selector-execution.mjs");
  for(const fake of [null,{},Object.freeze({stateRoot:"/known-but-not-authority"})]){
    expect(()=>day.readPilotK1OriginalScopedPreparedTicket(fake)).toThrow();
    expect(()=>day.assertPilotK1OriginalScopedPreparedTicket(fake)).toThrow();
    await expect(executeVerifiedScopedSelection({stage:{productionPackage:{}},observedOwner:fake})).rejects.toThrow("DAY_K1_SCOPED_ORIGINAL_OWNER_REQUIRED");
  }
});

it("retained FULL preparation cannot promote caller SQL, cloned comparisons or behavioral data",async()=>{
  const m=await import("./freshness-k1-scoped-native-reference.mjs");let calls=0;
  const getter={files:[]};Object.defineProperty(getter,"comparison",{enumerable:true,get(){calls++;return {};}});
  const proxy=new Proxy({},{ownKeys(){calls++;return [];},getPrototypeOf(){calls++;return Object.prototype;}});
  for(const input of [getter,proxy,{comparison:{expectedSql:{tables:[]}},files:[]},{comparison:Object.freeze({}),files:[]}])
    expect(()=>m.prepareOriginalRetainedFullBaseline(input)).toThrow();
  for(const ticket of [{},Object.freeze({}),null]){
    expect(()=>m.readOriginalRetainedFullBaseline(ticket)).toThrow();
    await expect(m.deriveOriginalRetainedFullPreRetentionReference({ticket,frame:{},witnessInput:{}})).rejects.toThrow();
    expect(()=>m.deriveOriginalRetainedFullPublishedReference({prefix:ticket,frame:{},retentionInventory:[]})).toThrow();
    expect(()=>m.readOriginalRetainedFullComparedModel(ticket)).toThrow();
    expect(()=>m.prepareOriginalHistoricalRetainedFullBaseline({comparison:ticket,files:[],witnessSnapshotRoot:"/unopened"})).toThrow();
    expect(()=>m.prepareOriginalHistoricalScopedNativeReference({registration:ticket,beforeFiles:[],witnessSnapshotRoot:"/unopened"})).toThrow();
  }
  expect(calls).toBe(0);
});
it("retained FULL comparison cannot be restored from diagnostics or a caller-shaped SQL model",async()=>{
  const m=await import("./freshness-k1-scoped-native-reference.mjs");
  const {readOriginalFullComparedModel}=await import("./freshness-k1-full-prediction-connection.mjs");
  let hooks=0;const forged={profile:"RETAINED_FULL",sqlModel:{expected:{tables:[]}}};
  const proxy=new Proxy(forged,{get(){hooks++;throw Error("CALLER_HOOK");}});
  for(const value of [forged,structuredClone(forged),proxy]){
    expect(()=>m.readOriginalRetainedFullComparedModel(value)).toThrow();
    expect(()=>readOriginalFullComparedModel(value)).toThrow();
  }
  expect(hooks).toBe(0);
});
