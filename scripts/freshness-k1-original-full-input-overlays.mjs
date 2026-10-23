// Fixed TEST overlays preserve original lexical values and declare changed executed bytes.
// This data-only builder cannot launch a child or grant execution authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const refused = () => { throw new Error("K1_FIXED_INPUT_OVERLAY_REFUSED"); };
const OBSERVER = new URL("./freshness-k1-original-full-preload.mjs", import.meta.url);
const PINS = Object.freeze({
  "run.mjs": "3c1070e251b5868ec00b48d4758e4d26853bb2ebd9700703318f475bb12b4dca",
  "lib/secure-transport.mjs": "23e3ec357ae2f8c249c2947f5754c22438cbf45ff8f5c427cc620042e2fd9059",
  "lib/transport-cache.mjs": "ed99f578595d047cff1f0ef663fbad3400fd536bb289568a49ce4f0d7781d1d7",
  "lib/retention.mjs": "919c56a37457e3d648ab20ef113664506f84d39d02490f535c72f58eefd2bd02",
  "lib/request-admission.mjs": "add540fde1ea6c40de77749f7f392fa1cbdea3dec42c5f59c239d87295880128",
  "lib/control-plane.mjs": "0fd1a647d250049c87cb3998cc768774f838b7995794ebf2026669de057d8581",
});
function replace(text, before, after, count = 1) {
  if (text.split(before).length !== count + 1) refused();
  return text.split(before).join(after);
}
function retainedFunction(text, name, change) {
  const start = text.indexOf("export function " + name + "("), end = text.indexOf("\n}\n", start) + 2;
  if (start < 0 || end <= start) refused();
  return text.slice(0, start) + change(text.slice(start, end)) + text.slice(end);
}
function scheduler(text) {
  text = retainedFunction(text, "createHostRequestScheduler", body => {
    body = replace(body, "  const tails = new Map();", '  _k1FullInput("scheduler-created", { minimumDelayMs, maximumDelayMs, maximumCooldownMs });\n  let _k1Requests = 0;\n  const tails = new Map();');
    body = replace(body, "  const times = () => {", "  const times = (_k1RequestId, _k1Phase, _k1Loop) => {");
    body = replace(body, "      const wall = Number(clock()), elapsed = Number(monotonicClock());",
      '      const wall = Number(clock()), elapsed = Number(monotonicClock());\n      _k1FullInput("scheduler-times", { requestId: _k1RequestId, phase: _k1Phase, loop: _k1Loop, wall, elapsed });');
    body = replace(body, "    counters.requests += 1;", '    counters.requests += 1;\n    const _k1RequestId = ++_k1Requests;\n    _k1FullInput("scheduler-request", { requestId: _k1RequestId, hostname, key, deadlineAt });');
    body = replace(body, "    globalTail = tail;\n    let failed = false;", '    globalTail = tail;\n    _k1FullInput("scheduler-queue-installed", { requestId: _k1RequestId, key });\n    let _k1Loop = 0;\n    let failed = false;');
    body = replace(body, "      await prior.catch(() => undefined);\n      const randomValue = Number(random());",
      '      await prior.catch(() => undefined);\n      _k1FullInput("scheduler-admitted", { requestId: _k1RequestId, key });\n      const randomValue = Number(random());\n      _k1FullInput("scheduler-random", { requestId: _k1RequestId, value: randomValue });');
    body = replace(body, "        const now = times();", '        const now = times(_k1RequestId, "LOOP", ++_k1Loop);');
    body = replace(body, "        await wait(remaining);", '        _k1FullInput("scheduler-wait-enter", { requestId: _k1RequestId, remaining });\n        try {\n          await wait(remaining);\n          _k1FullInput("scheduler-wait-settled", { requestId: _k1RequestId, status: "FULFILLED" });\n        } catch (_k1Error) {\n          _k1FullInput("scheduler-wait-settled", { requestId: _k1RequestId, status: "REJECTED" });\n          throw _k1Error;\n        }');
    body = replace(body, "      const beforeOperation = times();", '      const beforeOperation = times(_k1RequestId, "BEFORE_OPERATION", _k1Loop);');
    body = replace(body, "      return await operation();", '      _k1FullInput("scheduler-operation-enter", { requestId: _k1RequestId, key });\n      try {\n        const _k1Value = await operation();\n        _k1FullInput("scheduler-operation-settled", { requestId: _k1RequestId, status: "FULFILLED" });\n        return _k1Value;\n      } catch (_k1Error) {\n        _k1FullInput("scheduler-operation-settled", { requestId: _k1RequestId, status: "REJECTED" });\n        throw _k1Error;\n      }');
    body = replace(body, "        const completed = times();", '        const completed = times(_k1RequestId, "COMPLETION", _k1Loop);');
    body = replace(body, "        lastGlobalCompletedAt = completed.elapsed;", '        lastGlobalCompletedAt = completed.elapsed;\n        _k1FullInput("scheduler-completion-updated", { requestId: _k1RequestId, key });');
    body = replace(body, "        release();\n        tail.then(() => {\n          if (tails.get(key) === tail) tails.delete(key);\n        });", '        release();\n        _k1FullInput("scheduler-released", { requestId: _k1RequestId, key });\n        tail.then(() => {\n          if (tails.get(key) === tail) tails.delete(key);\n          _k1FullInput("scheduler-cleanup", { requestId: _k1RequestId, key, activeHostQueues: tails.size });\n        });');
    body = replace(body, "        const now = Number(clock());\n        cooldownUntil.set", '        _k1FullInput("scheduler-defer-input", { hostname, key, requestedDelayMs });\n        const now = _k1FullInput("scheduler-defer-clock", Number(clock()));\n        cooldownUntil.set');
    body = replace(body, "        return delayMs;", '        _k1FullInput("scheduler-defer-result", { key, delayMs, cooldownUntil: cooldownUntil.get(key) });\n        return delayMs;');
    body = replace(body, "      value() {\n        return Object.freeze({\n          ...counters,", '      value() {\n        _k1FullInput("scheduler-stats-begin", null);\n        return _k1FullInput("scheduler-stats-result", Object.freeze({\n          ...counters,');
    body = replace(body, "          activeHostCooldowns: [...cooldownUntil.values()].filter((value) => value > Number(clock())).length,\n        });",
      '          activeHostCooldowns: [...cooldownUntil.values()].filter((value) => value > _k1FullInput("scheduler-stats-clock", Number(clock()))).length,\n        }));');
    return body;
  });
  return text;
}
function cache(text) {
  return retainedFunction(text, "createPersistentConditionalRequestCache", body => {
    body = replace(body, "    persist() {\n      const timestamp = Number(clock());", '    persist() {\n      const timestamp = _k1FullInput("cache-persist-clock", Number(clock()));');
    return body;
  });
}
function retention(text) {
  for (const [name, kind, defaults] of [
    ["pruneOperationalArtifacts", "operational", "attemptRetentionDays, diagnosticRetentionDays, inflightRetentionDays, gatewayRetentionDays, rollbackRetentionDays, activeAttemptIds"],
    ["pruneUntrustedCaptures", "capture", "captureRetentionDays"],
  ]) text = retainedFunction(text, name, body => {
    body = replace(body, '  if (!Number.isFinite(nowMs)) throw new Error("retention clock is invalid");',
      '  if (!Number.isFinite(nowMs)) throw new Error("retention clock is invalid");\n  _k1FullInput("retention-' + kind + '-input", { stateRoot, nowMs, ' + defaults + ', softQuotaBytes, hardQuotaBytes, pins });');
    body = replace(body, "return {", 'return _k1FullInput("retention-' + kind + '-result", {', 2);
    body = replace(body, "      quota: quotaReport(retainedBytes.total, softQuotaBytes, hardQuotaBytes),\n    };",
      "      quota: quotaReport(retainedBytes.total, softQuotaBytes, hardQuotaBytes),\n    });");
    body = replace(body, "    quota: quotaReport(retainedBytes.total, softQuotaBytes, hardQuotaBytes),\n  };",
      "    quota: quotaReport(retainedBytes.total, softQuotaBytes, hardQuotaBytes),\n  });");
    return body;
  });
  return text;
}
function journal(text) {
  return retainedFunction(text, "createRequestAdmissionControl", body => replace(body,
    'at: new Date().toISOString() }) + "\\n"',
    'at: _k1FullInput("admission-journal-prewrite", { namespace, kind, attemptId, eventType: event.type, id: event.id ?? null, sourceId: event.sourceId ?? null, url: event.url ?? null, at: new Date().toISOString() }).at }) + "\\n"'));
}
function heartbeat(text) {
  return replace(text, '  const nextRetryAt = new Date(clock().getTime() + 15 * 60 * 1000).toISOString();',
    '  const nextRetryAt = new Date(_k1FullInput("remote-heartbeat-clock", clock().getTime()) + 15 * 60 * 1000).toISOString();');
}
function run(text) {
  text = replace(text, "  const started = Date.now();", '  const started = _k1FullInput("run-start-clock", Date.now());');
  const duration = "      durationMs: Date.now() - started,";
  if (text.split(duration).length !== 3) refused();
  const parts = text.split(duration);
  text = parts[0] + '      durationMs: _k1FullInput("run-summary-clock", Date.now()) - started,' + parts[1]
    + '      durationMs: _k1FullInput("run-output-clock", Date.now()) - started,' + parts[2];
  text = replace(text, "    const retentionHealth = buildRetentionHealthReport({", '    const retentionHealth = buildRetentionHealthReport(_k1FullInput("retention-health-input", {');
  text = replace(text, "      operational: operationalRetention,\n    });\n    queueRetentionHealth(", "      operational: operationalRetention,\n    }));\n    queueRetentionHealth(");
  const pause = "    captureRetention = pruneUntrustedCaptures(context.stateRoot, new Date(), {";
  text = replace(text, pause, "    await pauseK1OriginalFullRetention();\n" + pause);
  return text;
}
/** Six exact original files only. No supplied transformation, path, callback, workload or execution authority. */
export function originalFullTestInputOverlay(relativePath, bytes) {
  if (arguments.length !== 2 || typeof relativePath !== "string" || !Object.hasOwn(PINS, relativePath) || !Buffer.isBuffer(bytes)
    || sha(bytes) !== PINS[relativePath]) refused();
  let text = bytes.toString("utf8");
  if (text.includes("_k1FullInput")) refused();
  text = relativePath === "run.mjs" ? run(text) : relativePath === "lib/secure-transport.mjs" ? scheduler(text)
    : relativePath === "lib/transport-cache.mjs" ? cache(text) : relativePath === "lib/retention.mjs" ? retention(text)
      : relativePath === "lib/request-admission.mjs" ? journal(text) : heartbeat(text);
  const imported = 'import { observeK1OriginalFullInput as _k1FullInput' + (relativePath === "run.mjs" ? ', pauseK1OriginalFullRetention' : '')
    + ' } from ' + JSON.stringify(OBSERVER.href) + ';\n';
  if (relativePath === "run.mjs") {
    if (!text.startsWith("#!/usr/bin/env node\n")) refused();
    text = "#!/usr/bin/env node\n" + imported + text.slice("#!/usr/bin/env node\n".length);
  } else text = imported + text;
  const executing = Buffer.from(text);
  return Object.freeze({ bytes: executing, descriptor: Object.freeze({
    domain: "ORIGINAL_FULL_LEXICAL_INPUT_TEST_ONLY", relativePath, atRestSha256: sha(bytes), executingTestSha256: sha(executing),
    overlayBuilderSha256: sha(fs.readFileSync(new URL(import.meta.url))), observerModuleSha256: sha(fs.readFileSync(OBSERVER)),
    executionAuthority: false, counted: false,
  }) });
}

