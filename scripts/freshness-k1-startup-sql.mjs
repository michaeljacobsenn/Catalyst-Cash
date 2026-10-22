// Fixed TEST-only prediction for the original beginAttempt -> failAttempt transaction.
// Pure comparison only: no SQL execution, filesystem access, ownership or capture permission.
const HELD = "K1_TEST_STARTUP_HELD";
const fail = () => { throw Object.assign(new Error("K1_TEST_STARTUP_SQL_REFUSED"), { code: "K1_TEST_STARTUP_SQL_REFUSED" }); };
const exact = (value, names) => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join("|") === [...names].sort().join("|");
const text = value => ["text", Buffer.from(value, "utf8").toString("hex").toUpperCase()];
const integer = value => ["integer", String(value)];
const nil = () => ["null"];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const iso = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const COLUMNS = Object.freeze({
  attempts: ["attempt_id", "run_kind", "epoch", "state", "started_at", "completed_at", "registry_hash", "surface_hash",
    "registry_source_count", "scoped_source_count", "summary_json", "error_code", "published_at", "artifact_path"],
  sources: ["source_id", "registry_hash", "fetch_mode", "recipe_version", "active", "registry_json", "latest_observed_hash",
    "latest_observed_at", "accepted_hash", "accepted_at", "accepted_observation_id", "last_status", "probation_successes", "probation_required", "updated_at"],
  source_probation_attempts: ["attempt_id", "source_id", "epoch", "outcome", "observed_hash", "accepted_hash",
    "source_registry_hash", "recipe_version", "reason_code", "recorded_at"],
  schema_meta: ["key", "value", "updated_at"],
});
function table(state, name) {
  const matches = state.tables.filter(row => row.name === name), value = matches[0];
  if (matches.length !== 1 || value.withoutRowid !== false || value.strict !== true
    || !equal(value.columns.map(column => column.name), COLUMNS[name])
    || value.columns.some(column => column.hidden !== 0)
    || value.rows.some(row => row.length !== 2 || !/^[1-9][0-9]*$/.test(row[0] ?? "") || row[1].length !== COLUMNS[name].length)
    || new Set(value.rows.map(row => row[0])).size !== value.rows.length) fail();
  return value;
}
const cell = (tableValue, row, name) => row[1][COLUMNS[tableValue.name].indexOf(name)];
function valueOfText(value) {
  if (!Array.isArray(value) || value.length !== 2 || value[0] !== "text" || !/^(?:[0-9A-F]{2})*$/.test(value[1])) fail();
  const result = Buffer.from(value[1], "hex").toString("utf8");
  if (!equal(text(result), value)) fail();
  return result;
}
function nextRowid(value) {
  let maximum = 0n;
  for (const row of value.rows) { const id = BigInt(row[0]); if (id > maximum) maximum = id; }
  if (maximum >= 9223372036854775807n) fail(); // SQLite's random fallback is deliberately outside this fixed model.
  return String(maximum + 1n);
}
function append(value, fields) {
  if (!exact(fields, COLUMNS[value.name])) fail();
  value.rows.push([nextRowid(value), COLUMNS[value.name].map(name => fields[name])]);
  value.rows.sort((a, b) => { const left = JSON.stringify(a), right = JSON.stringify(b); return left < right ? -1 : left > right ? 1 : 0; });
}
/** No returned authority; caller must independently validate frame identity, files, accounting and owner lifetime. */
export function assertK1OriginalFailedStartupSql({ before, after, frame, sourceIds }) {
  if (!exact(before, ["schemaVersion", "type", "pragmas", "schema", "tables"]) || before.schemaVersion !== 1
    || before.type !== "complete-pilot-logical-database-state" || !Array.isArray(before.tables)
    || !Array.isArray(sourceIds) || sourceIds.length !== 2 || new Set(sourceIds).size !== 2
    || sourceIds.some(id => typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id))) fail();
  const expected = structuredClone(before), attempts = table(expected, "attempts"), sources = table(expected, "sources");
  const probation = table(expected, "source_probation_attempts"), metadata = table(expected, "schema_meta");
  const input = frame?.attemptInput, attempt = frame?.attempt, failureAt = frame?.failureAt;
  if (!exact(input, ["runKind", "epoch", "sourceIds"]) || !exact(attempt, ["attemptId", "runKind", "epoch", "startedAt",
    "registryHash", "surfaceHash", "registrySourceCount", "scopedSourceCount"])
    || input.runKind !== "FULL" || attempt.runKind !== "FULL" || input.epoch !== attempt.epoch
    || !Array.isArray(input.sourceIds) || !equal([...input.sourceIds].sort(), [...sourceIds].sort())
    || !/^full-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(attempt.attemptId ?? "")
    || !iso(attempt.startedAt) || !iso(failureAt) || failureAt < attempt.startedAt
    || attempt.epoch !== attempt.startedAt.slice(0, 10) || attempt.registrySourceCount !== 2 || attempt.scopedSourceCount !== 2) fail();
  const meta = key => {
    const rows = metadata.rows.filter(row => equal(cell(metadata, row, "key"), text(key)));
    if (rows.length !== 1) fail();
    const value = valueOfText(cell(metadata, rows[0], "value"));
    if (!/^[a-f0-9]{64}$/.test(value)) fail();
    return value;
  };
  if (attempt.registryHash !== meta("registry_hash") || attempt.surfaceHash !== meta("surface_hash")
    || attempts.rows.some(row => equal(cell(attempts, row, "state"), text("RUNNING"))
      || equal(cell(attempts, row, "state"), text("COMMITTED")) && equal(cell(attempts, row, "published_at"), nil())
      || equal(cell(attempts, row, "attempt_id"), text(attempt.attemptId)))
    || probation.rows.some(row => equal(cell(probation, row, "attempt_id"), text(attempt.attemptId)))) fail();
  // Source order is the original failAttempt SELECT ... ORDER BY source_id; inserted rowids depend on it.
  const active = sources.rows.filter(row => equal(cell(sources, row, "active"), integer(1)))
    .sort((a, b) => Buffer.compare(Buffer.from(cell(sources, a, "source_id")[1], "hex"), Buffer.from(cell(sources, b, "source_id")[1], "hex")));
  if (active.length !== 2 || !equal(active.map(row => valueOfText(cell(sources, row, "source_id"))).sort(), [...sourceIds].sort())) fail();
  append(attempts, { attempt_id: text(attempt.attemptId), run_kind: text("FULL"), epoch: text(attempt.epoch), state: text("FAILED"),
    started_at: text(attempt.startedAt), completed_at: text(failureAt), registry_hash: text(attempt.registryHash),
    surface_hash: text(attempt.surfaceHash), registry_source_count: integer(2), scoped_source_count: integer(2), summary_json: nil(),
    error_code: text(HELD), published_at: nil(), artifact_path: nil() });
  for (const source of active) {
    append(probation, { attempt_id: text(attempt.attemptId), source_id: cell(sources, source, "source_id"), epoch: text(attempt.epoch),
      outcome: text("RESET"), observed_hash: nil(), accepted_hash: cell(sources, source, "accepted_hash"),
      source_registry_hash: cell(sources, source, "registry_hash"), recipe_version: cell(sources, source, "recipe_version"),
      reason_code: text("ATTEMPT_FAILED"), recorded_at: text(failureAt) });
    source[1][COLUMNS.sources.indexOf("probation_successes")] = integer(0);
    source[1][COLUMNS.sources.indexOf("updated_at")] = text(failureAt);
  }
  // All other tables, typed cell bytes, rowids, schema entries/rootpages/SQL and pragmas remain exact.
  if (!equal(expected, after)) fail();
}
