import { describe, expect, it } from "vitest";

import {
  MAX_RENEWAL_SIGNAL_DISMISSALS,
  RENEWAL_SIGNAL_DISMISSAL_KEY,
  getRenewalSignalDismissalId,
  readRenewalSignalDismissals,
  writeRenewalSignalDismissals,
} from "./signalDismissals";

function storageStub() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) || null,
    setItem: (key: string, value: string) => values.set(key, value),
  } as Storage;
}

describe("renewal signal dismissals", () => {
  it("round-trips only bounded signal identifiers", () => {
    const storage = storageStub();
    const dismissals = Object.fromEntries(
      Array.from({ length: MAX_RENEWAL_SIGNAL_DISMISSALS + 8 }, (_, index) => [`signal-${index}`, true])
    );
    dismissals["x".repeat(121)] = true;

    writeRenewalSignalDismissals(dismissals, storage);
    const restored = readRenewalSignalDismissals(storage);
    expect(Object.keys(restored)).toHaveLength(MAX_RENEWAL_SIGNAL_DISMISSALS);
    expect(restored["signal-107"]).toBe(true);
    expect(restored["x".repeat(121)]).toBeUndefined();
    expect(storage.getItem(RENEWAL_SIGNAL_DISMISSAL_KEY)).not.toContain("x".repeat(121));
  });

  it("uses the audit id when present and a stable fallback otherwise", () => {
    expect(getRenewalSignalDismissalId({ id: "price-netflix" }, "price")).toBe("price-netflix");
    expect(getRenewalSignalDismissalId({ canonicalMerchantKey: "netflix" }, "price")).toBe("price:netflix");
  });
});
