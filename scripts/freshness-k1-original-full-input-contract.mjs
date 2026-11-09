// Closed TEST observations of original lexical inputs; this format never grants execution authority.
import crypto from "node:crypto";
import { types } from "node:util";
const refuse = () => { throw new Error("K1_ORIGINAL_INPUT_TRACE_REFUSED"); };
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fields = (value, names) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join() === names.split(" ").sort().join();
const integer = value => Number.isSafeInteger(value) && value >= 0;
const number = value => typeof value === "number" && Number.isFinite(value);
const SHAPES = Object.freeze({
  "admission-journal-prewrite": "namespace kind attemptId eventType id sourceId url at",
  "scheduler-created": "minimumDelayMs maximumDelayMs maximumCooldownMs",
  "scheduler-times": "requestId phase loop wall elapsed",
  "scheduler-request": "requestId hostname key deadlineAt",
  "scheduler-queue-installed": "requestId key", "scheduler-admitted": "requestId key",
  "scheduler-random": "requestId value", "scheduler-wait-enter": "requestId remaining",
  "scheduler-wait-settled": "requestId status", "scheduler-operation-enter": "requestId key",
  "scheduler-operation-settled": "requestId status", "scheduler-completion-updated": "requestId key",
  "scheduler-released": "requestId key", "scheduler-cleanup": "requestId key activeHostQueues",
  "scheduler-defer-input": "hostname key requestedDelayMs", "scheduler-defer-result": "key delayMs cooldownUntil",
  "scheduler-stats-result": "requests waitCount totalWaitMs cooldownDeferrals cooldownWaits totalCooldownWaitMs maximumObservedCooldownMs activeHostQueues activeHostCooldowns",
  "retention-capture-input": "stateRoot nowMs captureRetentionDays softQuotaBytes hardQuotaBytes pins",
  "retention-operational-input": "stateRoot nowMs attemptRetentionDays diagnosticRetentionDays inflightRetentionDays gatewayRetentionDays rollbackRetentionDays softQuotaBytes hardQuotaBytes pins activeAttemptIds",
  "retention-capture-result": "removedAttempts removedMetadataFiles removedObjects retainedPins missingPins unsafeEntries objectPruneDeferred retainedBytes quota",
  "retention-operational-result": "removedAttempts removedDiagnostics removedInflight removedGatewayPackets removedRollbackBundles retainedPins missingPins unresolvedInflight unsafeEntries pruneDeferred retainedBytes quota",
  "retention-health-input": "attemptId checkedAt capture operational",
});
const CLOCKS = new Set(["cache-persist-clock", "scheduler-defer-clock", "scheduler-stats-clock", "run-start-clock", "run-summary-clock", "remote-heartbeat-clock", "run-output-clock"]);
/** Descriptor-only copying: no getters, proxies, prototypes with behavior, mutation, clock or entropy. */
export function copyOriginalFullInputData(value) {
  let nodes = 0, bytes = 0;
  function copy(item, depth) {
    if (++nodes > 8192 || depth > 12) refuse();
    if (item === null || typeof item === "boolean") return item;
    if (typeof item === "number") { if (!number(item)) refuse(); return item; }
    if (typeof item === "string") { bytes += Buffer.byteLength(item); if (item.length > 8192 || bytes > 131072) refuse(); return item; }
    if (typeof item !== "object" || types.isProxy(item)) refuse();
    const array = Array.isArray(item), proto = Object.getPrototypeOf(item);
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) refuse();
    const descriptors = Object.getOwnPropertyDescriptors(item), keys = Reflect.ownKeys(descriptors);
    if (keys.some(key => typeof key !== "string" || !Object.hasOwn(descriptors[key], "value"))) refuse();
    if (array) {
      const count = descriptors.length?.value;
      if (!integer(count) || count > 2048 || keys.length !== count + 1) refuse();
      const out = [];
      for (let i = 0; i < count; i++) { if (!Object.hasOwn(descriptors, String(i))) refuse(); out.push(copy(descriptors[i].value, depth + 1)); }
      return Object.freeze(out);
    }
    const out = Object.create(null);
    for (const key of keys) {
      if (!descriptors[key].enumerable || key.length > 200 || ["__proto__", "constructor", "prototype"].includes(key)) refuse();
      out[key] = copy(descriptors[key].value, depth + 1);
    }
    return Object.freeze(out);
  }
  return copy(value, 0);
}
function retentionResult(kind, data) {
  const capture = kind === "retention-capture-result";
  const record = (value, names) => fields(value, names) && Object.values(value).every(integer);
  const counts = capture ? "removedAttempts removedMetadataFiles removedObjects missingPins unsafeEntries"
    : "removedAttempts removedDiagnostics removedInflight removedGatewayPackets removedRollbackBundles missingPins unsafeEntries";
  if (counts.split(" ").some(name => !integer(data[name]))
    || typeof data[capture ? "objectPruneDeferred" : "pruneDeferred"] !== "boolean"
    || !record(data.retainedPins, capture ? "metadataFiles objectHashes" : "attemptIds gatewayPackets rollbackBundles")
    || !record(data.retainedBytes, capture ? "attemptMetadata captureObjects total" : "attemptArtifacts diagnostics inflight gatewayPackets rollbackBundles sqlite total")) refuse();
  const total = data.retainedBytes.total;
  if (Object.entries(data.retainedBytes).filter(([name]) => name !== "total").reduce((sum, [, count]) => sum + count, 0) !== total) refuse();
  if (!capture && (!record(data.unresolvedInflight, "namespaces associationInvalid journalUnreadable lifecycleInvalid openRequests schemaUnsupported")
    || Object.entries(data.unresolvedInflight).filter(([name]) => name !== "namespaces").reduce((sum, [, count]) => sum + count, 0) !== data.unresolvedInflight.namespaces)) refuse();
  const quota = data.quota;
  if (!fields(quota, "status softQuotaBytes hardQuotaBytes overageBytes") || !integer(quota.softQuotaBytes) || !integer(quota.hardQuotaBytes)
    || quota.softQuotaBytes < 1024 ** 2 || quota.softQuotaBytes > quota.hardQuotaBytes || quota.hardQuotaBytes > 1024 ** 4 || !integer(quota.overageBytes)) refuse();
  const status = total > quota.hardQuotaBytes ? "HARD_EXCEEDED" : total > quota.softQuotaBytes ? "SOFT_EXCEEDED" : "WITHIN_LIMIT";
  if (quota.status !== status || quota.overageBytes !== Math.max(0, total - (status === "HARD_EXCEEDED" ? quota.hardQuotaBytes : quota.softQuotaBytes))) refuse();
}
export function parseOriginalFullInput(kind, value) {
  if (kind === "https-hop-input") return closedHttpsHop(copyOriginalFullInputData(value));
  if (kind === "https-final-input") return closedHttpsFinal(copyOriginalFullInputData(value));
  if (typeof kind !== "string" || !CLOCKS.has(kind) && !Object.hasOwn(SHAPES, kind) && kind !== "scheduler-stats-begin") refuse();
  const data = copyOriginalFullInputData(value);
  if (CLOCKS.has(kind)) { if (!number(data)) refuse(); }
  else if (kind === "scheduler-stats-begin") { if (data !== null) refuse(); }
  else if (!fields(data, SHAPES[kind])) refuse();
  if (kind === "retention-capture-result" || kind === "retention-operational-result") retentionResult(kind, data);
  return data;
}
export function originalFullInputPrefix(inputTrace) {
  if (!Array.isArray(inputTrace) || inputTrace.length > 512) refuse();
  return Object.freeze({ count: inputTrace.length, sha256: hash(inputTrace) });
}
/** Replayed independently by the parent. A successful format check still leaves SQL/files and owner continuation held. */
function inspectOriginalInputTrace({ inputTrace, trace, attemptId, stateRoot, prefix = null, terminal = false, starts = null }, runKind) {
  inputTrace = copyOriginalFullInputData(inputTrace);
  trace = copyOriginalFullInputData(trace);
  if (prefix !== null) prefix = copyOriginalFullInputData(prefix);
  if (starts !== null) starts = copyOriginalFullInputData(starts);
  if (!Array.isArray(inputTrace) || inputTrace.length < 3 || inputTrace.length > 512 || !Array.isArray(trace) || trace.length > 256
    || Buffer.byteLength(JSON.stringify([inputTrace, trace])) > 2 * 1024 * 1024 || typeof attemptId !== "string" || typeof stateRoot !== "string") refuse();
  const requests = new Map(), tails = new Map(), lastCompleted = new Map(), cooldowns = new Map(), operations = [];
  const counters = { requests: 0, waitCount: 0, totalWaitMs: 0, cooldownDeferrals: 0, cooldownWaits: 0, totalCooldownWaitMs: 0, maximumObservedCooldownMs: 0 };
  let journalLimits = false, journalAt = null, admissions = 0, created = false, elapsed = null, globalCompleted = null, active = null, cache = false, stats = false, statsAt = null;
  let defer = null, phase = "START", start = null, summary = null, capture = null, operational = null, previousMethodCount = 0;
  const originalInputProjection = { journalTimes: [] };
  const pins = trace.filter(row => row.method === "retentionPins" && row.completed);
  const begin = trace.findIndex(row => row.method === "begin" && row.completed);
  const retentionIndex = trace.findIndex(row => row.method === "retentionPins" && row.completed);
  const after = (index, method) => trace.slice(0, index).some(row => row.method === method && row.completed);
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const normalized = host => typeof host === "string" ? host.trim().toLowerCase().replace(/^www\./u, "") : "";
  // Native scheduling preserves www and removes one trailing dot; accounting uses its existing bare domain.
  const schedulerHost = host => typeof host === "string" ? host.toLowerCase().replace(/\.$/u, "") : "";
  const scheduledHostInScope = key => ["paypal.com", "onepay.com", "www.paypal.com", "www.onepay.com"].includes(key);
  function must(value) { if (!value) refuse(); }
  for (let index = 0; index < inputTrace.length; index++) {
    const row = copyOriginalFullInputData(inputTrace[index]);
    must(fields(row, "index methodCount attemptId afterAck kind value") && row.index === index && integer(row.methodCount)
      && row.methodCount >= previousMethodCount && row.methodCount <= trace.length && typeof row.afterAck === "boolean");
    previousMethodCount = row.methodCount;
    const value = parseOriginalFullInput(row.kind, row.value), kind = row.kind;
    if (index === 0) {
      must(kind === "run-start-clock" && row.methodCount === 0 && row.attemptId === null && row.afterAck === false && value > 0);
      start = value; originalInputProjection.runStartedMs = value; phase = "TRANSPORT"; continue;
    }
    must(row.attemptId === attemptId && kind !== "run-start-clock");
    if (kind === "admission-journal-prewrite") {
      must(phase === "TRANSPORT" && !cache && row.afterAck === false && row.methodCount > begin
        && value.namespace === stateRoot + "/artifacts/inflight/" + attemptId && value.kind === runKind && value.attemptId === attemptId
        && typeof value.at === "string" && new Date(value.at).toISOString() === value.at);
      const at = Date.parse(value.at); must(at >= start && (journalAt === null || at >= journalAt)); journalAt = at; originalInputProjection.journalTimes.push(value.at);
      if (value.eventType === "LIMITS") {
        must(!journalLimits && !created && row.methodCount === begin + 1 && value.id === null && value.sourceId === null && value.url === null); journalLimits = true;
      } else {
        const request = requests.get(active);
        must(journalLimits && request && request.stage === "OPERATING" && value.id === request.requestId
          && typeof value.url === "string" && new URL(value.url).protocol === "https:" && schedulerHost(new URL(value.url).hostname) === request.key);
        if (value.eventType === "STARTED") {
          must(!request.journalStarted && at >= request.operationAt && trace.some(row => row.method === "recordObservation"
            && row.arguments?.[1]?.sourceId === value.sourceId));
          request.journalStarted = value;
        } else if (value.eventType === "SETTLED") {
          must(request.journalStarted && !request.journalSettled && value.sourceId === request.journalStarted.sourceId && value.url === request.journalStarted.url);
          request.journalSettled = value;
        } else refuse();
      }
      continue;
    }
    if (kind.startsWith("scheduler-") || kind === "cache-persist-clock") {
      must(phase === "TRANSPORT" && row.afterAck === false && begin >= 0 && row.methodCount > begin);
      if (kind === "scheduler-created") { must(journalLimits && !created && row.methodCount === begin + 1 && value.minimumDelayMs === 2000 && value.maximumDelayMs === 2000 && value.maximumCooldownMs === 60000); created = true; continue; }
      must(created);
      if (kind === "scheduler-request") {
        must(!cache && !defer && value.requestId === requests.size + 1 && requests.size < 4
          && scheduledHostInScope(value.key) && schedulerHost(value.hostname) === value.key
          && number(value.deadlineAt) && value.deadlineAt > 0);
        requests.set(value.requestId, { ...value, stage: "REQUEST", loop: 0 }); counters.requests++; continue;
      }
      if (kind === "scheduler-defer-input") { must(!stats && !defer && schedulerHost(value.hostname) === value.key && scheduledHostInScope(value.key)
        && number(value.requestedDelayMs) && value.requestedDelayMs >= 0); defer = { ...value }; continue; }
      if (kind === "scheduler-defer-clock") { must(defer && !Object.hasOwn(defer, "clock")); defer.clock = value; continue; }
      if (kind === "scheduler-defer-result") {
        must(defer && number(defer.clock) && value.key === defer.key);
        const delay = Math.min(60000, Math.ceil(defer.requestedDelayMs)), until = Math.max(cooldowns.get(value.key) || 0, defer.clock + delay);
        must(value.delayMs === delay && value.cooldownUntil === until); cooldowns.set(value.key, until);
        counters.cooldownDeferrals++; counters.maximumObservedCooldownMs = Math.max(counters.maximumObservedCooldownMs, delay); defer = null; continue;
      }
      if (kind === "cache-persist-clock") { must(!cache && !defer && active === null && requests.size >= 2 && tails.size === 0
        && [...requests.values()].every(request => request.stage === "CLEANUP")); cache = true; originalInputProjection.cachePersistMs = value; continue; }
      if (kind === "scheduler-stats-begin") { must(cache && !stats && !statsAt); statsAt = { values: [...cooldowns.values()], clocks: [] }; continue; }
      if (kind === "scheduler-stats-clock") { must(statsAt && statsAt.clocks.length < statsAt.values.length); statsAt.clocks.push(value); continue; }
      if (kind === "scheduler-stats-result") {
        must(statsAt && !stats && statsAt.clocks.length === statsAt.values.length);
        const computedStats = { ...counters, activeHostQueues: tails.size, activeHostCooldowns: statsAt.values.filter((until, i) => until > statsAt.clocks[i]).length };
        must(same(value, computedStats)); originalInputProjection.schedulerStats = Object.freeze(computedStats);
        stats = true; phase = "RETENTION"; continue;
      }
      must(!cache && !defer);
      const request = requests.get(value.requestId); must(request);
      if (Object.hasOwn(value, "key")) must(value.key === request.key);
      const step = (before, next) => { must(request.stage === before); request.stage = next; };
      if (kind === "scheduler-queue-installed") { step("REQUEST", "QUEUED"); tails.set(request.key, request.requestId); }
      else if (kind === "scheduler-admitted") { step("QUEUED", "ADMITTED"); must(active === null && request.requestId === ++admissions); active = request.requestId; request.spacing = (lastCompleted.get(request.key) || 0) + 2000; }
      else if (kind === "scheduler-random") { step("ADMITTED", "RANDOM"); must(value.value === 0); }
      else if (kind === "scheduler-times") {
        must(active === request.requestId && number(value.wall) && number(value.elapsed) && value.elapsed >= 0 && (elapsed === null || value.elapsed >= elapsed)); elapsed = value.elapsed;
        if (value.phase === "LOOP") {
          must(["RANDOM", "WAITED"].includes(request.stage) && value.loop === ++request.loop);
          const host = Math.max(0, request.spacing - value.wall), cooldown = Math.max(0, (cooldowns.get(request.key) || 0) - value.wall);
          const global = globalCompleted === null ? 0 : Math.max(0, 500 - (value.elapsed - globalCompleted));
          request.remaining = Math.max(host, cooldown, global); request.cooldownWait = cooldown >= Math.max(host, global) && cooldown > 0;
          must(value.wall + request.remaining < request.deadlineAt); request.stage = request.remaining === 0 ? "READY" : "LOOP";
        } else if (value.phase === "BEFORE_OPERATION") {
          step("READY", "BEFORE_OPERATION"); must(value.loop === request.loop && value.wall < request.deadlineAt);
          request.operationAt = value.wall; if ((cooldowns.get(request.key) || 0) <= value.wall) cooldowns.delete(request.key);
        } else if (value.phase === "COMPLETION") { step("SETTLED", "COMPLETION"); must(value.loop === request.loop); must(value.wall >= Date.parse(request.journalSettled.at)); request.completed = value; }
        else refuse();
      } else if (kind === "scheduler-wait-enter") { step("LOOP", "WAITING"); must(value.remaining === request.remaining && value.remaining > 0);
        counters.waitCount++; counters.totalWaitMs += value.remaining; if (request.cooldownWait) { counters.cooldownWaits++; counters.totalCooldownWaitMs += value.remaining; } }
      else if (kind === "scheduler-wait-settled") { step("WAITING", "WAITED"); must(value.status === "FULFILLED"); }
      else if (kind === "scheduler-operation-enter") { step("BEFORE_OPERATION", "OPERATING"); operations.push(request); }
      else if (kind === "scheduler-operation-settled") { step("OPERATING", "SETTLED"); must(value.status === "FULFILLED" && request.journalSettled); }
      else if (kind === "scheduler-completion-updated") { step("COMPLETION", "UPDATED"); lastCompleted.set(request.key, request.completed.wall); globalCompleted = request.completed.elapsed; }
      else if (kind === "scheduler-released") { step("UPDATED", "RELEASED"); must(active === request.requestId); active = null; }
      else if (kind === "scheduler-cleanup") { step("RELEASED", "CLEANUP"); if (tails.get(request.key) === request.requestId) tails.delete(request.key); must(value.activeHostQueues === tails.size); }
      else refuse();
      continue;
    }
    must(phase !== "TRANSPORT" && stats && pins.length === 1 && row.afterAck === true && row.methodCount > retentionIndex);
    if (kind === "retention-capture-input" || kind === "retention-operational-input") {
      const isCapture = kind === "retention-capture-input";
      must(phase === (isCapture ? "RETENTION" : "CAPTURE_DONE") && row.methodCount === retentionIndex + 1
        && value.stateRoot === stateRoot && number(value.nowMs) && value.nowMs >= start && same(value.pins, pins[0].returned));
      must(value.softQuotaBytes === (isCapture ? 2 : 1) * 1024 ** 3 && value.hardQuotaBytes === (isCapture ? 4 : 2) * 1024 ** 3);
      if (isCapture) must(value.captureRetentionDays === 45);
      else must(value.attemptRetentionDays === 400 && value.diagnosticRetentionDays === 90 && value.inflightRetentionDays === 7
        && value.gatewayRetentionDays === 400 && value.rollbackRetentionDays === 90 && same(value.activeAttemptIds, [attemptId]));
      originalInputProjection[isCapture ? "captureInput" : "operationalInput"] = value;
      phase = isCapture ? "CAPTURE_INPUT" : "OPERATIONAL_INPUT";
    } else if (kind === "retention-capture-result") { must(phase === "CAPTURE_INPUT" && row.methodCount === retentionIndex + 1); capture = value; phase = "CAPTURE_DONE"; }
    else if (kind === "retention-operational-result") { must(phase === "OPERATIONAL_INPUT" && row.methodCount === retentionIndex + 1); operational = value; phase = "OPERATIONAL_DONE"; }
    else if (kind === "retention-health-input") {
      must(phase === "OPERATIONAL_DONE" && row.methodCount === retentionIndex + 1 && value.attemptId === attemptId && same(value.capture, capture) && same(value.operational, operational)
        && typeof value.checkedAt === "string" && new Date(value.checkedAt).toISOString() === value.checkedAt); originalInputProjection.healthCheckedAt = value.checkedAt; phase = "HEALTH";
    } else if (kind === "run-summary-clock") { must(phase === "HEALTH" && value >= start && row.methodCount === trace.findIndex(row => row.method === "previewAttemptCommitState") + 1 && after(row.methodCount, "previewAttemptCommitState")); summary = value; phase = "SUMMARY"; }
    else if (kind === "remote-heartbeat-clock") {
      must(runKind === "FULL" && phase === "SUMMARY" && value >= summary && row.methodCount === trace.length - 1
        && trace[row.methodCount]?.method === "upsertRemoteDelivery" && after(row.methodCount, "publish") && after(row.methodCount, "markPublished")
        && trace[row.methodCount].arguments?.[1]?.nextRetryAt === new Date(value + 15 * 60 * 1000).toISOString());
      originalInputProjection.remoteRetryMs = value; phase = "REMOTE_CLOCK";
    }
    else if (kind === "run-output-clock") {
      must(value >= summary && row.methodCount === trace.length && (runKind === "FULL"
        ? phase === "REMOTE_CLOCK" && trace.at(-1)?.method === "upsertRemoteDelivery" && after(row.methodCount, "upsertRemoteDelivery")
        : phase === "SUMMARY" && trace.at(-1)?.method === "markPublished" && after(row.methodCount, "publish") && after(row.methodCount, "markPublished")));
      phase = "OUTPUT";
    }
    else refuse();
  }
  if (prefix !== null) {
    must(fields(prefix, "count sha256") && integer(prefix.count) && prefix.count > 0 && prefix.count <= inputTrace.length
      && hash(inputTrace.slice(0, prefix.count)) === prefix.sha256);
    must(inputTrace.slice(0, prefix.count).every(row => !row.afterAck) && inputTrace.slice(prefix.count).every(row => row.afterAck));
  }
  must(terminal ? phase === "OUTPUT" && prefix !== null : phase === "RETENTION");
  if (starts !== null) {
    must(Array.isArray(starts) && starts.length === operations.length);
    starts.forEach((entry, index) => { const operation = operations[index], at = Date.parse(entry.at);
      must(normalized(entry.host) === normalized(operation.key) && number(at) && at >= operation.operationAt && at <= operation.completed.wall); });
  }
  return Object.freeze({ inputCount: inputTrace.length, requestCount: requests.size, originalInputs: terminal ? Object.freeze({ ...originalInputProjection, journalTimes: Object.freeze([...originalInputProjection.journalTimes]), captureResult: capture, operationalResult: operational, summaryMs: summary }) : null, sqlAndFilesExact: false, executionAuthority: false, counted: false });
}

