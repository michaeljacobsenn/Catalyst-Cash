// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const { unlockBadge } = vi.hoisted(() => ({ unlockBadge: vi.fn(async () => true) }));
vi.mock("./badges.js", () => ({ unlockBadge }));

import { shareAudit } from "./shareAudit.js";

const audit = {
  date: "2026-07-15",
  parsed: {
    status: "GREEN",
    netWorth: 12500,
    mode: "FULL",
    structured: { nextAction: "Keep the next bill funded." },
  },
};

afterEach(() => {
  vi.restoreAllMocks();
  unlockBadge.mockClear();
});

describe("shareAudit", () => {
  it("unlocks the share achievement only after a completed share", async () => {
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });

    await expect(shareAudit(audit)).resolves.toBe(true);
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: "Catalyst Cash 2026-07-15" }));
    expect(unlockBadge).toHaveBeenCalledWith("shared_score");
  });

  it("does not unlock when the user cancels", async () => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: vi.fn(async () => { throw new DOMException("Cancelled", "AbortError"); }),
    });

    await expect(shareAudit(audit)).resolves.toBe(false);
    expect(unlockBadge).not.toHaveBeenCalled();
  });
});
