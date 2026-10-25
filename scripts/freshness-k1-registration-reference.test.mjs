import {expect,it} from "vitest";
import {prepareOriginalFullRegistrationReference,deriveOriginalFullRegistrationReference,assertOriginalFullRegistrationReference,
  discardOriginalFullRegistrationReference} from "./freshness-k1-full-native-views.mjs";
it.each([null,{},Object.freeze({})])("C188 registration reference cannot adopt a caller comparison or result",async comparison=>{
  await expect(prepareOriginalFullRegistrationReference({comparison,directory:"/not-opened/pilot-anchors/staging/full-TEST",beforeFiles:[]})).rejects.toThrow();
  await expect(deriveOriginalFullRegistrationReference({ticket:comparison,clocks:[]})).rejects.toThrow();
  expect(()=>assertOriginalFullRegistrationReference({},comparison)).toThrow();
  expect(()=>discardOriginalFullRegistrationReference(comparison)).toThrow();
});
it("C188 registration reference refuses option accessors without invoking them",async()=>{
  let hooks=0;const input={comparison:{},directory:"/not-opened",beforeFiles:[]};
  Object.defineProperty(input,"directory",{enumerable:true,get(){hooks++;throw Error("forbidden getter");}});
  expect(()=>prepareOriginalFullRegistrationReference(input)).toThrow();expect(hooks).toBe(0);
});

it("C188 private registration and promotion cannot adopt fabricated operation or execution receipts",async()=>{
  const day=await import("./freshness-pilot-day-state.mjs"),environment=await import("./freshness-pilot-environment.mjs");
  const renewal=await import("./freshness-pilot-anchor-renewal.mjs"),token=Object.freeze({});
  expect(()=>renewal.readOriginalObservedRenewalOutcome(token)).toThrow();
  expect(()=>day.preparePilotTestObservedRenewalOutcome(token)).toThrow();
  expect(()=>day.completePilotTestObservedRenewalOutcome(token,token)).toThrow();
  await expect(day.preparePilotTestObservedNativeRegistration(token,{},{})).rejects.toThrow();
  await expect(day.completePilotTestObservedNativeRegistration(token,{})).rejects.toThrow();
  expect(()=>day.preparePilotTestObservedPromotion(token,"/not-opened","/not-opened-current")).toThrow();
  await expect(day.completePilotTestObservedPromotion(token,token)).rejects.toThrow();
  expect(()=>environment.readOriginalPilotRegistrationExecution({},token)).toThrow();
  expect(()=>environment.readOriginalPilotPromotionWrite(token,token)).toThrow();
});

it("C188 a fabricated, cloned or spent lineage handle cannot arm or consume the fixed driver",async()=>{
  const day=await import("./freshness-pilot-day-state.mjs"),context={role:"native-driver"},token=Object.freeze({});
  expect(()=>day.issuePilotTestObservedScopedHandoff(token)).toThrow();
  for(const fake of[{},token,{...token}]){
    expect(()=>day.armPilotTestObservedScopedDispatch(fake,context)).toThrow();
    expect(()=>day.consumePilotTestObservedScopedHandoff(fake,context)).toThrow();
  }
  expect(()=>day.consumeArmedPilotTestObservedScopedDispatch(context)).toThrow();
  expect(()=>day.inspectPilotTestObservedStage2Result(token)).toThrow();
});
