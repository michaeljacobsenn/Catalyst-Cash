/* @vitest-environment jsdom */

import React, { useEffect } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePendingAuditConsent, type PendingAuditSubmission } from "./usePendingAuditConsent";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface TestForm {
  accountIds: string[];
}

interface HarnessApi {
  queue: (submission: PendingAuditSubmission<TestForm>) => void;
  cancel: () => void;
  accept: () => Promise<boolean>;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
});

function renderHarness(providerCall: ReturnType<typeof vi.fn>) {
  let api: HarnessApi | null = null;

  function Harness() {
    const pending = usePendingAuditConsent<TestForm>();
    useEffect(() => {
      api = {
        queue: pending.queuePendingSubmission,
        cancel: pending.clearPendingSubmission,
        accept: () => pending.resumePendingSubmission(async (submission) => {
          await providerCall(submission);
        }),
      };
    }, [pending.clearPendingSubmission, pending.queuePendingSubmission, pending.resumePendingSubmission]);
    return null;
  }

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<Harness />));
  return () => {
    if (!api) throw new Error("Harness not ready");
    return api;
  };
}

const submission: PendingAuditSubmission<TestForm> = {
  message: "Run my audit",
  formData: { accountIds: ["checking"] },
  testMode: false,
};

describe("usePendingAuditConsent", () => {
  it("resumes the user-initiated submission exactly once after acceptance", async () => {
    const providerCall = vi.fn().mockResolvedValue(undefined);
    const getApi = renderHarness(providerCall);

    act(() => getApi().queue(submission));
    expect(providerCall).not.toHaveBeenCalled();

    await act(async () => {
      expect(await getApi().accept()).toBe(true);
    });
    await act(async () => {
      expect(await getApi().accept()).toBe(false);
    });

    expect(providerCall).toHaveBeenCalledTimes(1);
    expect(providerCall).toHaveBeenCalledWith(submission);
  });

  it("makes zero provider calls after cancellation", async () => {
    const providerCall = vi.fn().mockResolvedValue(undefined);
    const getApi = renderHarness(providerCall);

    act(() => {
      getApi().queue(submission);
      getApi().cancel();
    });
    await act(async () => {
      expect(await getApi().accept()).toBe(false);
    });

    expect(providerCall).not.toHaveBeenCalled();
  });

  it("does not retain a pending submission across unmount", async () => {
    const providerCall = vi.fn().mockResolvedValue(undefined);
    const firstApi = renderHarness(providerCall);
    act(() => firstApi().queue(submission));
    act(() => root?.unmount());

    root = null;
    container?.remove();
    container = null;

    const secondApi = renderHarness(providerCall);
    await act(async () => {
      expect(await secondApi().accept()).toBe(false);
    });

    expect(providerCall).not.toHaveBeenCalled();
  });
});
