import { describe, expect, it } from "vitest";

import { buildAppConfig } from "./appConfig.js";

describe("Worker app config builder", () => {
  it("publishes baked education defaults with restart apply mode", () => {
    expect(buildAppConfig({}).education).toMatchObject({
      applyMode: "next_app_restart",
      methodTitle: "A weekly loop, not a one-time checklist.",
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
    expect(config.education.guideIntro).toBe("Catalyst turns your setup into a short briefing, gives you a few concrete moves, then carries what changed into the next week.");
  });
});
