// A capture workload for qualifying the anchor launcher.
//
// It is not a stand-in for the launcher or for the accounting — both of those are the real
// production modules under test. It stands in only for the *thing being captured*: instead of
// the runtime's watcher reaching ten issuer pages, it reaches a loopback server this process's
// parent started. Every request goes through `http.request`, which is one of the entry points
// the accounting wrapper patches, so the counting path is the real one.
//
// Redirects are followed manually, one `http.request` per hop, because that is what the grant
// ledger requires of any caller: a transport that follows redirects internally would report one
// start for three round trips.
import fs from "node:fs";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";

const mode = process.argv[2] || "requests";
const base = process.argv[3];
const count = Number(process.argv[4] || "1");

function once(url) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method: "GET" }, (response) => {
      response.resume();
      response.on("end", () => resolve({ status: response.statusCode, location: response.headers.location }));
    });
    request.on("error", reject);
    request.end();
  });
}

async function followManually(url, maximumHops = 5) {
  let current = url;
  let hops = 0;
  for (; hops < maximumHops; hops += 1) {
    const result = await once(current);
    if (![301, 302, 307, 308].includes(result.status) || !result.location) return hops + 1;
    current = new URL(result.location, current).href;
  }
  return hops;
}

try {
  if (mode === "requests") {
    for (let index = 0; index < count; index += 1) await once(`${base}/page-${index}`);
  } else if (mode === "redirect") {
    // One logical fetch, `count` hops: each hop is a fresh call and must be counted.
    await followManually(`${base}/redirect/${count - 1}`);
  } else if (mode === "retry") {
    // The same URL fetched repeatedly. A retry is not cheaper than a first attempt.
    for (let index = 0; index < count; index += 1) await once(`${base}/page-retried`);
  } else if (mode === "hosts") {
    // One request per named host, addressed by that host's own name so the accounting records
    // it as the cohort's host, and resolved to the parent's loopback server so nothing leaves
    // the machine. The name reaches `http.request` as `hostname`, which is what the wrapper reads.
    const { port } = new URL(base);
    const loopback = (_host, options, callback) => (options?.all ? callback(null, [{ address: "127.0.0.1", family: 4 }])
      : callback(null, "127.0.0.1", 4));
    for (const hostname of String(process.argv[4] || "").split(",").filter(Boolean)) {
      await new Promise((resolve, reject) => {
        const request = http.request({ hostname, port: Number(port), path: "/capture", method: "GET", lookup: loopback }, (response) => {
          response.resume();
          response.on("end", resolve);
        });
        request.on("error", reject);
        request.end();
      });
    }
  } else if (mode === "grandchild") {
    // `count` requests here, then a `node` grandchild (inheriting NODE_OPTIONS, so the preload)
    // makes `count` more: the two processes must share one start allowance.
    for (let index = 0; index < count; index += 1) await once(`${base}/parent-${index}`);
    const child = spawnSync(process.execPath, [process.argv[1], "requests", base, String(count)], { encoding: "utf8" });
    process.stderr.write(child.stderr || "");
    if (child.status !== 0) throw Object.assign(new Error("grandchild exited " + child.status), { code: "GRANDCHILD_FAILED" });
  } else if (mode === "concurrent") {
    // Two `node` grandchildren started together, each making `count` requests: they race for the
    // same last starts, and the allowance must still hold exactly.
    const run = () => new Promise((resolve) => {
      const child = spawn(process.execPath, [process.argv[1], "requests", base, String(count)], { stdio: ["ignore", "ignore", "inherit"] });
      child.on("close", resolve);
    });
    await Promise.all([run(), run()]);
  } else if (mode === "fetch") {
    // fetch, one hop at a time (redirect "manual"), as the accounting requires.
    for (let index = 0; index < count; index += 1) {
      const response = await fetch(`${base}/fetch-${index}`, { redirect: "manual" });
      await response.arrayBuffer();
    }
  } else if (mode === "orphan") {
    // A sibling that died holding the launch's start lock: the next start must refuse at once.
    const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    fs.writeFileSync(process.env.CATALYST_ANCHOR_ACCOUNTING_PROOF + ".lock", dead.stdout);
    await once(`${base}/after-orphan`);
  } else if (mode === "interrupt") {
    // Consumption is written before the transport runs, so a process killed mid-request
    // overcounts rather than undercounts. The parent kills this process during the hang.
    await once(`${base}/page-before-hang`);
    await once(`${base}/hang`);
  } else {
    throw new Error("unknown workload mode: " + mode);
  }
  process.stdout.write(JSON.stringify({ mode, count, ok: true }) + "\n");
} catch (error) {
  process.stderr.write(String(error?.code || "") + ": " + String(error?.message || error) + "\n");
  process.exitCode = 1;
}
