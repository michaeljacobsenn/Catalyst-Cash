import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Renewal } from "../../types/index.js";
import { getHydratedStoredTransactions, STORED_TRANSACTIONS_UPDATED_EVENT } from "../storedTransactions.js";

import { planRenewalLedgerLifecycleSync, syncRenewalLedgerLifecycle } from "./lifecycleSync.js";
import { matchRenewalLedgerTransactions } from "./matcher.js";
import { createEmptyRenewalLedgerLinkStore } from "./normalize.js";
import { loadRenewalLedgerLinkStore } from "./storage.js";
import type { RenewalLedgerLinkLoadState, } from "./storage.js";
import type { RenewalLedgerTransaction } from "./types.js";
import { RENEWAL_LEDGER_LINKS_UPDATED_EVENT } from "./types.js";

const INITIAL_STATE: RenewalLedgerLinkLoadState = {
  store: createEmptyRenewalLedgerLinkStore(),
  loading: false,
  ready: false,
  stale: false,
  compatible: true,
  error: null,
  discardedRenewalIds: [],
};

export function useRenewalLedgerLinks(renewals: Renewal[]) {
  const [links, setLinks] = useState<RenewalLedgerLinkLoadState>({ ...INITIAL_STATE, loading: false });
  const [transactions, setTransactions] = useState<RenewalLedgerTransaction[]>([]);
  const [ledgerState, setLedgerState] = useState({ loading: true, ready: false, stale: false, error: null as unknown, lastSyncedAt: "", coverageComplete: false });
  const [lifecycleError, setLifecycleError] = useState<unknown>(null);
  const lifecycleAttemptRef = useRef("");

  const refresh = useCallback(async () => {
    setLedgerState((state) => ({ ...state, loading: true }));
    const [linkState, storedResult] = await Promise.all([
      loadRenewalLedgerLinkStore(),
      getHydratedStoredTransactions().then((value) => ({ value, error: null })).catch((error) => ({ value: null, error })),
    ]);
    setLinks(linkState);
    if (storedResult.value) {
      setTransactions(storedResult.value.data || []);
      setLedgerState({
        loading: false,
        ready: true,
        stale: Boolean(storedResult.value.stale),
        error: storedResult.value.error || null,
        lastSyncedAt: String(storedResult.value.fetchedAt || ""),
        coverageComplete: storedResult.value.transactionSnapshot?.kind === "full" && !storedResult.value.stale,
      });
    } else {
      setLedgerState((state) => ({ ...state, loading: false, stale: true, error: storedResult.error }));
    }
  }, []);

  useEffect(() => {
    void refresh();
    if (typeof window === "undefined") return undefined;
    window.addEventListener(RENEWAL_LEDGER_LINKS_UPDATED_EVENT, refresh);
    window.addEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, refresh);
    return () => {
      window.removeEventListener(RENEWAL_LEDGER_LINKS_UPDATED_EVENT, refresh);
      window.removeEventListener(STORED_TRANSACTIONS_UPDATED_EVENT, refresh);
    };
  }, [refresh]);

  useEffect(() => {
    if (
      !links.ready ||
      links.stale ||
      Boolean(links.error) ||
      !links.compatible ||
      links.discardedRenewalIds.length > 0
    ) return;
    const plan = planRenewalLedgerLifecycleSync(links.store, renewals);
    if (!plan) {
      // A clean pass proves the store is consistent again, so a past failure
      // no longer needs to keep the relationship controls unavailable.
      if (lifecycleAttemptRef.current) {
        lifecycleAttemptRef.current = "";
        setLifecycleError(null);
      }
      return;
    }
    // One attempt per store revision: a persistent write failure must surface
    // as unavailable controls, not as a silent retry loop.
    if (lifecycleAttemptRef.current === links.store.updatedAt) return;
    lifecycleAttemptRef.current = links.store.updatedAt;
    syncRenewalLedgerLifecycle(renewals)
      .then(() => setLifecycleError(null))
      .catch((error) => setLifecycleError(error));
  }, [links, renewals]);

  const matches = useMemo(
    () => matchRenewalLedgerTransactions({ store: links.store, renewals, transactions }),
    [links.store, renewals, transactions]
  );

  const storeHealthy = links.ready &&
    !links.stale &&
    !links.error &&
    links.compatible &&
    links.discardedRenewalIds.length === 0 &&
    !lifecycleError;

  return { links, transactions, ledgerState, matches, refresh, lifecycleError, storeHealthy };
}
