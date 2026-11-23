// Held original signed SCOPED entry; only canonical disposable TEST state can issue this profile.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createTestFullCapture, prepareRecordedNativeCapture, installNativeFullCapture } from "./acquisition-prospective-full.mjs";
import { bindProspectiveCapture } from "./acquisition-prospective-integration.mjs";
import { RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS } from "./acquisition-prospective-window.mjs";
import { a6FinitePilotProgrammeWindows } from "../shared/a6FreshnessCapacity.js";
export const RECORDED_PROSPECTIVE_SCOPED_ADOPTIONS = Object.freeze([]);
const refuse = detail => { throw Object.assign(new Error("prospective SCOPED: " + detail),
  { code: "ACQUISITION_WINDOW_REFUSED" }); };
export async function createRecordedScopedCapture(services, input) {
  if (!RECORDED_PROSPECTIVE_ACQUISITION_WINDOWS.length || !RECORDED_PROSPECTIVE_SCOPED_ADOPTIONS.length)
    throw Object.assign(new Error("prospective SCOPED: explicit authenticated adoption not recorded"),
      { code: "ACQUISITION_WINDOW_NOT_AUTHORIZED" });
  const prepared = await prepareRecordedNativeCapture(services, input, "SCOPED");
  let reserving = false;
  const guarded = { ...prepared.services, withLedgerLock(file, operation, options) {
    // The native campaign already holds its floor while consuming this exact reservation.
    return (reserving ? services : prepared.services).withLedgerLock(file, operation, options);
  } };
  return installNativeFullCapture(guarded, { ...prepared, prepareScoped: async context => {
    const runtimeRoot = prepared.staged.runtime;
    const { admissionContext } = await import(pathToFileURL(path.join(runtimeRoot, "lib/request-admission.mjs")).href);
    return prepareScopedCapture(guarded, { ...context, runtimeRoot, verifyPackage: prepared.staged.verify }, {
      qualification: false, sourceCount: 2,
      readCampaign: () => admissionContext()?.campaign,
      expected: prepared,
      reserve: operation => {
        if (reserving) refuse("nested original floor reservation");
        reserving = true;
        try { return operation(); } finally { reserving = false; }
      },
    });
  } });
}
export async function createTestScopedCapture(services, input) {
  const { scoped, ...fullInput } = input;
  return createTestFullCapture(services, fullInput, async ({ root, configuration, runtimeRoot, verifyPackage, nativeVerify, hashJson }) => {
    const load = name => import(pathToFileURL(path.join(runtimeRoot, name)).href);
    if (!scoped || scoped.authorityFile !== path.join(root, "authority.json")) refuse("private original authority path required");
    verifyPackage();
    if (scoped.nativeCampaign === true) {
      const { admissionContext } = await load("lib/request-admission.mjs");
      const request = JSON.parse(process.env.CC_K1_ORIGINAL_SCOPED_PRODUCTION);
      const authority = JSON.parse(fs.readFileSync(scoped.authorityFile));
      return prepareScopedCapture(services, { root, configuration, runtimeRoot, verifyPackage, nativeVerify, hashJson }, {
        qualification: scoped.supervisedTest === true ? false : true, sourceCount: scoped.sources.length,
        readCampaign: () => admissionContext()?.campaign, expected: { request, authority },
      });
    }
    const { loadCampaignAuthority, isCampaignAuthority } = await load("lib/bounded-campaign.mjs");
    const campaign = await loadCampaignAuthority({ ...scoped, file: scoped.authorityFile,
      runtimeRootHash: verifyPackage() });
    if (!isCampaignAuthority(campaign)) refuse("original campaign identity required");
    return prepareScopedCapture(services, { root, configuration, runtimeRoot, verifyPackage, nativeVerify, hashJson }, {
      qualification: true, campaign, sourceCount: scoped.sources.length,
    });
  });
}

