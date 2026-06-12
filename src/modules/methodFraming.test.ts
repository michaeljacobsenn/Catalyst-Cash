import { afterEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();

globalThis.localStorage = {
  getItem(key: string) {
    return storage.has(key) ? storage.get(key) || null : null;
  },
  setItem(key: string, value: string) {
    storage.set(key, String(value));
  },
  removeItem(key: string) {
    storage.delete(key);
  },
  clear() {
    storage.clear();
  },
} as Storage;

afterEach(() => {
  storage.clear();
  vi.resetModules();
});

describe("method framing education copy", () => {
  it("returns baked copy with stable method metadata by default", async () => {
    const { CATALYST_METHOD_STEPS, getEducationCopy } = await import("./methodFraming.js");

    expect(getEducationCopy().methodSteps).toEqual(CATALYST_METHOD_STEPS);
    expect(getEducationCopy().methodSteps.map((step) => step.id)).toEqual(["brief", "act", "repeat"]);
    expect(getEducationCopy().methodSteps.map((step) => step.glyph)).toEqual(["📋", "🎯", "🔁"]);
  });

  it("overrides strings without changing step ids or glyphs", async () => {
    const { applyAppConfig } = await import("./appConfig.js");
    const { getEducationCopy } = await import("./methodFraming.js");

    applyAppConfig({
      schemaVersion: 2,
      education: {
        methodTitle: "Remote title",
        guideIntro: "Remote intro",
        methodSteps: [
          { title: "One", body: "First" },
          { title: "Two", body: "Second" },
          { title: "Three", body: "Third" },
        ],
      },
    });

    expect(getEducationCopy()).toMatchObject({
      methodTitle: "Remote title",
      guideIntro: "Remote intro",
      methodSteps: [
        { id: "brief", glyph: "📋", title: "One", body: "First" },
        { id: "act", glyph: "🎯", title: "Two", body: "Second" },
        { id: "repeat", glyph: "🔁", title: "Three", body: "Third" },
      ],
    });
  });
});
