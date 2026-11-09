// A durable per-record burn before a signer await. A reservation grants no signing authority.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { types } from "node:util";
import { beginPilotTestObservedRecordReservation, sealPilotTestObservedRecordReservation, completePilotTestObservedRecordReservation, abortPilotTestObservedSigningOperation, inspectPilotTestSigningOwnership } from "./freshness-pilot-day-state.mjs";
import { canonicalCatalogJson } from "../shared/catalogEnvelopeSignature.js";
const HASH = /^[a-f0-9]{64}$/, ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const fail = detail => { throw Object.assign(new Error("record signing reservation: " + detail),
  { code: "RECORD_SIGNING_RESERVATION_REFUSED" }); };
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const civilDateValid = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + "T12:00:00.000Z"))
  && new Date(value + "T12:00:00.000Z").toISOString().slice(0, 10) === value;
function directory(value) {
  if (typeof value !== "string" || !path.isAbsolute(value) || path.resolve(value) !== value
    || fs.realpathSync(value) !== value) fail("canonical owned private directory required");
  const stat = fs.lstatSync(value);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) fail("private directory required");
}
function readPrivate(file, missing = false) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); }
  catch (error) { if (missing && error.code === "ENOENT") return null; fail("private state unreadable"); }
  try {
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.uid !== process.getuid() || before.nlink !== 1
      || (before.mode & 0o077) !== 0 || before.size > 2 * 1024 * 1024) fail("private regular owner file required");
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs || after.nlink !== 1 || (after.mode & 0o077) !== 0) fail("state changed during read");
    return bytes;
  } finally { fs.closeSync(fd); }
}
function snapshot(value, depth = 0) {
  if (value === null || ["string", "boolean"].includes(typeof value)) return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || types.isProxy(value) || depth > 24) fail("plain binding data required");
  const keys = Reflect.ownKeys(value), array = Array.isArray(value);
  if (keys.length > 4097 || keys.some(key => typeof key !== "string")
    || Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) fail("plain binding data required");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (array) {
    const length = descriptors.length.value;
    if (keys.length !== length + 1) fail("dense binding array required");
    return Object.freeze(Array.from({ length }, (_, index) => {
      const descriptor = descriptors[String(index)];
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) fail("binding accessors refused");
      return snapshot(descriptor.value, depth + 1);
    }));
  }
  return Object.freeze(Object.fromEntries(keys.map(key => {
    const descriptor = descriptors[key];
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) fail("binding accessors refused");
    return [key, snapshot(descriptor.value, depth + 1)];
  })));
}

/** Copy the entire assembler request before any revocation/custody await; this grants no authority. */
export function snapshotRecordJudgeSigningRequest(request) {
  const dataFields = (value, keys) => {
    if (!value || typeof value !== "object" || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype)
      fail("plain signing request required");
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(descriptors).length !== keys.length || !keys.every(key =>
      descriptors[key]?.enumerable && Object.hasOwn(descriptors[key], "value"))) fail("exact signing request data required");
    return Object.fromEntries(keys.map(key => [key, descriptors[key].value]));
  };
  const fields = dataFields(request, ["binding", "index", "recordContractHash", "bridge", "approvedAt", "resolution"]);
  const bridge = dataFields(fields.bridge, ["document", "embedded"]), embedded = bridge.embedded;
  if (!Number.isSafeInteger(fields.index) || fields.index < 0 || typeof fields.recordContractHash !== "string" || !HASH.test(fields.recordContractHash)
    || typeof fields.approvedAt !== "string" || !Number.isFinite(Date.parse(fields.approvedAt))
    || new Date(fields.approvedAt).toISOString() !== fields.approvedAt
    || !embedded || types.isProxy(embedded) || Object.getPrototypeOf(embedded) !== Map.prototype)
    fail("signing request metadata required");
  const copied = new Map();
  for (const [name, artifact] of Map.prototype.entries.call(embedded)) {
    if (typeof name !== "string" || !name.length || !artifact || typeof artifact !== "object"
      || types.isProxy(artifact) || Object.getPrototypeOf(artifact) !== Object.prototype) fail("plain signing artifact required");
    const descriptors = Object.getOwnPropertyDescriptors(artifact), keys = Reflect.ownKeys(descriptors);
    if (keys.some(key => typeof key !== "string" || !descriptors[key].enumerable
      || !Object.hasOwn(descriptors[key], "value")) || types.isProxy(descriptors.bytes?.value)
      || !Buffer.isBuffer(descriptors.bytes?.value) || Object.getPrototypeOf(descriptors.bytes.value) !== Buffer.prototype) fail("signing artifact bytes required");
    const metadata = snapshot(Object.fromEntries(keys.filter(key => key !== "bytes").map(key => [key, descriptors[key].value])));
    const bytes = descriptors.bytes.value;
    const length = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), "byteLength").get.call(bytes);
    const copy = Buffer.alloc(length); Uint8Array.prototype.set.call(copy, bytes);
    copied.set(name, Object.freeze({ ...metadata, bytes: copy }));
  }
  // Map/Buffer cannot be made deeply immutable with Object.freeze. Copies are private until custody receives them.
  return Object.freeze({ binding: snapshot(fields.binding), index: fields.index,
    recordContractHash: fields.recordContractHash, approvedAt: fields.approvedAt, resolution: snapshot(fields.resolution),
    bridge: Object.freeze({ document: snapshot(bridge.document), embedded: copied }) });
}

