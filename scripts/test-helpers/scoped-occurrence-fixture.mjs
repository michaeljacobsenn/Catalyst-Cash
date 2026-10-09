// Synthetic local admission for the direct child test, NOT authenticated A/B proof.
import fs from "node:fs";
import path from "node:path";
import { initializeCalendar } from "../freshness-calendar-owner.mjs";
import { initializeScopedOccurrenceState } from "../freshness-scoped-occurrence.mjs";

export function createScopedOccurrenceFixture({ root, context, authority, pilot }) {
  const date = context.occurrence.slice(6), now = `${date}T14:05:00.000Z`;
  const local = path.join(root, "original-occurrence");
  fs.mkdirSync(local, { mode: 0o700 });
  initializeCalendar(local, { owner: context.owner, now });
  initializeScopedOccurrenceState(local, { owner: context.owner, now });
  const allocation = { schemaVersion: 2, type: "a6-pilot-start-allocation", allocationId: "fixture-allocation",
    appSnapshotCommit: authority.appSnapshotCommit, manifestDigest: authority.manifestDigest, runtimeRootHash: authority.runtimeRootHash,
    selectionHash: context.selectionHash, sourceGroupsHash: authority.sourceGroupsHash, releaseBindingHash: authority.releaseBindingHash,
    ledgerPath: authority.ledgerPath, ledgerPrefixSha256: "a".repeat(64), ledgerPrefixRecords: 440, ledgerPrefixStarts: 440,
    globalConsumedStarts: 440, globalCeiling: 600, pilotConsumedStarts: 10, groupConsumedStarts: Array(10).fill(1),
    futureGroupStarts: Array(10).fill(1), futurePilotStarts: 10, choiceARemainingStarts: 0, reserveStarts: 150 };
  const admitted = { id: authority.authorityId, epoch: authority.authorityEpoch, selectionHash: context.selectionHash,
    cohortHash: context.cohortHash, validFrom: `${date}T00:00:00.000Z`, validUntil: `${date}T23:59:59.000Z`, allocation,
    ...Object.fromEntries(["manifestDigest", "runtimeRootHash", "appSnapshotCommit", "sourceGroupsHash", "releaseBindingHash"].map(key => [key, authority[key]])) };
  return { root: local, owner: context.owner, epoch: 1, now, authority: admitted,
    assignment: { selectionHash: context.selectionHash, stageRoot: root, cohort: pilot.selectedRecords.map(row => row.recordId).sort() } };
}
