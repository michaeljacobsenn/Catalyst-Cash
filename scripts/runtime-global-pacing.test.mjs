// Production scheduler qualification on a freshly prepared, inactive runtime. No source acquisition.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { beforeAll, afterAll, it } from "vitest";
import { prepareFreshnessRuntime } from "./prepare-freshness-runtime.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let root, createHostRequestScheduler, executeControlledHttpHop;
beforeAll(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "runtime-global-pacing-")));
  fs.chmodSync(root, 0o700);
  const base = path.join(root, "base");
  for (const [name, encoded] of JSON.parse(gunzipSync(fs.readFileSync(path.join(repo, "scripts/runtime-patches/base-runtime.json.gz"))))) {
    const file = path.join(base, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(encoded, "base64"), { mode: 0o400 });
  }
  const result = await prepareFreshnessRuntime({ source: base, output: path.join(root, "prepared"),
    nodeModules: path.join(repo, "node_modules") });
  assert.equal(result.status, "INACTIVE");
  ({ createHostRequestScheduler, executeControlledHttpHop } =
    await import(pathToFileURL(path.join(root, "prepared/runtime/lib/secure-transport.mjs")).href));
}, 30000);
afterAll(() => { if (root) fs.rmSync(root, { recursive: true, force: true }); });

const virtual = overrides => {
  let now = 1000;
  const waits = [];
  const schedule = createHostRequestScheduler({ minimumDelayMs: 0, maximumDelayMs: 0,
    clock: () => now, monotonicClock: () => now, random: () => 0,
    wait: async delay => { waits.push(delay); now += delay; }, ...overrides });
  return { schedule, waits, now: () => now };
};

it("real monotonic completion-to-start spacing survives a wall-clock forward jump and slow DNS", async () => {
  let wall = Date.now(), releaseFirst, enteredFirst;
  const entered = new Promise(resolve => { enteredFirst = resolve; });
  const held = new Promise(resolve => { releaseFirst = resolve; });
  const times = [];
  const schedule = createHostRequestScheduler({ minimumDelayMs: 0, maximumDelayMs: 0,
    clock: () => wall, random: () => 0 });
  const first = schedule("www.paypal.com", async () => {
    times.push(["first-start", performance.now()]);
    enteredFirst();
    await held; // A queued DNS/transport operation stays inside the global gate.
    times.push(["first-completed", performance.now()]);
    wall += 60000;
  });
  const second = schedule("www.onepay.com", async () => times.push(["second-start", performance.now()]));
  await entered;
  await sleep(60);
  assert.equal(times.length, 1, "different hosts must not overlap an unsettled operation");
  releaseFirst();
  await Promise.all([first, second]);
  assert.equal(times[2][0], "second-start");
  assert.ok(times[2][1] - times[1][1] >= 500, JSON.stringify(times));
  assert.equal(schedule.stats().requests, 2);
}, 5000);

it("a queued deadline refuses before operation and releases the queue", async () => {
  const f = virtual(), starts = [];
  await f.schedule("www.paypal.com", async () => starts.push(f.now()));
  await assert.rejects(f.schedule("www.onepay.com", async () => assert.fail("expired operation"), {
    deadlineAt: f.now() + 200 }), /FETCH_TOTAL_TIMEOUT/);
  await f.schedule("www.onepay.com", async () => starts.push(f.now()));
  assert.deepEqual(starts, [1000, 1500]);
});

it("an expired deadline refuses even without a scheduler wait", async () => {
  const f = virtual();
  await assert.rejects(f.schedule("www.paypal.com", async () => assert.fail("zero-wait expired operation"), {
    deadlineAt: f.now() }), /FETCH_TOTAL_TIMEOUT/);
  await f.schedule("www.onepay.com", async () => {});
  assert.equal(f.now(), 1500);
});

