import { describe, expect, it } from "vitest";

import { buildAppConfig } from "./appConfig.js";

describe("Worker app config builder", () => {
  it("serves punctuation-free dashboard and results value-proof templates", () => {
    expect(buildAppConfig({}).valueProof.copyTemplates).toMatchObject({
      dashboard: "Tracked value identified: {amount}",
      results: "Tracked value identified: {amount}",
      paywall: "Your tracked value: {amount}.",
    });
  });

  it("serves notices from config and none by default", () => {
    expect(buildAppConfig({}).notices).toEqual([]);
    const notice = { id: "delay", title: "Updating", body: "Back soon.", startsAt: "2026-12-24T00:00:00.000Z", endsAt: "2026-12-25T00:00:00.000Z" };
    expect(buildAppConfig({ APP_CONFIG_JSON: JSON.stringify({ notices: [notice, { id: "bad" }] }) }).notices).toEqual([notice]);
  });

  it("includes referralOfferCodes (default off) in the baked flags", () => {
    expect(buildAppConfig({}).flags).toMatchObject({
      valueProof: { enabled: true, killSwitch: false },
      paywallProofLed: { enabled: true, killSwitch: false },
      notificationRules: { enabled: false, killSwitch: false },
      referralOfferCodes: { enabled: false, killSwitch: false },
      freeRewardOfferLimit: { enabled: false, killSwitch: false },
    });
    expect(buildAppConfig({}).notifications.rules.trialValueSummary).toMatchObject({
      enabled: true,
      id: 6109,
      maxPerWeek: 1,
    });
  });

  it("publishes a default-off loyalty expiry rule that deep-links to Rewards", () => {
    expect(buildAppConfig({}).notifications.rules.loyaltyExpiry).toMatchObject({
      enabled: false,
      id: 6108,
      route: "portfolio",
      daysBefore: 30,
    });
  });

  it("lets a remote referralOfferCodes enable survive sanitization", () => {
    const config = buildAppConfig({
      APP_CONFIG_JSON: JSON.stringify({
        flags: {
          referralOfferCodes: { enabled: true, killSwitch: false },
        },
      }),
    });

    expect(config.flags.referralOfferCodes).toEqual({ enabled: true, killSwitch: false });
  });

  it("publishes the default-off Stage 2 reward-offer experiment with a sanitized cutoff", () => {
    const defaults = buildAppConfig({});
    expect(defaults.experiments.freeRewardOfferLimit).toEqual({
      enabled: false,
      rolloutPct: 0,
      salt: "reward-offer-stage2-2026-06-29",
      eligibleAfter: "",
    });

    const configured = buildAppConfig({
      APP_CONFIG_JSON: JSON.stringify({
        flags: { freeRewardOfferLimit: { enabled: true, killSwitch: false } },
        experiments: {
          freeRewardOfferLimit: {
            enabled: true,
            rolloutPct: 50,
            salt: "stage2-live",
            eligibleAfter: "2026-07-15T00:00:00.000Z",
          },
        },
      }),
    });
    expect(configured.flags.freeRewardOfferLimit).toEqual({ enabled: true, killSwitch: false });
    expect(configured.experiments.freeRewardOfferLimit).toEqual({
      enabled: true,
      rolloutPct: 50,
      salt: "stage2-live",
      eligibleAfter: "2026-07-15T00:00:00.000Z",
    });
  });

  it("publishes baked education defaults with restart apply mode", () => {
    expect(buildAppConfig({}).education).toMatchObject({
      applyMode: "next_app_restart",
      methodTitle: "A repeatable loop for finding and keeping value.",
      methodSteps: [
        { title: "Brief" },
        { title: "Act" },
        { title: "Repeat" },
      ],
      tips: {},
    });
  });

  it("sanitizes education overrides without changing shape", () => {
    const config = buildAppConfig({
      APP_CONFIG_JSON: JSON.stringify({
        education: {
          applyMode: "hot",
          methodTitle: "Remote method title",
          guideIntro: "Guaranteed $500 outcome",
          methodSteps: [
            { title: "Remote brief", body: "Use your current setup." },
            { title: "15% better", body: "Safe body survives." },
            { title: "Remote repeat", body: "Bring the result forward." },
            { title: "Extra", body: "Dropped." },
          ],
          tips: {
            dashboard: "Start with the first card.",
            unsafe: "Guaranteed 20% improvement.",
            "bad key!": "Dropped.",
          },
        },
      }),
    });

    expect(config.education).toMatchObject({
      applyMode: "next_app_restart",
      methodTitle: "Remote method title",
      methodSteps: [
        { title: "Remote brief", body: "Use your current setup." },
        { title: "Act", body: "Safe body survives." },
        { title: "Remote repeat", body: "Bring the result forward." },
      ],
      tips: { dashboard: "Start with the first card." },
    });
    expect(config.education.guideIntro).toBe("Catalyst turns the details you choose to add into a private audit, a short list of moves, and a record of what changed.");
  });
});