const reservationWrites = new WeakMap();
const writerIdentity = stat => ["dev", "ino", "uid", "mode", "nlink", "size", "mtimeNs", "ctimeNs"].map(key => String(stat[key]));
/** Only the original exclusive writer can create this witness; it grants no continuation. */
export function readRecordSigningReservationWriterReceipt(receipt, file, bytesSha256) {
  const stored = reservationWrites.get(receipt);
  if (!stored || stored.file !== file || stored.sha256 !== bytesSha256) fail("original reservation writer receipt required");
  return Object.freeze({ file: stored.file, sha256: stored.sha256, identity: Object.freeze([...stored.identity]), executionAuthority: false });
}
function createDurable(file, bytes) {
  let fd, identity;
  try {
    fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    let offset = 0;
    while (offset < bytes.length) {
      const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
      if (!Number.isSafeInteger(written) || written < 1) fail("reservation append made no progress");
      offset += written;
    }
    fs.fsyncSync(fd);
    identity = writerIdentity(fs.fstatSync(fd, { bigint: true }));
  } catch (error) {
    fail(error.code === "EEXIST" ? "record already reserved; never retry ambiguous signing" : "reservation persistence failed; do not retry");
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  const parent = fs.openSync(path.dirname(file), fs.constants.O_RDONLY);
  try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  const named = fs.lstatSync(file, { bigint: true });
  if (!named.isFile() || named.uid !== BigInt(process.getuid()) || named.nlink !== 1n
    || (named.mode & 0o777n) !== 0o600n || JSON.stringify(writerIdentity(named)) !== JSON.stringify(identity))
    fail("reservation writer identity changed; record stays burned");
  return identity;
}
/** Synchronous, before custody. Versioned TEST claims require their live canonical ownership; legacy claims remain blocked by their own history. */
export function reserveRecordJudgeSigning({ journalRoot, configSha256, row, binding, dayOwnership = null }) {
  const stable = snapshot({ configSha256, row, binding }), data = stable.row;
  if (!HASH.test(stable.configSha256) || !data
    || Object.keys(data).sort().join(",") !== "attemptId,civilDate,recordId,signingPath,supervisor,surfaceId"
    || (data.supervisor !== null && (typeof data.supervisor !== "string" || !ID.test(data.supervisor))) || !civilDateValid(data.civilDate)
    || !["attemptId", "surfaceId", "recordId"].every(key => typeof data[key] === "string" && ID.test(data[key]))
    || !["K1_SUPERVISED", "K2_DELEGATED"].includes(data.signingPath)
    || stable.binding?.surfaceId !== data.surfaceId || stable.binding?.recordId !== data.recordId)
    fail("exact day/attempt/record/binding required");
  directory(journalRoot);
  const days = path.join(journalRoot, "anchor-days"); directory(days);
  const claimBytes = readPrivate(path.join(days, data.civilDate + ".claim.json"));
  let claim;
  try { claim = JSON.parse(claimBytes); } catch { fail("anchor claim unreadable"); }
  if (![1, 2].includes(claim?.schemaVersion) || claim.type !== "pilot-anchor-day-claim" || claim.pid !== process.pid
    || claim.civilDate !== data.civilDate || claim.configSha256 !== stable.configSha256 || claim.signingPath !== data.signingPath)
    fail("current process anchor claim does not bind signing");
  const ownership = claim.schemaVersion === 2
    ? inspectPilotTestSigningOwnership({ handle: dayOwnership, journalRoot, configSha256, civilDate: data.civilDate, attemptId: data.attemptId, binding: stable.binding }) : null;
  if (claim.schemaVersion === 1 && dayOwnership !== null) fail("legacy claim cannot adopt a live ownership handle");
  const history = readPrivate(path.join(journalRoot, "record-judge-signing.jsonl"), true);
  if (history?.length && history.at(-1) !== 10) fail("torn signing history is not zero");
  for (const line of history?.toString("utf8").split("\n").filter(Boolean) || []) {
    let prior;
    try { prior = JSON.parse(line); } catch { fail("malformed signing history"); }
    if (!prior || !["SIGNING_REQUESTED", "SIGNED", "REFUSED"].includes(prior.type)
      || !civilDateValid(prior.civilDate)) fail("unknown signing history");
    if (prior.civilDate === data.civilDate && prior.type !== "REFUSED"
      && (typeof prior.recordId !== "string" || !ID.test(prior.recordId)
        || typeof prior.surfaceId !== "string" || !ID.test(prior.surfaceId)
        || (prior.recordId === data.recordId && prior.surfaceId === data.surfaceId)))
      fail("legacy signature requested or signed; never retry");
  }
  const reservations = path.join(journalRoot, "record-signing-reservations");
  const operation = beginPilotTestObservedRecordReservation({ handle: dayOwnership, binding: stable.binding, row: data });
  try {
  let created = false;
  try { fs.mkdirSync(reservations, { mode: 0o700 }); created = true; } catch (error) { if (error.code !== "EEXIST") throw error; }
  directory(reservations);
  if (created) {
    const parent = fs.openSync(journalRoot, fs.constants.O_RDONLY);
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  }
  const key = digest(canonicalCatalogJson({ civilDate: data.civilDate, surfaceId: data.surfaceId, recordId: data.recordId }));
  const file = path.join(reservations, key + ".json");
  const record = { schemaVersion: 1, type: "pilot-record-signing-reservation", ...data,
    configSha256: stable.configSha256, anchorClaimSha256: digest(claimBytes), dayOwnership: ownership,
    bindingSha256: digest(canonicalCatalogJson(stable.binding)), reservedAt: new Date().toISOString(),
    executionAuthority: false };
  const bytes = Buffer.from(canonicalCatalogJson(record) + "\n");
  sealPilotTestObservedRecordReservation(operation, record);
  const writerIdentity = createDurable(file, bytes);
  if (!readPrivate(path.join(days, data.civilDate + ".claim.json")).equals(claimBytes))
    fail("anchor claim changed after reservation; record stays burned");
  const reservation = Object.freeze({ file, sha256: digest(bytes), binding: stable.binding, dayOwnership: ownership, executionAuthority: false });
  reservationWrites.set(reservation, { file, sha256: reservation.sha256, identity: writerIdentity });
  completePilotTestObservedRecordReservation(operation, reservation);
  if (ownership) inspectPilotTestSigningOwnership({ handle: dayOwnership, journalRoot, configSha256, civilDate: data.civilDate, attemptId: data.attemptId, binding: stable.binding });
  return reservation;
  } catch (error) { abortPilotTestObservedSigningOperation(operation); throw error; }
}
