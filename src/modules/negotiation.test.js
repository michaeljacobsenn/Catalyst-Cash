import { afterEach, describe, expect, test, vi } from "vitest";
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
import {
  grantDecisionSectionRuntimeAuthorization,
  revokeAllDecisionSectionRuntimeAuthorizations,
  setDecisionRowWindows,
} from "../../shared/recordCurrentnessRuntime.js";

afterEach(() => {
  resetNegotiationTemplatesToBundled();
  revokeAllDecisionSectionRuntimeAuthorizations();
});

const TEST_RUNTIME_AUTHORIZATION = Object.freeze({
  releaseId: "test-runtime-release",
  payloadValueHash: "a".repeat(64),
  expiresAt: "2099-01-01T00:00:00.000Z",
});

function authorizeDecisionSection(payloadKey) {
  expect(grantDecisionSectionRuntimeAuthorization({
    ...TEST_RUNTIME_AUTHORIZATION,
    payloadKey,
  })).toBe(true);
}

function activateBundledReferenceTemplates() {
  const templates = getNegotiationTemplatesFromOtaEnvelope(
    getBundledNegotiationTemplatesPayloadEnvelope(),
  );
  expect(injectOTANegotiationTemplates(templates)).toBe(true);
  authorizeDecisionSection("NEGOTIATION_TEMPLATES");
}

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

test("never takes guidance from a malformed envelope", () => {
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

  expect(templates).toEqual([]);
  expect(getNegotiableMerchant("Spotfy")).toBeNull();
});

describe("scripts shipped with the app", () => {
  const at = (day) => vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(`${day}T12:00:00.000Z`) });
  afterEach(() => { setDecisionRowWindows(null); vi.useRealTimers(); });

  test("stay available without a signed section until their own 365-day limit", () => {
    at("2027-07-21");
    expect(getNegotiableMerchant("COMCAST CABLE TRL...")?.merchant).toBe("Comcast");
    at("2027-07-23");
    expect(getActiveNegotiableMerchants()).toEqual([]);
  });

  test("can be switched off or shortened by the signed catalog, never extended", () => {
    at("2026-12-24");
    for (const [days, available] of [[0, false], [30, false], [365, true]]) {
      setDecisionRowWindows({ NEGOTIATION_TEMPLATES: days });
      expect(getActiveNegotiableMerchants().length > 0, `${days} days`).toBe(available);
    }
    at("2027-07-23");
    setDecisionRowWindows({ NEGOTIATION_TEMPLATES: 9999 });
    expect(getActiveNegotiableMerchants()).toEqual([]);
  });
});

test("getNegotiableMerchant returns correct tactic for exact matches", () => {
  activateBundledReferenceTemplates();
  const result = getNegotiableMerchant("Sirius XM");
  expect(result).not.toBeNull();
  expect(result.merchant).toBe("Sirius XM");
  expect(result.tactic).toContain("$5/mo");
});

test("getNegotiableMerchant uses lowercase substring checking effectively", () => {
  activateBundledReferenceTemplates();
  const result1 = getNegotiableMerchant("AT&T Internet 1000");
  expect(result1).not.toBeNull();
  expect(result1.merchant).toBe("AT&T");

  const result2 = getNegotiableMerchant("COMCAST CABLE TRL...");
  expect(result2).not.toBeNull();
  expect(result2.merchant).toBe("Comcast");
});

test("getNegotiableMerchant correctly identifies expanded merchants", () => {
  activateBundledReferenceTemplates();
  expect(getNegotiableMerchant("Netflix")).not.toBeNull();
  expect(getNegotiableMerchant("Spotify")).not.toBeNull();
  expect(getNegotiableMerchant("Apple Music")).not.toBeNull();
  expect(getNegotiableMerchant("Amazon Prime")).not.toBeNull();
  expect(getNegotiableMerchant("NordVPN")).not.toBeNull();
  expect(getNegotiableMerchant("HelloFresh")).not.toBeNull();
});

test("getNegotiableMerchant handles extended text with email/extra info", () => {
  activateBundledReferenceTemplates();
  expect(getNegotiableMerchant("Netflix james@gmail.com")).not.toBeNull();
  expect(getNegotiableMerchant("HULU SUBSCRIPTION 03/12")).not.toBeNull();
  expect(getNegotiableMerchant("Payment to Spotify Premium")).not.toBeNull();
  expect(getNegotiableMerchant("COMCAST CABLE SERVICES AUTOPAY")).not.toBeNull();
});

test("getNegotiableMerchant refuses typo-based provider identity guesses", () => {
  activateBundledReferenceTemplates();
  expect(getNegotiableMerchant("Netflx")).toBeNull();
  expect(getNegotiableMerchant("Netflixx")).toBeNull();
  expect(getNegotiableMerchant("Spotfy")).toBeNull();
  expect(getNegotiableMerchant("Comcst")).toBeNull();
});

test("getNegotiableMerchant avoids false positives", () => {
  activateBundledReferenceTemplates();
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
  expect(getNegotiableMerchant("FAKETESTISP autopay")).toBeNull();
  authorizeDecisionSection("NEGOTIATION_TEMPLATES");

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
  expect(getNegotiableMerchant("envelopeisp")).toBeNull();
  authorizeDecisionSection("NEGOTIATION_TEMPLATES");
  expect(getNegotiableMerchant("envelopeisp")).not.toBeNull();
});

test("injectOTANegotiationTemplates rejects malformed payloads and changes nothing", () => {
  expect(injectOTANegotiationTemplates(null)).toBe(false);
  expect(injectOTANegotiationTemplates([])).toBe(false);
  expect(injectOTANegotiationTemplates([{ merchant: "", aliases: [] }])).toBe(false);
  expect(getActiveNegotiableMerchants().every(({ merchant }) => merchant)).toBe(true);
});

test("resetNegotiationTemplatesToBundled clears runtime negotiation guidance", () => {
  injectOTANegotiationTemplates([
    { merchant: "Temp ISP", type: "internet", aliases: ["tempisp"], tactic: "Negotiate." },
  ]);
  authorizeDecisionSection("NEGOTIATION_TEMPLATES");
  expect(getNegotiableMerchant("tempisp")).not.toBeNull();
  resetNegotiationTemplatesToBundled();
  expect(getNegotiableMerchant("tempisp")).toBeNull();
  expect(getNegotiableMerchant("Netflix")).toBeNull();
});
