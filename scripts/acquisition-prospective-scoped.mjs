// Held original signed SCOPED entry; only canonical disposable TEST state can issue this profile.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createTestFullCapture } from "./acquisition-prospective-full.mjs";
import { bindProspectiveCapture } from "./acquisition-prospective-integration.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
import { a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
export const RECORDED_PROSPECTIVE_SCOPED_ADOPTIONS = Object.freeze([]);
const refuse = detail => { throw Object.assign(new Error("prospective SCOPED: " + detail),
  { code: "ACQUISITION_WINDOW_REFUSED" }); };
export function createRecordedScopedCapture() {
  if (!RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length || !RECORDED_PROSPECTIVE_SCOPED_ADOPTIONS.length)
    throw Object.assign(new Error("prospective SCOPED: explicit authenticated adoption not recorded"),
      { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  refuse("production SCOPED adoption remains held");
}
export async function createTestScopedCapture(services, input) {
  const { scoped, ...fullInput } = input;
  return createTestFullCapture(services, fullInput, async ({ root, configuration, runtimeRoot, verifyPackage, nativeVerify, hashJson }) => {
    const load = name => import(pathToFileURL(path.join(runtimeRoot, name)).href);
    if (!scoped || scoped.authorityFile !== path.join(root, "authority.json")) refuse("private original authority path required");
    verifyPackage();
    const { loadCampaignAuthority, isCampaignAuthority } = await load("lib/bounded-campaign.mjs");
    const campaign = await loadCampaignAuthority({ ...scoped, file: scoped.authorityFile,
      runtimeRootHash: verifyPackage() });
    if (!isCampaignAuthority(campaign)) refuse("original campaign identity required");
    const authenticated = campaign.prospectiveWindowContext(), authenticatedHash = hashJson(authenticated);
    if (!authenticated.qualification || authenticated.ledgerPath !== configuration.ledgerPath
      || !authenticated.stateRoot.startsWith(root + path.sep)) refuse("original private TEST campaign required");
    const ledgerIdentity = fs.lstatSync(authenticated.ledgerPath);
    const hook = await load("lib/full-window-context.mjs");
    let current = null, pendingAdmission = null, reservedRecord = null, token = null;
    hook.installScopedReservation((identity, candidate, originalInput) => {
      if (!current || identity !== current.identity || candidate !== campaign || !isCampaignAuthority(candidate)
        || !pendingAdmission || hashJson(campaign.prospectiveWindowContext()) !== authenticatedHash)
        refuse("unissued original campaign reservation");
      const admitted = pendingAdmission(originalInput);
      reservedRecord = admitted.record;
      return admitted.cumulative;
    });
    return { campaign, async observe(args, operation, guard) {
      const [ledger, attemptId, registryHash, source] = args;
      const sourceId = source.sourceId, sourceHash = hashJson(source);
      const verify = () => {
        nativeVerify(ledger); campaign.verify();
        const attempt = ledger.getAttempt(attemptId), live = ledger.sourceSnapshot(sourceId);
        if (hashJson(campaign.prospectiveWindowContext()) !== authenticatedHash || !live?.active
          || hashJson(live.registry) !== sourceHash || hashJson(source) !== sourceHash
          || registryHash !== ledger.getMeta("registry_hash") || attempt?.registry_hash !== registryHash
          || attempt.run_kind !== "SCOPED" || attempt.state !== "RUNNING"
          || attempt.scoped_source_count !== scoped.sources.length) refuse("current original SCOPED source/attempt required");
      };
      verify();
      const group = campaign.groupForSource(sourceId);
      if (source.fetchMode !== "HTTP" || source.urls?.length !== 1 || source.urls[0].role !== "PRIMARY"
        || source.urls[0].url !== group.sourceUrl) refuse("fixed original SCOPED source required");
      const capture = bindProspectiveCapture(services, configuration, group.sourceUrl, {
        phase: "scoped", anchor: true, scoped: true, sourceId, runAttemptId: attemptId, guard, verify,
        contextMatches: identity => hook.currentFullIdentity() === identity,
        run: (identity, scheduler, confirm) => {
          current = { identity };
          return operation(identity, scheduler, confirm);
        },
        reserve(url, admit) {
          if (pendingAdmission) refuse("nested original reservation");
          reservedRecord = null; pendingAdmission = admit;
          try { token = campaign.admit({ sourceId, url, attemptId }); }
          finally { pendingAdmission = null; }
          if (!reservedRecord) refuse("original reservation missing");
          return reservedRecord;
        },
        dispatch: operation => hook.withScopedDispatch(token, operation),
        validateScoped({ input, binding, url, groupIndex }) {
          verify();
          const request = input?.request, actualLedger = fs.lstatSync(authenticated.ledgerPath);
          if (!input || input.ledgerPath !== authenticated.ledgerPath || input.scope !== authenticated.scope
            || actualLedger.dev !== ledgerIdentity.dev || actualLedger.ino !== ledgerIdentity.ino
            || input.identity?.dev !== ledgerIdentity.dev || input.identity?.ino !== ledgerIdentity.ino
            || !actualLedger.isFile() || actualLedger.isSymbolicLink() || actualLedger.nlink !== 1
            || input.groupIndex !== group.index || groupIndex !== group.index || input.qualification !== true
            || hashJson(input.allocation) !== hashJson(authenticated.allocation)
            || (authenticated.allocation.schemaVersion === 6
              ? hashJson(binding.windows.filter(window => [2, 6, 9, 15].includes(window.schemaVersion)))
                !== hashJson(a6FinitePilotProgrammeWindows(authenticated.allocation.acquisitionWindow))
              : hashJson(binding.window) !== hashJson(authenticated.allocation.acquisitionWindow))
            || !request || Object.keys(request).join() !== "requestId,sourceId,url,attemptId,manifestDigest,appSnapshotCommit"
            || request.url !== url || request.sourceId !== sourceId || request.attemptId !== attemptId
            || request.manifestDigest !== authenticated.manifestDigest || request.appSnapshotCommit !== authenticated.appSnapshotCommit)
            refuse("original signed allocation/window/request differs");
        },
        outcome: result => ({ sourceId, runAttemptId: attemptId, documents: (result?.provenanceDocuments || [])
          .filter(document => document.receiptCanonicalHash).map(document => ({ phase: document.phase,
            bodySha256: document.rawContentHash, byteLength: document.rawByteLength, receiptSha256: document.receiptCanonicalHash })) }),
      });
      try { return (await capture.run()).citation; }
      finally { current = null; pendingAdmission = null; token = null; }
    } };
  });
}
