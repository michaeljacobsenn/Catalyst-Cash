import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { Renewal } from "../../../types/index.js";

interface UseCanonicalRenewalMutationsOptions {
  isDemo: boolean;
  renewals: Renewal[];
  setDemoRenewals: Dispatch<SetStateAction<Renewal[]>>;
  adoptPersistedRenewals: (renewals: Renewal[]) => void;
  commitRenewalMutation: (previousRenewals: Renewal[], nextRenewals: Renewal[]) => Promise<Renewal[]>;
}

export function useCanonicalRenewalMutations({
  isDemo,
  renewals,
  setDemoRenewals,
  adoptPersistedRenewals,
  commitRenewalMutation,
}: UseCanonicalRenewalMutationsOptions) {
  const renewalsRef = useRef(renewals);
  const mutationQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    renewalsRef.current = renewals;
  }, [renewals]);

  const enqueueMutation = useCallback((
    resolveNext: (previousRenewals: Renewal[]) => Renewal[]
  ): Promise<void> => {
    const operation = async () => {
      const previousRenewals = renewalsRef.current;
      const requestedRenewals = resolveNext(previousRenewals);
      if (requestedRenewals === previousRenewals) return;
      const committedRenewals = await commitRenewalMutation(previousRenewals, requestedRenewals);
      renewalsRef.current = committedRenewals;
      adoptPersistedRenewals(committedRenewals);
    };
    const pending = mutationQueueRef.current.then(operation, operation);
    mutationQueueRef.current = pending.then(() => undefined, () => undefined);
    return pending;
  }, [adoptPersistedRenewals, commitRenewalMutation]);

  const setRenewals = useCallback<Dispatch<SetStateAction<Renewal[]>>>((nextValue) => {
    const resolveNext = (previousRenewals: Renewal[]) =>
      typeof nextValue === "function"
        ? (nextValue as (previous: Renewal[]) => Renewal[])(previousRenewals)
        : nextValue;
    if (isDemo) {
      setDemoRenewals((previousRenewals) => {
        const nextRenewals = resolveNext(previousRenewals);
        renewalsRef.current = nextRenewals;
        return nextRenewals;
      });
      return;
    }
    void enqueueMutation(resolveNext).catch(() => undefined);
  }, [enqueueMutation, isDemo, setDemoRenewals]);

  const persistRenewalMutationAcknowledged = useCallback(async (
    resolveNext: (previousRenewals: Renewal[]) => Renewal[]
  ) => {
    if (isDemo) {
      const nextRenewals = resolveNext(renewalsRef.current);
      renewalsRef.current = nextRenewals;
      setDemoRenewals(nextRenewals);
      return;
    }
    await enqueueMutation(resolveNext);
  }, [enqueueMutation, isDemo, setDemoRenewals]);

  const persistRenewalsAcknowledged = useCallback(
    (nextRenewals: Renewal[]) => persistRenewalMutationAcknowledged(() => nextRenewals),
    [persistRenewalMutationAcknowledged]
  );

  return { setRenewals, persistRenewalsAcknowledged, persistRenewalMutationAcknowledged };
}
