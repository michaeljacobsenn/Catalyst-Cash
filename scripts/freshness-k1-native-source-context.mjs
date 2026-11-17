import { AsyncLocalStorage } from "node:async_hooks";
const context = new AsyncLocalStorage();
let sourceEntry = null, scopedReservation = null;
const reservations = new WeakMap();
export function installScopedReservation(reserve) {
  if (scopedReservation || typeof reserve !== "function") throw new Error("SCOPED_WINDOW_CONTEXT_REFUSED");
  scopedReservation = reserve;
}
export function reserveScopedWindowStart(campaign, input) {
  const current = context.getStore();
  if (!current || !scopedReservation) throw new Error("SCOPED_WINDOW_CONTEXT_REQUIRED");
  const cumulative = scopedReservation(current.identity, campaign, input);
  const token = Object.freeze({});
  reservations.set(token, { cumulative, identity: current.identity, spent: false });
  return token;
}
export function withScopedDispatch(token, operation) {
  const current = context.getStore(), reserved = reservations.get(token);
  if (!current || !reserved || reserved.identity !== current.identity || reserved.spent || current.dispatch)
    throw new Error("SCOPED_WINDOW_RESERVATION_REQUIRED");
  current.dispatch = token;
  return Promise.resolve().then(operation).finally(() => { current.dispatch = null; });
}
export function consumeScopedReservation(url, sourceId, attemptId) {
  const current = context.getStore(), reserved = reservations.get(current?.dispatch);
  const request = reserved?.cumulative?.request;
  if (!current || !reserved || reserved.identity !== current.identity || reserved.spent
    || request.url !== url || request.sourceId !== sourceId || request.attemptId !== attemptId)
    throw new Error("SCOPED_WINDOW_RESERVATION_REQUIRED");
  reserved.spent = true;
  return reserved.cumulative;
}
export let nativeCatalogLedger = null;
export function installFullWindow({ CatalogLedger, source }) {
  if (sourceEntry || typeof CatalogLedger !== "function" || typeof source !== "function") throw new Error("FULL_WINDOW_CONTEXT_REFUSED");
  nativeCatalogLedger = CatalogLedger; sourceEntry = source;
}
export function fullWindowSource(args, operation) {
  if (!sourceEntry || context.getStore()) throw new Error("FULL_WINDOW_CONTEXT_REQUIRED");
  const nativeScheduler = args[4];
  if (nativeScheduler != null && typeof nativeScheduler !== "function") throw new Error("FULL_WINDOW_NATIVE_SCHEDULER_REFUSED");
  return sourceEntry(args, (identity, scheduler, confirm) => {
    // Preserve the original host queue and its clock observations. The finite
    // writer charges inside that queue before the original operation can resolve DNS.
    const dispatch = nativeScheduler == null ? scheduler : (hostname, request, metadata) =>
      nativeScheduler(hostname, () => scheduler(hostname, request, metadata), metadata);
    return context.run({ identity, confirm }, () => operation(dispatch));
  });
}
export function currentFullIdentity() { return context.getStore()?.identity || null; }
export function fullWindowPass(pass) {
  const current = context.getStore();
  if (!current || !["FIRST_PASS", "CONFIRMATION_PASS"].includes(pass)) throw new Error("FULL_WINDOW_CONTEXT_REQUIRED");
  if (pass === "CONFIRMATION_PASS") return current.confirm(pass);
}
