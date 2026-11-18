// TEST-only clock for the bounded offline connection; never live time or cycle credit.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
const installed=Symbol.for("CatalystCash.C291.EXPLICIT_FIXTURE_CLOCK");
export function installExplicitFixtureClock(offset){
  if(offset===undefined||offset===0)return;
  assert.ok(Number.isSafeInteger(offset)&&offset>0&&(offset<=4*3600000
    ||[1,2].some(days=>offset>=days*86400000&&offset<=days*86400000+4*3600000)));
  const entry=path.resolve(process.argv[1]);
  const parent=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../freshness-current-finite-full.node-test.mjs");
  const bounded=process.env.HOME&&fs.realpathSync(process.env.HOME).split(path.sep).some(n=>n.startsWith("bounded-offline-C287-"));
  assert.ok(entry===parent&&process.env.C289_CANONICAL_FINITE==="1"||bounded);
  if(globalThis[installed]!==undefined){assert.equal(globalThis[installed],offset);return;}
  const NativeDate=Date;
  globalThis.Date=class ExplicitOfflineFixtureDate extends NativeDate{
    constructor(...args){super(...(args.length?args:[NativeDate.now()+offset]));}
    static now(){return NativeDate.now()+offset;}
  };
  globalThis[installed]=offset;
}
