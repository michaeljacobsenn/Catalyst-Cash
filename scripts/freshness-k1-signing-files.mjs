// Conditional TEST file predictions only. No owner, phase, writer, signer or execution permission is created here.
import crypto from "node:crypto";
import path from "node:path";
import { canonicalCatalogJson as canonical } from "../shared/catalogEnvelopeSignature.js";
import { A6_PILOT_SCOPES } from "../shared/a6PilotScopes.js";
import { PILOT_RECORD_RELEASE_ARTIFACT_NAMES } from "./freshness-pilot-record-release.mjs";
import { copyOriginalFullSqlModelData as copy } from "./freshness-k1-full-sql-tail.mjs";
const models = new WeakMap();
const fail = () => { throw new Error("K1_TEST_SIGNING_FILES_REFUSED"); };
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const equal = (a, b) => canonical(a) === canonical(b);
const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
  && equal(Object.keys(value).sort(), [...keys].sort());
const hex = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const ids = A6_PILOT_SCOPES.EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY.recordIds;
const rowKeys = ["civilDate", "attemptId", "surfaceId", "recordId", "signingPath", "supervisor"];
const K2_TEST_SCOPE = "K2_DELEGATED_TEST_OBSERVED_OWNER_ONLY";
function row(value, scope) {
  if (!value || typeof value !== "object" || typeof value.attemptId !== "string" || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.attemptId)
    || typeof value.civilDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.civilDate)
    || !iso(value.civilDate + "T12:00:00.000Z") || value.surfaceId !== "REWARDS_CATALOG"
    || !ids.includes(value.recordId)) fail();
  if (scope === K2_TEST_SCOPE) {
    if (value.signingPath !== "K2_DELEGATED" || value.supervisor !== null) fail();
  } else if (value.signingPath !== "K1_SUPERVISED" || typeof value.supervisor !== "string"
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value.supervisor)) fail();
}
function association(value, scope) {
  const modeHashes = scope === K2_TEST_SCOPE
    ? ["k2ContextSha256", "k2DelegationSha256", "k2FloorSha256"]
    : ["k1ReceiptSha256", "k1ContextDigest", "k1Nonce"];
  const hashes = ["canonicalClaimSha256", "ownershipContextSha256", "anchorClaimSha256", ...modeHashes];
  if (!exact(value, [...hashes, "claimToken", "route", "scope", "executionAuthority"])
    || !hashes.every(key => hex(value[key]))
    || typeof value.claimToken !== "string" || !/^[a-f0-9-]{36}$/.test(value.claimToken)
    || value.route !== "DAILY" || value.scope !== scope || value.executionAuthority !== false) fail();
}
function entry(value, uid) {
  if (!value || !["file", "directory"].includes(value.kind)
    || !exact(value, value.kind === "file" ? ["kind", "identity", "sha256"] : ["kind", "identity"])
    || !Array.isArray(value.identity) || value.identity.length !== 8
    || value.identity.some(part => typeof part !== "string" || !/^(?:0|[1-9][0-9]*)$/.test(part))
    || value.identity[2] !== uid || BigInt(value.identity[3]) & 0o022n
    || (BigInt(value.identity[3]) & 0o170000n) !== (value.kind === "file" ? 0o100000n : 0o040000n)
    || value.kind === "file" && (value.identity[4] !== "1" || !hex(value.sha256))) fail();
}
function inventory(value, root) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 20000
    || value.some(item => !Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string"
      || path.resolve(item[0]) !== item[0] || item[0] !== root && !item[0].startsWith(root + path.sep))
    || new Set(value.map(item => item[0])).size !== value.length) fail();
  const map = new Map(value), top = map.get(root), uid = top?.identity?.[2];
  if (top?.kind !== "directory" || !Array.isArray(top.identity) || BigInt(top.identity[3]) !== 0o40700n) fail();
  for (const [name, item] of map) {
    entry(item, uid);
    if (name !== root && map.get(path.dirname(name))?.kind !== "directory") fail();
  }
  return map;
}
function input(options, keys) {
  const data = copy(options);
  if (!exact(data, ["stateRoot", "before", ...keys]) || typeof data.stateRoot !== "string"
    || !path.isAbsolute(data.stateRoot) || path.resolve(data.stateRoot) !== data.stateRoot
    || data.stateRoot === path.parse(data.stateRoot).root) fail();
  return { ...data, before: inventory(data.before, data.stateRoot) };
}
function begin(data, operation) {
  const model = Object.freeze({ type: "K1_CONDITIONAL_SIGNING_FILE_MODEL_TEST_ONLY", operation,
    inputProvenanceQualified: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
  const state = { root: data.stateRoot, before: data.before, directories: new Set(), added: new Map(), appended: new Map() };
  models.set(model, state); return { model, state };
}
function parents(state, folder) {
  if (folder !== state.root && !folder.startsWith(state.root + path.sep)) fail();
  let current = folder, depth = 0;
  while (current !== state.root) {
    if (++depth > 12) fail();
    if (state.before.has(current)) {
      const prior = state.before.get(current);
      if (prior.kind !== "directory" || BigInt(prior.identity[3]) !== 0o40700n) fail();
      break;
    }
    state.directories.add(current); current = path.dirname(current);
  }
}
const reservationName = value => hash(canonical(Object.fromEntries(["civilDate", "surfaceId", "recordId"].map(key => [key, value[key]])))) + ".json";
/** Original reserveRecordJudgeSigning record, sealed before its first directory or file mutation. */
export function predictK1TestRecordReservation(options) {
  return predictRecordReservation(options, "TEST_OWNERSHIP_ONLY");
}
/** Pure production-scope file model; no owner, writer or signing permission. */
export function predictK1ProductionRecordReservation(options) {
  return predictRecordReservation(options, "K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY");
}
/** Separate data contract for a delegated, confined TEST owner. */
export function predictK2TestRecordReservation(options) {
  return predictRecordReservation(options, K2_TEST_SCOPE);
}
function predictRecordReservation(options, scope) {
  const data = input(options, ["record"]), record = data.record;
  if (!exact(record, ["schemaVersion", "type", ...rowKeys, "configSha256", "anchorClaimSha256", "dayOwnership", "bindingSha256", "reservedAt", "executionAuthority"])) fail();
  row(record, scope); association(record.dayOwnership, scope);
  if (record.schemaVersion !== 1 || record.type !== "pilot-record-signing-reservation" || record.executionAuthority !== false
    || !hex(record.configSha256) || !hex(record.anchorClaimSha256) || !hex(record.bindingSha256) || !iso(record.reservedAt)
    || record.anchorClaimSha256 !== record.dayOwnership.anchorClaimSha256) fail();
  const { model, state } = begin(data, "RECORD_RESERVATION");
  const directory = path.join(data.stateRoot, "pilot-anchor-renewal/record-signing-reservations");
  if (!state.before.has(path.dirname(directory))) fail();
  parents(state, directory);
  const file = path.join(directory, reservationName(record)), bytes = Buffer.from(canonical(record) + "\n");
  if (state.before.has(file)) fail();
  state.added.set(file, { sha256: hash(bytes), size: String(bytes.length), mode: 0o600 });
  return model;
}
/** Original JSON.stringify row order and exact verified prefix, with per-record request→signed ordering. */
export function predictK1TestSigningJournalAppend(options) {
  return predictSigningJournalAppend(options, "TEST_OWNERSHIP_ONLY");
}
/** Fixed production-scope data model; mixed or TEST ownership history is refused. */
export function predictK1ProductionSigningJournalAppend(options) {
  return predictSigningJournalAppend(options, "K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY");
}
/** Retained K1 pilot data only: at most eight completed or current day groups, never a replay. */
export function predictK1RetainedProductionSigningJournalAppend(options) {
  return predictSigningJournalAppend(options,"K1_SUPERVISED_PRODUCTION_OWNERSHIP_ONLY",true);
}
export function predictK2TestSigningJournalAppend(options) {
  return predictSigningJournalAppend(options, K2_TEST_SCOPE);
}
export function predictK2RetainedTestSigningJournalAppend(options) {
  return predictSigningJournalAppend(options, K2_TEST_SCOPE, true);
}
function predictSigningJournalAppend(options, scope, retained=false) {
  const data = input(options, ["previousText", "row"]), value = data.row;
  if (!["SIGNING_REQUESTED", "SIGNED"].includes(value?.type)
    || !exact(value, [...rowKeys, "type", "at", ...(value.type === "SIGNING_REQUESTED" ? ["reservationSha256", "dayOwnership"] : [])])) fail();
  row(value, scope); if (!iso(value.at) || typeof data.previousText !== "string" || Buffer.byteLength(data.previousText) > (retained?131072:16384)
    || data.previousText && !data.previousText.endsWith("\n")) fail();
  const { model, state } = begin(data, "SIGNING_JOURNAL_APPEND");
  const file = path.join(data.stateRoot, "pilot-anchor-renewal/record-judge-signing.jsonl"), prior = state.before.get(file);
  if (!state.before.has(path.dirname(file)) || prior && (prior.kind !== "file" || BigInt(prior.identity[3]) !== 0o100600n
    || prior.sha256 !== hash(data.previousText) || prior.identity[5] !== String(Buffer.byteLength(data.previousText)))
    || !prior && data.previousText !== "") fail();
  let history;
  try {
    history = data.previousText === "" ? [] : data.previousText.slice(0, -1).split("\n").map(line => {
      const old = JSON.parse(line); if (JSON.stringify(old) !== line) fail(); return old;
    });
  } catch { fail(); }
  const limit = retained ? (scope === K2_TEST_SCOPE ? 2 : 8) : 1;
  if (history.length >= limit * 4) fail();
  let requested = new Map(), signed = new Set(), lastAt = null, commonOwner = null, group=null,groups=0;
  const owners=new Set();
  for (const old of [...history, value]) {
    row(old, scope);
    if (!["SIGNING_REQUESTED", "SIGNED"].includes(old.type)
      || !exact(old, [...rowKeys, "type", "at", ...(old.type === "SIGNING_REQUESTED" ? ["reservationSha256", "dayOwnership"] : [])])
      || !iso(old.at) || lastAt && old.at < lastAt || old.supervisor !== value.supervisor
      ||!retained&&(old.civilDate!==value.civilDate||old.attemptId!==value.attemptId)) fail();
    if(retained&&(!group||old.civilDate!==group.civilDate||old.attemptId!==group.attemptId)){
      if(group&&(old.civilDate<=group.civilDate||requested.size!==2||signed.size!==2))fail();
      if(++groups>limit)fail();group={civilDate:old.civilDate,attemptId:old.attemptId};
      requested=new Map();signed=new Set();commonOwner=null;
    }
    lastAt = old.at;
    if (old.type === "SIGNING_REQUESTED") {
      association(old.dayOwnership, scope);
      if (commonOwner && !equal(commonOwner, old.dayOwnership)) fail();
      if(retained&&!commonOwner){
        const binding = scope === K2_TEST_SCOPE ? old.dayOwnership.k2ContextSha256 : old.dayOwnership.k1Nonce;
        if(owners.has(binding)||owners.has(old.dayOwnership.claimToken))fail();
        owners.add(binding);owners.add(old.dayOwnership.claimToken);
      }
      commonOwner = old.dayOwnership;
      const reservation = state.before.get(path.join(data.stateRoot, "pilot-anchor-renewal/record-signing-reservations", reservationName(old)));
      if (requested.has(old.recordId) || requested.size>=2 || scope === K2_TEST_SCOPE && requested.size !== signed.size || !hex(old.reservationSha256) || reservation?.sha256 !== old.reservationSha256) fail();
      requested.set(old.recordId, old);
    } else { if (!requested.has(old.recordId) || signed.has(old.recordId)) fail(); signed.add(old.recordId); }
  }
  if (retained && scope === K2_TEST_SCOPE && groups !== 2) fail();
  const bytes = Buffer.from(data.previousText + JSON.stringify(value) + "\n");
  const expected = { sha256: hash(bytes), size: String(bytes.length), mode: 0o600 };
  (prior ? state.appended : state.added).set(file, expected);
  return model;
}
/** Prewrite descriptors must be sealed from the original pure release output by the private owner phase. */
export function predictK1TestSignedReleaseWrite(options) {
  const data = input(options, ["directory", "files", "umask"]);
  if (typeof data.directory !== "string" || path.resolve(data.directory) !== data.directory
    || !data.directory.startsWith(data.stateRoot + path.sep) || data.before.has(data.directory)
    || ![0o022, 0o027, 0o077].includes(data.umask) || !Array.isArray(data.files)
    || !equal(data.files.map(file => file.name).sort(), [...PILOT_RECORD_RELEASE_ARTIFACT_NAMES, "manifest.json"].sort())) fail();
  const { model, state } = begin(data, "SIGNED_RELEASE_WRITE");
  parents(state, data.directory);
  for (const file of data.files) {
    if (!exact(file, ["name", "sha256", "byteLength"]) || !hex(file.sha256)
      || !Number.isSafeInteger(file.byteLength) || file.byteLength < 1 || file.byteLength > 16 * 1024 * 1024) fail();
    state.added.set(path.join(data.directory, file.name), { sha256: file.sha256, size: String(file.byteLength), mode: 0o666 & ~data.umask });
  }
  return model;
}
/** Whole inventory comparison. Newly allocated identities may vary; their content, mode and exact closure may not. */
export function assertK1TestSigningFiles(model, after) {
  const state = models.get(model); if (!state) fail();
  const current = inventory(copy(after), state.root), expected = new Map(state.before), top = state.before.get(state.root);
  const uid = top.identity[2], device = top.identity[0], touched = new Set();
  for (const folder of state.directories) {
    const actual = current.get(folder); entry(actual, uid);
    if (actual.kind !== "directory" || actual.identity[0] !== device || BigInt(actual.identity[3]) !== 0o40700n) fail();
    expected.set(folder, actual); touched.add(path.dirname(folder));
  }
  for (const [file, description] of [...state.added, ...state.appended]) {
    const actual = current.get(file), prior = state.before.get(file); entry(actual, uid);
    if (actual.kind !== "file" || actual.identity[0] !== device || actual.sha256 !== description.sha256
      || actual.identity[5] !== description.size || BigInt(actual.identity[3]) !== BigInt(0o100000 + description.mode)
      || state.appended.has(file) && (!prior || !equal(prior.identity.slice(0, 5), actual.identity.slice(0, 5)))) fail();
    expected.set(file, actual); if (!prior) touched.add(path.dirname(file));
  }
  for (const folder of touched) {
    const actual = current.get(folder), prior = expected.get(folder); entry(actual, uid);
    if (actual.kind !== "directory" || !prior || !equal(prior.identity.slice(0, 4), actual.identity.slice(0, 4))) fail();
    expected.set(folder, actual);
  }
  const ordered = map => [...map].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (!equal(ordered(expected), ordered(current))) fail();
  return Object.freeze({ type: "K1_CONDITIONAL_SIGNING_FILE_COMPARISON_TEST_ONLY", operation: model.operation,
    inventoryExact: true, inputProvenanceQualified: false, ownerContinuationAllowed: false, executionAuthority: false, counted: false });
}

/** Conditional native registration directory closure only; original SQL/CLI provenance stays private. */
export function assertK1TestRegistrationDirectoryClosure(options){
  const data=copy(options);
  if(!exact(data,["stateRoot","beforeDirectories","addedDirectories","releaseRoot","registrationReceipt"])
    ||typeof data.stateRoot!=="string"||!path.isAbsolute(data.stateRoot)||path.resolve(data.stateRoot)!==data.stateRoot
    ||typeof data.releaseRoot!=="string"||path.dirname(data.releaseRoot)!==path.join(data.stateRoot,"record-control/releases")
    ||!hex(path.basename(data.releaseRoot))||typeof data.registrationReceipt!=="string"
    ||!data.registrationReceipt.startsWith(data.releaseRoot+"/registrations/")
    ||data.registrationReceipt.slice((data.releaseRoot+"/registrations/").length).split("/").length!==2
    ||!hex(path.basename(path.dirname(data.registrationReceipt)))||!hex(path.basename(data.registrationReceipt,".json"))
    ||!data.registrationReceipt.endsWith(".json")||path.resolve(data.registrationReceipt)!==data.registrationReceipt
    ||![data.beforeDirectories,data.addedDirectories].every(rows=>Array.isArray(rows)&&rows.length<=20000
      &&new Set(rows).size===rows.length&&rows.every(name=>typeof name==="string"&&path.resolve(name)===name
        &&(name===data.stateRoot||name.startsWith(data.stateRoot+path.sep)))))fail();
  const before=new Set(data.beforeDirectories),expected=new Set();if(!before.has(data.stateRoot))fail();
  for(const file of [...PILOT_RECORD_RELEASE_ARTIFACT_NAMES,"manifest.json"].map(name=>path.join(data.releaseRoot,name)).concat(data.registrationReceipt)){
    let parent=path.dirname(file),depth=0;
    while(!before.has(parent)){
      if(++depth>12||parent===data.stateRoot||!parent.startsWith(data.stateRoot+path.sep))fail();
      expected.add(parent);parent=path.dirname(parent);
    }
  }
  if(!equal([...expected].sort(),[...data.addedDirectories].sort()))fail();
  return Object.freeze({directoryClosureExact:true,inputProvenanceQualified:false,ownerContinuationAllowed:false,executionAuthority:false,counted:false});
}
