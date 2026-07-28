import { afterEach, describe, expect, it } from "vitest";

import {
  buildNewRenewal,
  buildRenewalDraft,
  buildRenewalPrimaryActionPlan,
  getActiveCancellationLinks,
  getBundledCancellationLinksPayloadEnvelope,
  getCancellationLinksFromOtaEnvelope,
  getCancellationLinksWithBundledFallback,
  getCancelUrl,
  injectOTACancellationLinks,
  resetCancellationLinksToBundled,
  validateCancellationLinksOtaEnvelope,
} from "./helpers";

afterEach(() => {
  resetCancellationLinksToBundled();
});

describe("OTA cancellation link injection", () => {
  it("applies a validated links map and getCancelUrl reflects it", () => {
    const applied = injectOTACancellationLinks({ "faketestco": "https://faketestco.example/cancel" });
    expect(applied).toBe(true);
    expect(getCancelUrl("FakeTestCo Premium")).toBe("https://faketestco.example/cancel");
    expect(getActiveCancellationLinks().faketestco).toBe("https://faketestco.example/cancel");
  });

  it("accepts a full envelope payload", () => {
    const applied = injectOTACancellationLinks({
      payload: { CANCELLATION_LINKS: { "envelopeco": "https://envelopeco.example/account" } },
    });
    expect(applied).toBe(true);
    expect(getCancelUrl("envelopeco")).toBe("https://envelopeco.example/account");
  });

  it("rejects non-https or malformed links and keeps the bundled map", () => {
    expect(injectOTACancellationLinks({ "evilco": "http://insecure.example/cancel" })).toBe(false);
    expect(injectOTACancellationLinks({})).toBe(false);
    expect(injectOTACancellationLinks(null)).toBe(false);
    // Bundled links still resolve after a rejected payload.
    expect(getCancelUrl("Netflix")).not.toBeNull();
  });

  it("resetCancellationLinksToBundled restores the bundled map", () => {
    injectOTACancellationLinks({ "tempco": "https://tempco.example/cancel" });
    resetCancellationLinksToBundled();
    expect(getCancelUrl("tempco")).toBeNull();
    expect(getCancelUrl("Netflix")).not.toBeNull();
  });
});

function renewalForm(overrides = {}) {
  return {
    name: "Cloud Plan",
    amount: "20",
    interval: 1,
    intervalUnit: "months",
    source: "",
    chargedToId: "",
    chargedToType: "",
    category: "subs",
    nextDue: "2026-07-15",
    startedAt: "",
    introPrice: "",
    introEndsAt: "",
    introCycles: "",
    freeTrial: false,
    ...overrides,
  };
}

describe("renewal identity and start-date editing", () => {
  it("assigns collision-resistant ids through the real creation path", () => {
    const first = buildNewRenewal(renewalForm(), "Checking");
    const second = buildNewRenewal(renewalForm(), "Checking");

    expect(first.id).toMatch(/^renewal-/);
    expect(second.id).toMatch(/^renewal-/);
    expect(second.id).not.toBe(first.id);
  });

  it("reuses a reserved id for a detected-save retry", () => {
    const result = buildNewRenewal(renewalForm(), "Checking", "renewal-detected-retry");
    expect(result.id).toBe("renewal-detected-retry");
  });

  it("sets a start date without shifting the next due date", () => {
    const original = buildNewRenewal(renewalForm(), "Checking");
    const edited = buildRenewalDraft(original, renewalForm({ startedAt: "2024-03-01" }), original.name);

    expect(edited.startedAt).toBe("2024-03-01");
    expect(edited.nextDue).toBe("2026-07-15");
  });
});

