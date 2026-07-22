import { afterEach, expect, test } from "vitest";
import {
  getActiveNegotiableMerchants,
  getBundledNegotiationTemplatesPayloadEnvelope,
  getNegotiableMerchant,
  getNegotiationTemplatesFromOtaEnvelope,
  getNegotiationTemplatesWithBundledFallback,
  injectOTANegotiationTemplates,
  resetNegotiationTemplatesToBundled,
  validateNegotiationTemplatesOtaEnvelope,
} from "./negotiation.js";

afterEach(() => {
  resetNegotiationTemplatesToBundled();
});

test("validates and extracts the bundled negotiation templates payload envelope", () => {
  const envelope = getBundledNegotiationTemplatesPayloadEnvelope();
  const result = validateNegotiationTemplatesOtaEnvelope(envelope, {
    now: new Date("2026-07-23T12:00:00.000Z"),
  });
  const templates = getNegotiationTemplatesFromOtaEnvelope(envelope);

  expect(result).toMatchObject({
    valid: true,
    schemaVersion: 1,
    negotiationTemplatesVersion: "2026-07-22.2",
    signed: false,
  });
  expect(result.count).toBe(templates.length);
  expect(result.count).toBeGreaterThan(50);
  expect(templates.find((template) => template.merchant === "Comcast")?.tactic).toContain("discounts are not guaranteed");
});

test("rejects malformed negotiation template envelopes fail-closed", () => {
  const base = {
    schemaVersion: 1,
    negotiationTemplatesVersion: "2026-05-13.1",
    generatedAt: "2026-05-13T12:00:00.000Z",
  };
  const now = new Date("2026-05-14T12:00:00.000Z");

  expect(validateNegotiationTemplatesOtaEnvelope({ ...base, payload: [] }, { now }).reason).toBe("payload_not_object");
  expect(validateNegotiationTemplatesOtaEnvelope({ ...base, payload: { NEGOTIATION_TEMPLATES: {} } }, { now }).reason).toBe(
    "negotiation_templates_payload_not_array"
  );
  expect(validateNegotiationTemplatesOtaEnvelope({ ...base, payload: { NEGOTIATION_TEMPLATES: [] } }, { now }).reason).toBe(
    "invalid_negotiation_templates"
  );
  expect(
    validateNegotiationTemplatesOtaEnvelope(
      {
        ...base,
        payload: {
          NEGOTIATION_TEMPLATES: [
            { merchant: "Comcast", aliases: ["Comcast"], type: "ISP", tactic: "" },
          ],
        },
      },
      { now }
    ).reason
  ).toBe("invalid_negotiation_templates");
});

test("falls back to bundled negotiation templates for malformed envelopes", () => {
  const templates = getNegotiationTemplatesWithBundledFallback(
    {
      schemaVersion: 1,
      negotiationTemplatesVersion: "2026-05-13.1",
      generatedAt: "2026-05-13T12:00:00.000Z",
      payload: {
        NEGOTIATION_TEMPLATES: [
          { merchant: "Comcast", aliases: ["Comcast"], type: "ISP", tactic: "" },
        ],
      },
    },
    { now: new Date("2026-05-14T12:00:00.000Z") }
  );

  expect(templates.find((template) => template.merchant === "Comcast")?.tactic).toContain("discounts are not guaranteed");
  expect(getNegotiableMerchant("COMCAST CABLE TRL...")?.merchant).toBe("Comcast");
  expect(getNegotiableMerchant("Spotfy")?.merchant).toBe("Spotify");
});

test("getNegotiableMerchant returns correct tactic for exact matches", () => {
  const result = getNegotiableMerchant("Sirius XM");
  expect(result).not.toBeNull();
  expect(result.merchant).toBe("Sirius XM");
  expect(result.tactic).toContain("$5/mo");
});

test("getNegotiableMerchant uses lowercase substring checking effectively", () => {
  const result1 = getNegotiableMerchant("AT&T Internet 1000");
  expect(result1).not.toBeNull();
  expect(result1.merchant).toBe("AT&T");

  const result2 = getNegotiableMerchant("COMCAST CABLE TRL...");
  expect(result2).not.toBeNull();
  expect(result2.merchant).toBe("Comcast");
});