it("early timer wakes recheck the fixed floor and a newly extended cooldown", async () => {
  let now = 1000, wakes = 0;
  const waits = [];
  const schedule = createHostRequestScheduler({ minimumDelayMs: 0, maximumDelayMs: 0,
    clock: () => now, monotonicClock: () => now, random: () => 0,
    wait: async delay => {
      waits.push(delay);
      if (wakes++ === 0) { now += 250; schedule.defer("www.onepay.com", 700); }
      else now += delay;
    } });
  await schedule("www.paypal.com", async () => {});
  await schedule("www.onepay.com", async () => assert.equal(now, 1950));
  assert.deepEqual(waits, [500, 700]);
  assert.equal(schedule.stats().cooldownWaits, 1);
});

it("same-host spacing retains its longer minimum after the global floor", async () => {
  const f = virtual({ minimumDelayMs: 2000, maximumDelayMs: 2000 });
  const starts = [];
  await f.schedule("www.paypal.com", async () => starts.push(f.now()));
  await f.schedule("www.onepay.com", async () => starts.push(f.now()));
  await f.schedule("www.paypal.com", async () => starts.push(f.now()));
  assert.ok(starts[2] - starts[0] >= 2000);
  assert.ok(starts[1] - starts[0] >= 500);
});

it("operation and wait failures retain their errors and release later eligible hops", async () => {
  const f = virtual(), original = new Error("ORIGINAL_OPERATION_FAILURE");
  await assert.rejects(f.schedule("www.paypal.com", async () => { throw original; }), error => error === original);
  let now = 1000, failWait = true;
  const waitError = new Error("ORIGINAL_WAIT_FAILURE");
  const schedule = createHostRequestScheduler({ minimumDelayMs: 0, maximumDelayMs: 0,
    clock: () => now, monotonicClock: () => now, random: () => 0,
    wait: async delay => { if (failWait) { failWait = false; throw waitError; } now += delay; } });
  await schedule("www.paypal.com", async () => {});
  await assert.rejects(schedule("www.onepay.com", async () => assert.fail("failed wait operation")),
    error => error === waitError);
  await schedule("www.onepay.com", async () => assert.equal(now, 1500));
  await f.schedule("www.onepay.com", async () => assert.equal(f.now(), 1500));
});

it("clock failure releases queues, poisons later admissions and preserves operation failure", async () => {
  let reads = 0;
  const original = new Error("ORIGINAL_OPERATION_FAILURE");
  const schedule = createHostRequestScheduler({ minimumDelayMs: 0, maximumDelayMs: 0,
    clock: () => 1000, monotonicClock: () => { if (++reads >= 3) throw new Error("CLOCK_FAILURE"); return 1000; } });
  await assert.rejects(schedule("www.paypal.com", async () => { throw original; }), error => error === original);
  await assert.rejects(schedule("www.onepay.com", async () => assert.fail("poisoned operation")), /CLOCK_FAILURE/);
  let monotonic = 1000;
  const backwards = createHostRequestScheduler({ minimumDelayMs: 0, maximumDelayMs: 0,
    clock: () => 1000, monotonicClock: () => monotonic });
  await backwards("www.paypal.com", async () => {});
  monotonic = 999;
  await assert.rejects(backwards("www.onepay.com", async () => assert.fail("backwards clock")), /HOST_SCHEDULER_CLOCK_INVALID/);
});

it("every retry is a newly paced hop and another host cannot overlap it", async () => {
  const f = virtual(), starts = [];
  let attempts = 0;
  const retrying = executeControlledHttpHop({ cacheKey: "https://www.paypal.com/test",
    hostname: "www.paypal.com", requestScheduler: f.schedule,
    operation: async () => {
      starts.push(["paypal", f.now()]);
      if (attempts++ === 0) throw Object.assign(new Error("TEST_TRANSIENT"), { code: "ECONNRESET" });
      return { status: 200, bytes: Buffer.from("TEST") };
    }, retryOptions: { maximumAttempts: 2, baseDelayMs: 0, maximumDelayMs: 0,
      clock: f.now, random: () => 0, wait: async () => {} } });
  const other = f.schedule("www.onepay.com", async () => starts.push(["onepay", f.now()]));
  const [response] = await Promise.all([retrying, other]);
  assert.equal(response.transport.retryCount, 1);
  assert.equal(starts.length, 3);
  assert.ok(starts.slice(1).every((row, i) => row[1] - starts[i][1] >= 500), JSON.stringify(starts));
});
