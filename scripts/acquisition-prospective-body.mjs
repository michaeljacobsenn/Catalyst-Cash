// Shared original complete-body attempt loop; the original ledger retains its private issuance books.
import fs from "node:fs";
export async function runProspectiveBody({ guard, services, registration, configuration, attemptId, phase,
  ledgerPath, admitHop, registrationHeaders, registrationFinish, inLock, snapshot, journalUncertain, appendEvent,
  policySha256, refuse, confirmPass }) {
    const identity = Object.freeze({});
    let finalBody = null;
    const bodies = [];
    const scheduler = async (hostname, operation, metadata) => {
      if (!registration.contextMatches(identity) || typeof operation !== "function"
        || typeof metadata?.registrationUrl !== "string") refuse("original registration context required");
      let record;
      for (;;) {
        try {
          record = registration.scoped ? registration.reserve(metadata.registrationUrl,
            input => admitHop(metadata.registrationUrl, input)) : admitHop(metadata.registrationUrl);
          break;
        }
        catch (error) {
          if (error.code !== "ACQUISITION_WINDOW_PACING_REQUIRED") throw error;
          await configuration.wait(5000);
        }
      }
      if (hostname !== record.host) refuse("original hostname differs");
      const slot = { attemptId, index: record.acquisition.ordinal, hostname: record.host, consumed: false, closed: false };
      let settled = false; finalBody = null;
      try {
        return await services.runAdmission(slot, { url: record.acquisition.url, method: "GET", profile: "registration-body",
          onHeaders: headers => registrationHeaders(record, headers),
          contextMatches: () => registration.contextMatches(identity) }, async () => {
          const hop = await (registration.scoped ? registration.dispatch(operation) : operation());
          if (guard.violations().length || !slot.consumed) refuse("body dispatch not consumed");
          const body = services.registrationBody(slot, hop);
          settled = true; finalBody = body; bodies.push(body);
          if (registrationFinish(record, body)) refuse("registration redirect cap/host/STOP");
          return hop;
        });
      } catch (error) {
        if (!settled && !fs.existsSync(ledgerPath + ".lock")) registrationFinish(record);
        throw error;
      } finally { slot.closed = true; }
    };
    let citation = null, error = null;
    try { citation = await registration.run(identity, scheduler, pass => confirmPass?.(pass)); }
    catch (caught) { error = caught; }
    if (fs.existsSync(ledgerPath + ".lock")) throw error || new Error("registration persistence uncertain");
    inLock(() => {
      const { binding, state, observedAt } = snapshot(), claim = state.claims.get(attemptId);
      if (!claim) { if (error) throw error; refuse("registration did not claim"); }
      if (state.pending) refuse("registration body uncertainty retained");
      if (!registration.anchor && citation && (!finalBody || citation.contentHash !== finalBody.bytesSha256 || citation.byteLength !== finalBody.byteLength))
        refuse("genuine receipt/body association differs");
      journalUncertain();
      appendEvent(configuration.journalPath, { type: registration.scoped ? "SCOPED_OUTCOME" : registration.anchor ? "ANCHOR_OUTCOME" : "REGISTRATION_OUTCOME", schemaVersion: 1, at: new Date(observedAt).toISOString(),
        windowId: binding.window.windowId, recordSha256: binding.recordSha256, phase, attemptId,
        policySha256, bodySha256: finalBody?.bytesSha256 || null,
        byteLength: finalBody?.byteLength ?? null, receiptSha256: citation?.receiptHash || null,
        ...(registration.anchor ? registration.outcome(citation, bodies) : {}),
        error: error ? String(error.code || error.message) : null });
    });
    if (error) throw error;
    return Object.freeze({ citation, startsAdmitted: finalBody ? snapshot().state.claims.get(attemptId).ordinal : 0,
      actualSourceAuthority: false });
}
