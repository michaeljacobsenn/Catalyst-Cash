import {it,expect} from "vitest";
import {reconstructK1RetainedHistory,readRecoveredK1RetainedHistory} from "./freshness-k1-retained-recovery.mjs";
it("retained history refuses caller-shaped state, callbacks and behavior before reading files",async()=>{
  let hooks=0;const proxy=new Proxy({},{get(){hooks++;throw Error("HOOK");},getPrototypeOf(){hooks++;return Object.prototype;}});
  for(const value of[null,{},proxy,{root:"/unopened",comparison:{expectedSql:{tables:[]}}},()=>{}]){
    await expect(reconstructK1RetainedHistory(value)).rejects.toThrow("K1_RETAINED_HISTORY_REFUSED");
    expect(()=>readRecoveredK1RetainedHistory(value)).toThrow("K1_RETAINED_HISTORY_REFUSED");
  }
  expect(hooks).toBe(0);
});
it("reconstructed diagnostics cannot manufacture private model lineage",()=>{
  for(const value of[{},Object.freeze({type:"K1_RETAINED_HISTORY_RECONSTRUCTED_DATA_ONLY",days:2,comparedTables:23}),
    {comparison:{},ledger:Buffer.from("FORGED")},null])expect(()=>readRecoveredK1RetainedHistory(value)).toThrow();
});