/** Parent-only registry association from its private, preclosed environment binding. This returns no permit. */
export function assertOriginalFullJournalSources(inputTrace, bindings) {
  const rows = copyOriginalFullInputData(inputTrace), sources = copyOriginalFullInputData(bindings);
  if (!Array.isArray(rows) || !Array.isArray(sources) || sources.length !== 2
    || sources.some(row => !fields(row, "sourceId url") || typeof row.sourceId !== "string" || typeof row.url !== "string"
      || new URL(row.url).href !== row.url || new URL(row.url).protocol !== "https:")
    || new Set(sources.map(row => row.sourceId)).size !== 2 || new Set(sources.map(row => row.url)).size !== 2) refuse();
  const seen = new Set(); let starts = 0;
  for (const row of rows) if (row.kind === "admission-journal-prewrite") {
    const event = parseOriginalFullInput(row.kind, row.value);
    if (event.eventType === "LIMITS") continue;
    const source = sources.find(source => source.sourceId === event.sourceId);
    if (!source || source.url !== event.url || !["STARTED", "SETTLED"].includes(event.eventType)) refuse();
    if (event.eventType === "STARTED") { seen.add(event.sourceId); starts++; }
  }
  if (starts < 2 || starts > 4 || seen.size !== 2) refuse();
}

