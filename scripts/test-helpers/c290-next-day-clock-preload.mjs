// Explicit simulated next-day TEST clock. Never use for live evidence or counted cycles.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
const offset=Number(process.env.C290_TEST_NEXT_DAY);
assert.ok([86340000,86400000].includes(offset));
assert.equal(process.connected, true);
assert.ok(fs.realpathSync(process.env.HOME).split(path.sep).some(name=>name.startsWith("bounded-offline-")));
const request=JSON.parse(process.env.CC_K1_ORIGINAL_FULL_PRODUCTION);
assert.equal(request.domain,"ORIGINAL_FULL_PRODUCTION_OBSERVATION_V1");
assert.equal(process.argv[1],path.join(request.runtimeRoot,"run.mjs"));
const NativeDate=Date;
globalThis.Date=class ExplicitNextDayTestDate extends NativeDate {
  constructor(...args){super(...(args.length?args:[NativeDate.now()+offset]));}
  static now(){return NativeDate.now()+offset;}
};