async function prepareScopedCapture(services, { configuration, runtimeRoot, verifyPackage, nativeVerify, hashJson }, options) {
    const load = name => import(pathToFileURL(path.join(runtimeRoot, name)).href);
    const { isCampaignAuthority } = await load("lib/bounded-campaign.mjs");
    const { admissionContext } = await load("lib/request-admission.mjs");
    let campaign = options.campaign ?? null, authenticated = null, authenticatedHash = null, ledgerIdentity = null;
    const checkCampaign = args => {
      const candidate = options.readCampaign ? options.readCampaign() : campaign;
      if (!candidate || !isCampaignAuthority(candidate) || campaign && campaign !== candidate)
        refuse("one original native campaign required");
      campaign = candidate;
      const data = campaign.prospectiveWindowContext();
      if (data.qualification !== options.qualification || data.ledgerPath !== configuration.ledgerPath
        || options.qualification && !data.stateRoot.startsWith(configuration.ledgerPath.slice(0, configuration.ledgerPath.lastIndexOf(path.sep)) + path.sep))
        refuse("original campaign ledger and mode differ");
      if (options.expected) {
        const { request, authority } = options.expected;
        if (!campaign.finiteWindow || hashJson(data.allocation) !== hashJson(authority.allocation)
          || hashJson(data.scopedOccurrence) !== hashJson(request.scopedOccurrence)
          || data.manifestDigest !== authority.manifestDigest || data.appSnapshotCommit !== authority.appSnapshotCommit
          || data.scope !== authority.scope || data.stateRoot !== request.stateRoot
          || campaign.attemptBinding?.attemptId !== args[1]
          || admissionContext()?.campaign !== campaign || admissionContext()?.sourceId !== args[3].sourceId
          || !request.sourceIds.includes(args[3].sourceId)
          || !request.sourceUrls.some(row => row.sourceId === args[3].sourceId && row.url === args[3].urls[0]?.url))
          refuse("original signed SCOPED campaign differs");
      }
      if (authenticatedHash && hashJson(data) !== authenticatedHash) refuse("original campaign changed");
      if (!authenticatedHash) {
        authenticated = data; authenticatedHash = hashJson(data);
        ledgerIdentity = fs.lstatSync(authenticated.ledgerPath);
      }
    };
    const hook = await load("lib/full-window-context.mjs");
    let current = null, pendingAdmission = null, reservedRecord = null, token = null;
    hook.installScopedReservation((identity, candidate, originalInput) => {
      if (!current || identity !== current.identity || candidate !== campaign || !isCampaignAuthority(candidate)
        || !pendingAdmission || hashJson(campaign.prospectiveWindowContext()) !== authenticatedHash)
        refuse("unissued original campaign reservation");
      const admitted = options.reserve ? options.reserve(() => pendingAdmission(originalInput)) : pendingAdmission(originalInput);
      reservedRecord = admitted.record;
      return admitted.cumulative;
    });
    return { ...(campaign ? { campaign } : {}), async observe(args, operation, guard) {
      verifyPackage(); checkCampaign(args);
      const [ledger, attemptId, registryHash, source] = args;
      const sourceId = source.sourceId, sourceHash = hashJson(source);
      const verify = () => {
        nativeVerify(ledger); campaign.verify();
        const attempt = ledger.getAttempt(attemptId), live = ledger.sourceSnapshot(sourceId);
        if (hashJson(campaign.prospectiveWindowContext()) !== authenticatedHash || !live?.active
          || hashJson(live.registry) !== sourceHash || hashJson(source) !== sourceHash
          || registryHash !== ledger.getMeta("registry_hash") || attempt?.registry_hash !== registryHash
          || attempt.run_kind !== "SCOPED" || attempt.state !== "RUNNING"
          || attempt.scoped_source_count !== options.sourceCount) refuse("current original SCOPED source/attempt required");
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
            || input.groupIndex !== group.index || groupIndex !== group.index || input.qualification !== options.qualification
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
}