export const ORIGINAL_FULL_HTTPS_PROFILE = "ORIGINAL_HTTPS_TWO_200_HTML_NO_VALIDATORS_V1";
const HTTPS_HOP_KEYS = "attemptId sourceId phase admissionId attempt hop requestedUrl hopUrl status headers rawBodyHash rawBodyByteLength";
const HTTPS_FINAL_KEYS = "attemptId sourceId phase admissionId attempt hop requestedUrl rawFinalUrl rawRedirectHosts rawBodyHash rawBodyByteLength";
const HTTPS_HEADERS = "content-type content-length location etag last-modified retry-after";
function closedHttpsIdentity(value, runKind = "FULL") {
  if (typeof value.attemptId !== "string" || !new RegExp("^"+runKind.toLowerCase()+"-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$").test(value.attemptId)
    || typeof value.sourceId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.sourceId)
    || value.phase !== "FIRST_PASS" || !Number.isSafeInteger(value.admissionId) || value.admissionId < 1 || value.admissionId > 2
    || value.attempt !== 1 || value.hop !== 0 || typeof value.requestedUrl !== "string"
    || typeof value.rawBodyHash !== "string" || !/^[a-f0-9]{64}$/.test(value.rawBodyHash)
    || !integer(value.rawBodyByteLength) || value.rawBodyByteLength > 2 * 1024 * 1024) refuse();
  let url;
  try { url = new URL(value.requestedUrl); } catch { refuse(); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.port || url.href !== value.requestedUrl) refuse();
  return url;
}
function closedHttpsHop(value, runKind = "FULL") {
  if (!fields(value, HTTPS_HOP_KEYS)) refuse();
  closedHttpsIdentity(value, runKind);
  if (value.hopUrl !== value.requestedUrl || value.status !== 200 || !fields(value.headers, HTTPS_HEADERS)
    || Object.values(value.headers).some(value => value !== null && (typeof value !== "string" || value.length > 512 || Array.from(value).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)))
    || value.headers["content-type"] !== "text/html; charset=utf-8"
    || ["location", "etag", "last-modified", "retry-after"].some(key => value.headers[key] !== null)
    || value.headers["content-length"] !== null && value.headers["content-length"] !== String(value.rawBodyByteLength)) refuse();
  return value;
}
function closedHttpsFinal(value, runKind = "FULL") {
  if (!fields(value, HTTPS_FINAL_KEYS)) refuse();
  const url = closedHttpsIdentity(value, runKind);
  if (value.rawFinalUrl !== value.requestedUrl || !Array.isArray(value.rawRedirectHosts)
    || value.rawRedirectHosts.length !== 1 || value.rawRedirectHosts[0] !== url.hostname) refuse();
  return value;
}
/** Conditional closed-profile data only. Even a valid copy authenticates no producer, receipt or private owner. */
function parseOriginalHttpsTransportProfile(input, runKind) {
  const value = copyOriginalFullInputData(input);
  if (!fields(value, "profile attemptId records") || value.profile !== ORIGINAL_FULL_HTTPS_PROFILE
    || !Array.isArray(value.records) || value.records.length !== 2) refuse();
  const sources = new Set(), urls = new Set();
  for (const [index, record] of value.records.entries()) {
    if (!fields(record, HTTPS_HOP_KEYS + " rawFinalUrl rawRedirectHosts")) refuse();
    const { rawFinalUrl, rawRedirectHosts, ...hop } = record;
    closedHttpsHop(hop, runKind);
    closedHttpsFinal({ ...Object.fromEntries("attemptId sourceId phase admissionId attempt hop requestedUrl rawBodyHash rawBodyByteLength".split(" ").map(key => [key, record[key]])),
      rawFinalUrl, rawRedirectHosts }, runKind);
    if (record.attemptId !== value.attemptId || record.admissionId !== index + 1
      || sources.has(record.sourceId) || urls.has(record.requestedUrl)) refuse();
    sources.add(record.sourceId); urls.add(record.requestedUrl);
  }
  return value;
}
/**
 * Replay the same original scheduler/journal/retention contract plus two original HTTPS lexical facts.
 * The enclosing prefix still needs private parent/child authentication; this result is data/model evidence only.
 */
