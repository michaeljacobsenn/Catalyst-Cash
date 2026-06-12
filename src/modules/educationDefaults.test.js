import { describe, expect, it } from "vitest";

import { DEFAULT_EDUCATION_CONFIG, sanitizeEducationConfig } from "./educationDefaults.js";

describe("education OTA sanitizer", () => {
  it("keeps the baked structure when no override exists", () => {
    expect(sanitizeEducationConfig(null)).toEqual(DEFAULT_EDUCATION_CONFIG);
    expect(sanitizeEducationConfig({ methodSteps: [{ title: "Remote" }] }).methodSteps).toHaveLength(3);
  });

  it("rejects financial claims per string while keeping safe sibling copy", () => {
    const config = sanitizeEducationConfig({
      methodTitle: "Guaranteed result",
      methodSteps: [
        { title: "Safe title", body: "$5/month plan" },
        { title: "10% better", body: "Safe body" },
      ],
      tips: {
        safe: "Review this first.",
        claim: "Guaranteed 20% change.",
      },
    });

    expect(config.methodTitle).toBe(DEFAULT_EDUCATION_CONFIG.methodTitle);
    expect(config.methodSteps[0]).toEqual({ title: "Safe title", body: DEFAULT_EDUCATION_CONFIG.methodSteps[0].body });
    expect(config.methodSteps[1]).toEqual({ title: DEFAULT_EDUCATION_CONFIG.methodSteps[1].title, body: "Safe body" });
    expect(config.tips).toEqual({ safe: "Review this first." });
  });

  it("clamps text and caps tips", () => {
    const tips = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [`tip${index}`, "x".repeat(200)]));
    const config = sanitizeEducationConfig({
      guideIntro: "y".repeat(400),
      tips,
    });

    expect(config.guideIntro).toHaveLength(220);
    expect(Object.keys(config.tips)).toHaveLength(12);
    expect(config.tips.tip0).toHaveLength(160);
  });
});
