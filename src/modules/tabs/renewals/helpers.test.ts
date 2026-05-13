import { describe, expect, it } from "vitest";

import {
  buildNewRenewal,
  buildRenewalDraft,
  buildRenewalPrimaryActionPlan,
  getBundledCancellationLinksPayloadEnvelope,
  getCancellationLinksFromOtaEnvelope,
  getCancellationLinksWithBundledFallback,
  getCancelUrl,
  validateCancellationLinksOtaEnvelope,
} from "./helpers";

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
      now: new Date("2026-05-14T12:00:00.000Z"),
    });
    const links = getCancellationLinksFromOtaEnvelope(envelope);

    expect(result).toMatchObject({
      valid: true,
      schemaVersion: 1,
      cancellationLinksVersion: "2026-05-13.1",
      signed: false,
    });
    expect(result.count).toBeGreaterThan(100);
    expect(links?.netflix).toContain("netflix");
    expect(links?.spotify).toContain("spotify");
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