function inspectOriginalHttpsInputTrace(input, runKind) {
  const data = copyOriginalFullInputData(input);
  if (!fields(data, "inputTrace trace attemptId stateRoot prefix terminal starts bindings") || typeof data.terminal !== "boolean"
    || !Array.isArray(data.inputTrace) || data.inputTrace.length > 512 || !Array.isArray(data.bindings) || data.bindings.length !== 2
    || !fields(data.prefix, "count sha256") || !integer(data.prefix.count) || data.prefix.count < 1
    || data.prefix.count > data.inputTrace.length || hash(data.inputTrace.slice(0, data.prefix.count)) !== data.prefix.sha256) refuse();
  const beforeAck = data.inputTrace.slice(0, data.prefix.count);
  if (beforeAck.some(row => row.afterAck !== false) || data.inputTrace.slice(data.prefix.count).some(row => row.afterAck !== true)) refuse();
  let priorMethod = 0;
  for (const [index, row] of data.inputTrace.entries()) {
    if (!fields(row, "index methodCount attemptId afterAck kind value") || row.index !== index || !integer(row.methodCount)
      || row.methodCount < priorMethod || row.methodCount > data.trace.length) refuse();
    priorMethod = row.methodCount;
  }
  const httpsKind = row => row.kind === "https-hop-input" || row.kind === "https-final-input";
  const baseRows = data.inputTrace.filter(row => !httpsKind(row)).map((row, index) => ({ ...row, index }));
  const basePrefixRows = baseRows.filter(row => !row.afterAck);
  const base = inspectOriginalInputTrace({ inputTrace: baseRows, trace: data.trace, attemptId: data.attemptId,
    stateRoot: data.stateRoot, prefix: originalFullInputPrefix(basePrefixRows), terminal: data.terminal, starts: data.starts }, runKind);
  assertOriginalFullJournalSources(baseRows, data.bindings);
  const journal = data.inputTrace.map((row, index) => ({ row, index })).filter(({ row }) =>
    row.kind === "admission-journal-prewrite" && row.value.eventType !== "LIMITS");
  const starts = journal.filter(({ row }) => row.value.eventType === "STARTED");
  const settled = journal.filter(({ row }) => row.value.eventType === "SETTLED");
  if (base.requestCount !== 2 || starts.length !== 2 || settled.length !== 2
    || data.inputTrace.filter(row => row.kind === "scheduler-defer-input").length) refuse();
  const hops = new Map(), finals = new Map();
  for (const [index, row] of data.inputTrace.entries()) if (httpsKind(row)) {
    if (row.afterAck || row.attemptId !== data.attemptId) refuse();
    const value = row.kind === "https-hop-input" ? closedHttpsHop(row.value, runKind) : closedHttpsFinal(row.value, runKind);
    const started = starts.find(entry => entry.row.value.id === value.admissionId);
    const ended = settled.find(entry => entry.row.value.id === value.admissionId);
    const source = data.bindings.find(entry => entry.sourceId === value.sourceId);
    const observationIndex = data.trace.findIndex(entry => entry.method === "recordObservation" && entry.arguments?.[1]?.sourceId === value.sourceId);
    if (value.attemptId !== data.attemptId || !started || !ended || !source || source.url !== value.requestedUrl
      || started.row.value.sourceId !== value.sourceId || started.row.value.url !== value.requestedUrl
      || started.index >= index || observationIndex < 0 || row.methodCount > observationIndex) refuse();
    if (row.kind === "https-hop-input") {
      if (index >= ended.index || hops.has(value.admissionId)) refuse();
      hops.set(value.admissionId, { value, index });
    } else {
      const hop = hops.get(value.admissionId);
      if (!hop || ended.index >= index || finals.has(value.admissionId)
        || hop.value.rawBodyHash !== value.rawBodyHash || hop.value.rawBodyByteLength !== value.rawBodyByteLength
        || hop.value.sourceId !== value.sourceId || hop.value.requestedUrl !== value.requestedUrl) refuse();
      finals.set(value.admissionId, { value, index });
    }
  }
  if (hops.size !== 2 || finals.size !== 2) refuse();
  const records = [1, 2].map(id => {
    const { rawFinalUrl, rawRedirectHosts } = finals.get(id).value;
    return { ...hops.get(id).value, rawFinalUrl, rawRedirectHosts };
  });
  const transportProfile = parseOriginalHttpsTransportProfile({ profile: ORIGINAL_FULL_HTTPS_PROFILE, attemptId: data.attemptId, records }, runKind);
  return Object.freeze({ ...base, inputCount: data.inputTrace.length, transportProfile,
    inputOwnerProvenanceQualified: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
}

/** Original FULL contract remains fixed; SCOPED has its own fixed journal and publication tail. */
export function inspectOriginalFullInputTrace(input) { return inspectOriginalInputTrace(input, "FULL"); }
export function inspectOriginalFullHttpsInputTrace(input) { return inspectOriginalHttpsInputTrace(input, "FULL"); }
export function inspectOriginalScopedHttpsInputTrace(input) { return inspectOriginalHttpsInputTrace(input, "SCOPED"); }

/** Fixed SCOPED lexical parsing never changes the accepted FULL domain. */
export function parseOriginalScopedInput(kind,value){
  if(kind==="https-hop-input")return closedHttpsHop(copyOriginalFullInputData(value),"SCOPED");
  if(kind==="https-final-input")return closedHttpsFinal(copyOriginalFullInputData(value),"SCOPED");
  return parseOriginalFullInput(kind,value);
}
export function parseOriginalFullHttpsTransportProfile(input){return parseOriginalHttpsTransportProfile(input,"FULL");}
export function parseOriginalScopedHttpsTransportProfile(input){return parseOriginalHttpsTransportProfile(input,"SCOPED");}
