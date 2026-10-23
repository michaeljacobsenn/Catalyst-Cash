// TEST evidence export only. Raw private diagnostics remain authoritative; this projection grants nothing.
import crypto from "node:crypto";
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const fail = () => { throw new Error("ORIGINAL_FULL_PUBLIC_EXPORT_REFUSED"); };
/** Replace only the already-released TEST lock capability and its duplicate UUID with fingerprints. */
export function current884FullPublicDiagnostic(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 4 * 1024 * 1024) fail();
  const value = JSON.parse(bytes.toString("utf8")), frame = value.diagnostic?.frame;
  // Export preserves a held comparison result; it verifies no SQL, custody or execution authority.
  const compared = value.sqlAndFilesExact === true && value.comparison?.comparedTables === 23
    && value.comparison.artifactCount === 8 && value.comparison.zeroDeletionPredicted === true
    && Object.keys(value.comparison).sort().join() === "artifactCount,comparedTables,zeroDeletionPredicted";
  if (value.type !== "original-full-TEST-diagnostics" || value.status !== "DIAGNOSTIC_RETAINED_HELD"
    || value.publicExport !== undefined || value.ownerClosed !== true || (value.sqlAndFilesExact !== false && !compared)
    || value.executionAuthority !== false || value.captureAllowed !== false || value.counted !== false
    || frame?.type !== "K1_ORIGINAL_FULL_DIAGNOSTIC_TEST" || frame.ledgerClosed !== true || frame.released !== true
    || frame.executionAuthority !== false || frame.captureAllowed !== false || frame.counted !== false
    || frame.accounting?.phase !== "CLOSED" || !Array.isArray(frame.trace)) fail();
  const acquisitions = frame.trace.filter(row => row.method === "acquire"), entry = acquisitions[0];
  if (acquisitions.length !== 1 || entry.index !== 0 || entry.completed !== true || !Array.isArray(entry.uuids)
    || entry.uuids.length !== 2 || entry.uuids[0] !== entry.returned?.token
    || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(entry.uuids[1])
    || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(entry.returned.token)
    || Object.keys(entry.returned).sort().join() !== "acquiredAt,token") fail();
  const digest = hash(entry.returned.token);
  entry.returned = { releasedLockOwnerSha256: digest, acquiredAt: entry.returned.acquiredAt };
  entry.uuids = [{ releasedLockOwnerSha256: digest }, entry.uuids[1]];
  value.publicExport = { type: "original-full-TEST-public-diagnostic-projection", domain: "EXPORT_ONLY_NO_AUTHORITY",
    privateDiagnosticSha256: hash(bytes), redactions: [
      { path: "/diagnostic/frame/trace/0/returned/token", sha256: digest },
      { path: "/diagnostic/frame/trace/0/uuids/0", sha256: digest },
    ], rawPrivateDiagnosticRequiredForCompleteComparison: true, executionAuthority: false, counted: false };
  return Buffer.from(JSON.stringify(value) + "\n");
}
