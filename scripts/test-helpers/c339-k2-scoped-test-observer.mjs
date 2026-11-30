// Confined TEST protocol. The wrapper must await native close and authenticated comparison.
import { types } from "node:util";

export const C339_K2_SCOPED_SETTLEMENT = "C339_K2_SCOPED_SETTLEMENT_TEST_ONLY";
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const pid = value => Number.isSafeInteger(value) && value > 0;

function ownRecord(value, fields) {
  if (!value || typeof value !== "object" || types.isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype)
    return null;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== fields.length
    || fields.some(key => !descriptors[key]?.enumerable || !Object.hasOwn(descriptors[key], "value"))) return null;
  return Object.fromEntries(fields.map(key => [key, descriptors[key].value]));
}

/** This barrier compares transport data only. The broker authenticates every attached process. */
export function createC339K2ScopedSettlementBarrier({ nonce, wrapperPid, timeoutMs }) {
  if (!digest(nonce) || !pid(wrapperPid) || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000)
    throw new TypeError("C339_TEST_SETTLEMENT_CONFIGURATION_REFUSED");

  let state = "NATIVE_RUNNING", nativePid = null, terminalSha256 = null, refusal = null;
  let notify;
  const ready = new Promise(resolve => { notify = resolve; });
  const timer = setTimeout(() => refuse("C339_TEST_SETTLEMENT_TIMEOUT"), timeoutMs);

  function refuse(reason) {
    if (state === "CONSUMED") return false;
    state = "REFUSED";
    refusal ??= reason;
    clearTimeout(timer);
    notify();
    return false;
  }

  return Object.freeze({
    nativeClosed(value) {
      if (state !== "NATIVE_RUNNING") return refuse("C339_TEST_NATIVE_CLOSE_ORDER_REFUSED");
      const row = ownRecord(value, ["pid", "code", "signal", "terminalSha256"]);
      if (!row || !pid(row.pid) || row.pid === wrapperPid || row.code !== 0 || row.signal !== null || !digest(row.terminalSha256))
        return refuse("C339_TEST_NATIVE_CLOSE_REFUSED");
      nativePid = row.pid;
      terminalSha256 = row.terminalSha256;
      state = "AWAITING_COMPARISON";
      return true;
    },
    compared(value) {
      if (state !== "AWAITING_COMPARISON") return refuse("C339_TEST_SETTLEMENT_ORDER_REFUSED");
      const row = ownRecord(value, ["type", "nonce", "wrapperPid", "nativePid", "terminalSha256", "compared"]);
      if (!row || row.type !== C339_K2_SCOPED_SETTLEMENT || row.nonce !== nonce
        || row.wrapperPid !== wrapperPid || row.nativePid !== nativePid
        || row.terminalSha256 !== terminalSha256 || row.compared !== true)
        return refuse("C339_TEST_SETTLEMENT_COMPARISON_REFUSED");
      state = "COMPARED";
      clearTimeout(timer);
      notify();
      return true;
    },
    discontinuity() {
      return refuse("C339_TEST_SETTLEMENT_CHANNEL_LOST");
    },
    async finish() {
      await ready;
      if (state !== "COMPARED") return Object.freeze({ code: 78, stoppedAt: refusal ?? "C339_TEST_SETTLEMENT_SPENT" });
      state = "CONSUMED";
      return Object.freeze({ code: 0, stoppedAt: null });
    },
  });
}
