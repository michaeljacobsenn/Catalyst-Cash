import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, unknown>());

vi.mock("../utils.js", () => ({
  db: {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
  },
}));

import {
  AUDIT_ACCURACY_PREFERENCE_KEY,
  AUDIT_ACCURACY_REMIND_LATER_MS,
  getAuditAccuracyVisibility,
  neverShowAuditAccuracyAgain,
  remindAboutAuditAccuracyLater,
} from "./auditAccuracyPreferences.js";

describe("audit accuracy preferences", () => {
  beforeEach(() => {
    store.clear();
  });

  it("defaults to visible and resurfaces after the reminder window", async () => {
    const now = Date.UTC(2026, 6, 17, 12);
    expect(await getAuditAccuracyVisibility(now)).toBe("visible");

    const visibleAfter = await remindAboutAuditAccuracyLater(now);
    expect(visibleAfter).toBe(now + AUDIT_ACCURACY_REMIND_LATER_MS);
    expect(store.get(AUDIT_ACCURACY_PREFERENCE_KEY)).toEqual({ mode: "remind_later", visibleAfter });
    expect(await getAuditAccuracyVisibility(now + 1)).toBe("snoozed");
    expect(await getAuditAccuracyVisibility(visibleAfter)).toBe("visible");
  });

  it("persists the permanent suppression choice", async () => {
    await neverShowAuditAccuracyAgain();

    expect(store.get(AUDIT_ACCURACY_PREFERENCE_KEY)).toEqual({ mode: "never" });
    expect(await getAuditAccuracyVisibility(Date.UTC(2036, 0, 1))).toBe("hidden");
  });
});
