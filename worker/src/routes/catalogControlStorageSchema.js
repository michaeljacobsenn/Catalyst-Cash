// The catalog-control D1 storage check: every required table has every required column (PRAGMA
// table_info), cached per database binding — 60 s when healthy, 5 s after an error — so readiness never
// reads a table whose schema is behind the migrations. The column list itself is the caller's.
const STORAGE_SCHEMA_CACHE = new WeakMap();
const STORAGE_SCHEMA_HEALTHY_TTL_MS = 60_000;
const STORAGE_SCHEMA_ERROR_TTL_MS = 5_000;

export async function getStorageSchemaErrors(db, requiredStorageColumns, options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const canCache = Boolean(db && (typeof db === "object" || typeof db === "function"));
  const cached = canCache ? STORAGE_SCHEMA_CACHE.get(db) : null;
  if (!options.bypassCache && cached && nowMs < cached.expiresAt) {
    return [...cached.errors];
  }

  const errors = [];
  try {
    for (const [tableName, requiredColumns] of Object.entries(requiredStorageColumns)) {
      const result = await db.prepare("PRAGMA table_info(" + tableName + ")").bind().all();
      const columns = new Set((result?.results || []).map((row) => String(row?.name || "")));
      if (requiredColumns.some((column) => !columns.has(column))) {
        errors.push("storage_schema_invalid:" + tableName);
      }
    }
  } catch {
    errors.push("storage_schema_unavailable");
  }

  if (canCache) {
    const ttl = errors.length === 0
      ? STORAGE_SCHEMA_HEALTHY_TTL_MS
      : STORAGE_SCHEMA_ERROR_TTL_MS;
    STORAGE_SCHEMA_CACHE.set(db, {
      errors: [...errors],
      expiresAt: nowMs + ttl,
    });
  }
  return errors;
}
