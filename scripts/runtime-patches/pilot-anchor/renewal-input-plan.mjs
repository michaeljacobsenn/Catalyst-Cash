// Read a verified registered plan as input to renewal capture, never as serving eligibility.
// Native current-time release readers remain authoritative for SCOPED, compilation and delivery.
const WEEK = 7 * 24 * 60 * 60 * 1000;
const refuse = () => { throw new Error("PILOT_RENEWAL_INPUT_PLAN_REFUSED"); };
export function readPilotRenewalCapturePlan({ ledger, recordControl, hashJson, expectedAppCommit, now = new Date() }) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())
    || !/^[a-f0-9]{40}$/.test(expectedAppCommit || "")) refuse();
  const encoded = ledger.getMeta("record-control-summary");
  let summary;
  try { summary = JSON.parse(encoded); } catch { refuse(); }
  const generated = Date.parse(summary?.releaseGeneratedAt), registeredAt = Date.parse(summary?.registeredAt);
  if (summary?.appSnapshotCommit !== expectedAppCommit || !Number.isFinite(generated) || !Number.isFinite(registeredAt)
    || new Date(generated).toISOString() !== summary.releaseGeneratedAt
    || new Date(registeredAt).toISOString() !== summary.registeredAt
    || registeredAt < generated || registeredAt > now.getTime() + 300000
    || generated > now.getTime() + 300000 || now.getTime() - generated > WEEK) refuse();
  let registered, readAt = now, historical = false;
  try { registered = recordControl.readRegisteredCatalogRecordWatchPlan(ledger, { now }); }
  catch {
    // The same native signature, byte, registration, inventory and contract checks run again.
    // Only their verification time is the exact immutable registration time, within the original week limit.
    readAt = new Date(registeredAt); historical = true;
    registered = recordControl.readRegisteredCatalogRecordWatchPlan(ledger, { now: readAt });
  }
  if (registered?.manifest?.appSnapshotCommit !== expectedAppCommit
    || registered.summary.summaryCanonicalHash !== summary.summaryCanonicalHash
    || registered.plan.planCanonicalHash !== summary.planCanonicalHash
    || registered.summary.watcherRegistryHash !== ledger.getMeta("registry_hash")) refuse();
  return Object.freeze({ type: "pilot-renewal-capture-input-plan", registered,
    inputBindingHash: hashJson({ summaryCanonicalHash: summary.summaryCanonicalHash,
      planCanonicalHash: registered.plan.planCanonicalHash, manifestBytesHash: registered.manifestBytesHash,
      registrationTime: summary.registeredAt, sourceTime: summary.releaseGeneratedAt }),
    historical, verificationTime: readAt.toISOString(), observedAt: now.toISOString(),
    executionAuthority: false, servingAllowed: false, publicationAllowed: false });
}