describe("renewals helpers", () => {
  it("buildRenewalDraft preserves optional fields and recomputes cadence", () => {
    const result = buildRenewalDraft(
      {
        name: "Netflix",
        amount: 15.49,
        interval: 1,
        intervalUnit: "months",
        cadence: "monthly",
      },
      {
        name: " Netflix Premium ",
        amount: "22.99",
        interval: 2,
        intervalUnit: "months",
        source: "Checking",
        chargedToType: "bank",
        chargedToId: "bank_1",
      }
    );

    expect(result.name).toBe("Netflix Premium");
    expect(result.amount).toBe(22.99);
    expect(result.interval).toBe(2);
    expect(result.cadence).toBe("every 2 months");
    expect(result.source).toBe("Checking");
    expect(result.chargedToType).toBe("bank");
    expect(result.chargedToId).toBe("bank_1");
  });

  it("buildNewRenewal omits empty optional fields", () => {
    const result = buildNewRenewal(
      {
        name: "Gym",
        amount: "39",
        interval: "1",
        intervalUnit: "months",
        source: "",
        chargedToId: "",
        chargedToType: "",
        category: "",
        nextDue: "",
      },
      ""
    );

    expect(result.name).toBe("Gym");
    expect(result.amount).toBe(39);
    expect(result).not.toHaveProperty("source");
    expect(result).not.toHaveProperty("chargedTo");
  });

  it("buildRenewalDraft clears optional linkage fields when the edit form removes them", () => {
    const result = buildRenewalDraft(
      {
        name: "Spotify",
        amount: 11.99,
        interval: 1,
        intervalUnit: "months",
        cadence: "monthly",
        source: "Checking",
        chargedTo: "Amex Gold",
        chargedToId: "card_1",
        chargedToType: "card",
        category: "streaming",
        nextDue: "2026-04-01",
      },
      {
        name: "Spotify",
        amount: "11.99",
        interval: 1,
        intervalUnit: "months",
        source: "",
        chargedTo: "",
        chargedToId: "",
        chargedToType: "",
        category: "",
        nextDue: "",
      }
    );

    expect(result).not.toHaveProperty("source");
    expect(result).not.toHaveProperty("chargedTo");
    expect(result).not.toHaveProperty("chargedToId");
    expect(result).not.toHaveProperty("chargedToType");
    expect(result).not.toHaveProperty("category");
    expect(result).not.toHaveProperty("nextDue");
  });

  it("getCancelUrl resolves exact and fuzzy merchant matches", () => {
    expect(getCancelUrl("Netflix")).toContain("netflix");
    expect(getCancelUrl("Netflx")).toContain("netflix");
    expect(getCancelUrl("Spotify Premium Family")).toContain("spotify");
    expect(getCancelUrl("Uber One")).toContain("uber.com/membership");
    expect(getCancelUrl("DoorDash DashPass")).toContain("doordash");
    expect(getCancelUrl("YouTube Premium")).toContain("youtube");
    expect(getCancelUrl("Costco Membership")).toContain("costco");
    expect(getCancelUrl("Lyft Pink")).toContain("lyft");
    expect(getCancelUrl("BetterHelp weekly plan")).toContain("betterhelp");
    expect(getCancelUrl("Bitdefender renewal")).toContain("bitdefender");
    expect(getCancelUrl("Totally Unknown Service")).toBeNull();
  });

  it("validates and extracts the bundled cancellation links payload envelope", () => {
    const envelope = getBundledCancellationLinksPayloadEnvelope();
    const result = validateCancellationLinksOtaEnvelope(envelope, {
      now: new Date("2026-07-28T12:00:00.000Z"),
    });
    const links = getCancellationLinksFromOtaEnvelope(envelope);

    expect(result).toMatchObject({
      valid: true,
      schemaVersion: 1,
      cancellationLinksVersion: "2026-07-27.1",
      signed: false,
    });
    expect(result.count).toBeGreaterThan(100);
    expect(links?.netflix).toContain("netflix");
    expect(links?.spotify).toContain("spotify");
    expect(links?.["24 hour fitness"]).toBe("https://www.24hourfitness.com/members/cancel/");
    expect(getCancelUrl("Netflix")).toContain("netflix");
  });

  it("rejects malformed cancellation links payloads fail-closed", () => {
    const base = {
      schemaVersion: 1,
      cancellationLinksVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T12:00:00.000Z",
    };
    const now = new Date("2026-05-14T12:00:00.000Z");

    expect(validateCancellationLinksOtaEnvelope({ ...base, payload: [] }, { now }).reason).toBe("payload_not_object");
    expect(validateCancellationLinksOtaEnvelope({ ...base, payload: { CANCELLATION_LINKS: [] } }, { now }).reason).toBe(
      "cancellation_links_payload_not_object"
    );
    expect(
      validateCancellationLinksOtaEnvelope(
        { ...base, payload: { CANCELLATION_LINKS: { netflix: "http://www.netflix.com/cancelplan" } } },
        { now }
      ).reason
    ).toBe("invalid_cancellation_links");
    expect(validateCancellationLinksOtaEnvelope({ ...base, payload: { CANCELLATION_LINKS: {} } }, { now }).reason).toBe(
      "invalid_cancellation_links"
    );
  });

  it("falls back to bundled cancellation links for malformed envelopes", () => {
    const links = getCancellationLinksWithBundledFallback(
      {
        schemaVersion: 1,
        cancellationLinksVersion: "2026-05-13.1",
        generatedAt: "2026-05-13T12:00:00.000Z",
        payload: { CANCELLATION_LINKS: { netflix: "javascript:alert(1)" } },
      },
      { now: new Date("2026-05-14T12:00:00.000Z") }
    );

    expect(links.netflix).toContain("netflix");
    expect(getCancelUrl("Netflx")).toContain("netflix");
    expect(getCancelUrl("BetterHelp weekly plan")).toContain("betterhelp");
    expect(getCancelUrl("Totally Unknown Service")).toBeNull();
  });

  it("chooses one primary renewal action instead of stacking cancel, email, and negotiation", () => {
    expect(
      buildRenewalPrimaryActionPlan({
        amount: 15.49,
        cancelUrl: getCancelUrl("Netflix"),
        negotiableMerchant: {
          merchant: "Netflix",
          type: "Streaming",
          tactic: "Use the cancellation flow to check retention offers.",
        },
      })
    ).toMatchObject({ kind: "cancel-flow", label: "Review Plan Options" });

    expect(
      buildRenewalPrimaryActionPlan({
        itemName: "Cloud storage renewal",
        amount: 42,
        cancelUrl: null,
        negotiableMerchant: null,
      })
    ).toBeNull();

    expect(
      buildRenewalPrimaryActionPlan({
        itemName: "Brickell Shampoo",
        amount: 20,
        cancelUrl: null,
        negotiableMerchant: null,
      })
    ).toBeNull();

    expect(
      buildRenewalPrimaryActionPlan({
        itemName: "Auto insurance",
        amount: 120,
        cancelUrl: null,
        negotiableMerchant: null,
      })
    ).toBeNull();

    expect(
      buildRenewalPrimaryActionPlan({
        amount: 20,
        cancelUrl: getCancelUrl("Spotify"),
        negotiableMerchant: null,
      })
    ).toMatchObject({ kind: "cancel-flow", label: "Manage Subscription" });

    expect(
      buildRenewalPrimaryActionPlan({
        amount: 8,
        cancelUrl: null,
        negotiableMerchant: null,
      })
    ).toBeNull();

    expect(
      buildRenewalPrimaryActionPlan({
        amount: 20,
        cancelUrl: getCancelUrl("Spotify"),
        isCancelled: true,
      })
    ).toBeNull();
  });
});