/** The complete fixed package; no caller-supplied descriptors, transforms or optional modules. */
export function originalFullTestInputOverlayPackage(runtimeRoot) {
  if (arguments.length !== 1 || typeof runtimeRoot !== "string" || path.resolve(runtimeRoot) !== runtimeRoot
    || fs.realpathSync(runtimeRoot) !== runtimeRoot) refused();
  const modules = Object.entries(PINS).map(([relativePath]) => {
    const original = fs.readFileSync(path.join(runtimeRoot, relativePath));
    const overlay = originalFullTestInputOverlay(relativePath, original);
    return Object.freeze({ relativePath, original, bytes: overlay.bytes, descriptor: overlay.descriptor });
  });
  const descriptor = Object.freeze({ domain: "ORIGINAL_FULL_SIX_MODULE_INPUT_TEST_ONLY",
    overlayBuilderSha256: sha(fs.readFileSync(new URL(import.meta.url))),
    observerModuleSha256: sha(fs.readFileSync(OBSERVER)),
    inputContractSha256: sha(fs.readFileSync(new URL("./freshness-k1-original-full-input-contract.mjs", import.meta.url))),
    modules: Object.freeze(modules.map(({ descriptor: item }) => Object.freeze({ relativePath: item.relativePath,
      atRestSha256: item.atRestSha256, executingTestSha256: item.executingTestSha256 }))), executionAuthority: false, counted: false });
  if (modules.some(item => item.descriptor.overlayBuilderSha256 !== descriptor.overlayBuilderSha256
    || item.descriptor.observerModuleSha256 !== descriptor.observerModuleSha256)) refused();
  return Object.freeze({ modules: Object.freeze(modules), descriptor });
}