test("getNegotiableMerchant correctly identifies expanded merchants", () => {
  expect(getNegotiableMerchant("Netflix")).not.toBeNull();
  expect(getNegotiableMerchant("Spotify")).not.toBeNull();
  expect(getNegotiableMerchant("Apple Music")).not.toBeNull();
  expect(getNegotiableMerchant("Amazon Prime")).not.toBeNull();
  expect(getNegotiableMerchant("NordVPN")).not.toBeNull();
  expect(getNegotiableMerchant("HelloFresh")).not.toBeNull();
});

test("getNegotiableMerchant handles extended text with email/extra info", () => {
  expect(getNegotiableMerchant("Netflix james@gmail.com")).not.toBeNull();
  expect(getNegotiableMerchant("HULU SUBSCRIPTION 03/12")).not.toBeNull();
  expect(getNegotiableMerchant("Payment to Spotify Premium")).not.toBeNull();
  expect(getNegotiableMerchant("COMCAST CABLE SERVICES AUTOPAY")).not.toBeNull();
});

test("getNegotiableMerchant handles common typos via fuzzy matching", () => {
  // Missing letter
  expect(getNegotiableMerchant("Netflx")).not.toBeNull();
  // Doubled letter
  expect(getNegotiableMerchant("Netflixx")).not.toBeNull();
  // Swapped/missing letter
  expect(getNegotiableMerchant("Spotfy")).not.toBeNull();
  // Missing letter in longer name
  expect(getNegotiableMerchant("Comcst")).not.toBeNull();
});

test("getNegotiableMerchant avoids false positives", () => {
  expect(getNegotiableMerchant("Chipotle")).toBeNull();
  expect(getNegotiableMerchant("Kroger")).toBeNull();
  expect(getNegotiableMerchant("dry cleaning pickup")).toBeNull();
  expect(getNegotiableMerchant("parking garage fee")).toBeNull();
});

test("getNegotiableMerchant gracefully handles null/undefined inputs", () => {
  expect(getNegotiableMerchant(null)).toBeNull();
  expect(getNegotiableMerchant(undefined)).toBeNull();
  expect(getNegotiableMerchant("")).toBeNull();
});

test("injectOTANegotiationTemplates swaps the active merchant set and getNegotiableMerchant reflects it", () => {
  const otaTemplate = {
    merchant: "Fake Test ISP",
    type: "internet",
    aliases: ["faketestisp"],
    tactic: "Call and ask for the loyalty desk.",
  };
  expect(getNegotiableMerchant("faketestisp")).toBeNull();

  const applied = injectOTANegotiationTemplates([otaTemplate]);
  expect(applied).toBe(true);

  const match = getNegotiableMerchant("FAKETESTISP autopay");
  expect(match).not.toBeNull();
  expect(match.merchant).toBe("Fake Test ISP");
  expect(getActiveNegotiableMerchants()).toHaveLength(1);
});

test("injectOTANegotiationTemplates accepts a full envelope payload", () => {
  const applied = injectOTANegotiationTemplates({
    payload: {
      NEGOTIATION_TEMPLATES: [
        { merchant: "Envelope ISP", type: "internet", aliases: ["envelopeisp"], tactic: "Negotiate." },
      ],
    },
  });
  expect(applied).toBe(true);
  expect(getNegotiableMerchant("envelopeisp")).not.toBeNull();
});

test("injectOTANegotiationTemplates rejects malformed payloads and keeps bundled set active", () => {
  expect(injectOTANegotiationTemplates(null)).toBe(false);
  expect(injectOTANegotiationTemplates([])).toBe(false);
  expect(injectOTANegotiationTemplates([{ merchant: "", aliases: [] }])).toBe(false);
  // Bundled set still works after a rejected payload.
  expect(getNegotiableMerchant("Netflix")).not.toBeNull();
});

test("resetNegotiationTemplatesToBundled restores the bundled merchant set", () => {
  injectOTANegotiationTemplates([
    { merchant: "Temp ISP", type: "internet", aliases: ["tempisp"], tactic: "Negotiate." },
  ]);
  expect(getNegotiableMerchant("Netflix")).toBeNull();
  resetNegotiationTemplatesToBundled();
  expect(getNegotiableMerchant("Netflix")).not.toBeNull();
});
