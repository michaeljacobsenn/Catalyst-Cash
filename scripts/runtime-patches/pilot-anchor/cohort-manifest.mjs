// G3 (Option A): the isolated pilot root's registry is exactly the approved cohort.
//
// A FULL attempt must include every active source, so a pilot root whose registry held the
// governed descriptor or discovery-overlay sources would make an anchor FULL fetch every catalog
// URL. Here the pilot root's manifest is reduced to exactly the registered sources the bounded
// pilot manifest names (one HTTP source per group, one fact naming its record), so the FULL
// completeness invariant *is* "exactly the cohort". The record-discovery overlay still runs, but
// only as the gate that a ready record release is registered; its discovery sources are not kept.
//
// The same deterministic function prepares the pilot root (G2), the scoped run and the anchor
// capture, so all three synchronise to the same bytes. The installed FULL watcher's own custody
// root never runs it: it is reached only through the pilot flags or SCOPED mode.
import { applyRegisteredCatalogRecordDiscoveryOverlay } from "./record-control.mjs";
import { preserveRegisteredBoundedSources } from "./bounded-campaign.mjs";
import { selectBoundedSources } from "./bounded-pilot.mjs";

function fail(code, detail) {
  const error = new Error("PILOT_COHORT_" + code + (detail ? ": " + detail : ""));
  error.code = "PILOT_COHORT_" + code;
  throw error;
}
const byId = (left, right) => (left.sourceId < right.sourceId ? -1 : left.sourceId > right.sourceId ? 1 : 0);

/** The manifest an isolated pilot root is synchronised to: the governed surfaces, exactly the cohort's sources. */
export function pilotCohortManifest(ledger, governedManifest, boundedPilot) {
  const prepared = applyRegisteredCatalogRecordDiscoveryOverlay(ledger, governedManifest, { required: true });
  const preserved = preserveRegisteredBoundedSources(ledger, prepared.manifest);
  let cohort;
  try {
    cohort = selectBoundedSources(preserved, boundedPilot, "SCOPED");
  } catch (error) {
    fail("SOURCES_UNRESOLVED", error?.code || error?.message);
  }
  if (cohort.length !== boundedPilot.sourceGroups.length) fail("INCOMPLETE");
  // A rendered (browser) fetch is outside the transport accounting's start count.
  if (cohort.some((source) => source.fetchMode !== "HTTP")) fail("SOURCE_NOT_HTTP");
  return { ...prepared, manifest: { ...preserved, sources: [...cohort].sort(byId) } };
}

/**
 * Before an anchor capture synchronises or fetches anything: the ledger's active registry must be
 * exactly the cohort manifest's sources. An extra active source (a governed or discovery source, or
 * another registration) is refused here with its own code rather than as a generic sync mismatch.
 */
export function assertPilotRegistryIsCohort(ledger, cohortManifest) {
  const active = ledger.db.prepare("SELECT source_id FROM sources WHERE active=1 ORDER BY source_id").all()
    .map((row) => row.source_id);
  const cohort = cohortManifest.sources.map((source) => source.sourceId).sort();
  if (active.length !== cohort.length || active.some((id, index) => id !== cohort[index])) {
    const error = new Error(`PILOT_ANCHOR_REGISTRY_NOT_COHORT: ${active.length} active, ${cohort.length} in the cohort`);
    error.code = "PILOT_ANCHOR_REGISTRY_NOT_COHORT";
    throw error;
  }
}
