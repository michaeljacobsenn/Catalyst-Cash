import {afterEach,expect,it} from "vitest";
import {installCurrent884OriginalRegistrationObserver} from "./test-helpers/current884-registration-clock-observer.mjs";
afterEach(()=>{delete globalThis[Symbol.for("CatalystCash.current884.runtimeTest")];});
it.each([null,{},Object.freeze({})])("C188 observer refuses fabricated context before imports or filesystem access",async context=>{
  await expect(installCurrent884OriginalRegistrationObserver(context)).rejects.toThrow(/OBSERVER_REFUSED/);
});
it("C188 observer refuses a caller-shaped TEST context outside the native child role",async()=>{
  const context={role:"native-register",mode:"OFFLINE_QUALIFICATION",operationalAuthorization:false,counted:false,
    anchor:{originalFullRegistrationTest:true}};
  globalThis[Symbol.for("CatalystCash.current884.runtimeTest")]=context;
  await expect(installCurrent884OriginalRegistrationObserver(context)).rejects.toThrow(/OBSERVER_REFUSED/);
});
