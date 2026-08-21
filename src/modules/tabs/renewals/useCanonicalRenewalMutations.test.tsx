/* @vitest-environment jsdom */

import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Renewal } from "../../../types/index.js";
import { useCanonicalRenewalMutations } from "./useCanonicalRenewalMutations";

const FIRST: Renewal = {
  id: "renewal-1",
  name: "Streaming",
  amount: 20,
  interval: 1,
  intervalUnit: "months",
};

describe("useCanonicalRenewalMutations", () => {
  it("serializes functional Bills edits against the last committed canonical snapshot", async () => {
    const commitRenewalMutation = vi.fn(async (_previous: Renewal[], next: Renewal[]) => next);
    const adoptPersistedRenewals = vi.fn();
    const { result } = renderHook(() => {
      const [, setDemoRenewals] = useState<Renewal[]>([]);
      return useCanonicalRenewalMutations({
        isDemo: false,
        renewals: [FIRST],
        setDemoRenewals,
        adoptPersistedRenewals,
        commitRenewalMutation,
      });
    });

    act(() => {
      result.current.setRenewals((previous) => previous.map((renewal) => ({ ...renewal, amount: 18 })));
      result.current.setRenewals((previous) => previous.map((renewal) => ({ ...renewal, amount: 16 })));
    });

    await waitFor(() => expect(commitRenewalMutation).toHaveBeenCalledTimes(2));
    expect(commitRenewalMutation.mock.calls[0]?.[0]).toEqual([FIRST]);
    expect(commitRenewalMutation.mock.calls[0]?.[1]).toEqual([{ ...FIRST, amount: 18 }]);
    expect(commitRenewalMutation.mock.calls[1]?.[0]).toEqual([{ ...FIRST, amount: 18 }]);
    expect(commitRenewalMutation.mock.calls[1]?.[1]).toEqual([{ ...FIRST, amount: 16 }]);
    expect(adoptPersistedRenewals).toHaveBeenLastCalledWith([{ ...FIRST, amount: 16 }]);
  });

  it("applies acknowledged functional edits to the latest queued snapshot", async () => {
    const commitRenewalMutation = vi.fn(async (_previous: Renewal[], next: Renewal[]) => next);
    const adoptPersistedRenewals = vi.fn();
    const { result } = renderHook(() => {
      const [, setDemoRenewals] = useState<Renewal[]>([]);
      return useCanonicalRenewalMutations({
        isDemo: false,
        renewals: [FIRST],
        setDemoRenewals,
        adoptPersistedRenewals,
        commitRenewalMutation,
      });
    });

    let firstMutation!: Promise<void>;
    let secondMutation!: Promise<void>;
    act(() => {
      firstMutation = result.current.persistRenewalsAcknowledged([{ ...FIRST, amount: 18 }]);
      secondMutation = result.current.persistRenewalMutationAcknowledged((previous) =>
        previous.map((renewal) => ({ ...renewal, name: "Streaming reviewed" }))
      );
    });
    await act(async () => {
      await Promise.all([firstMutation, secondMutation]);
    });

    expect(commitRenewalMutation.mock.calls[1]?.[0]).toEqual([{ ...FIRST, amount: 18 }]);
    expect(commitRenewalMutation.mock.calls[1]?.[1]).toEqual([{
      ...FIRST,
      amount: 18,
      name: "Streaming reviewed",
    }]);
    expect(adoptPersistedRenewals).toHaveBeenLastCalledWith([{
      ...FIRST,
      amount: 18,
      name: "Streaming reviewed",
    }]);
  });

  it("keeps demo mutations local and synchronous", () => {
    const commitRenewalMutation = vi.fn();
    const adoptPersistedRenewals = vi.fn();
    const { result } = renderHook(() => {
      const [demoRenewals, setDemoRenewals] = useState<Renewal[]>([FIRST]);
      const mutations = useCanonicalRenewalMutations({
        isDemo: true,
        renewals: demoRenewals,
        setDemoRenewals,
        adoptPersistedRenewals,
        commitRenewalMutation,
      });
      return { ...mutations, demoRenewals };
    });

    act(() => {
      result.current.setRenewals((previous) => previous.map((renewal) => ({ ...renewal, amount: 15 })));
    });

    expect(result.current.demoRenewals).toEqual([{ ...FIRST, amount: 15 }]);
    expect(commitRenewalMutation).not.toHaveBeenCalled();
    expect(adoptPersistedRenewals).not.toHaveBeenCalled();
  });

  it("does not persist or re-adopt a functional no-op", async () => {
    const commitRenewalMutation = vi.fn(async (_previous: Renewal[], next: Renewal[]) => next);
    const adoptPersistedRenewals = vi.fn();
    const { result } = renderHook(() => {
      const [, setDemoRenewals] = useState<Renewal[]>([]);
      return useCanonicalRenewalMutations({
        isDemo: false,
        renewals: [FIRST],
        setDemoRenewals,
        adoptPersistedRenewals,
        commitRenewalMutation,
      });
    });

    act(() => {
      result.current.setRenewals((previous) => previous);
    });
    await Promise.resolve();

    expect(commitRenewalMutation).not.toHaveBeenCalled();
    expect(adoptPersistedRenewals).not.toHaveBeenCalled();
  });
});
