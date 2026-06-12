import { describe, expect, it } from "vitest";

import { T } from "../../constants.js";
import { eyebrowStyle, getCardAccent, iconTileStyle, modernFrameStyle } from "./styles.js";

describe("card wizard style helpers", () => {
  it("returns the existing frame, icon tile, and eyebrow styles", () => {
    expect(modernFrameStyle()).toEqual({ padding: "16px" });
    expect(modernFrameStyle({ padding: 12 })).toEqual({ padding: 12 });
    expect(iconTileStyle("#123", 40)).toMatchObject({ width: 40, height: 40, color: "#123" });
    expect(eyebrowStyle()).toMatchObject({ fontSize: 10, fontWeight: 850, fontFamily: T.font.mono });
  });

  it("maps card issuers to stable accents", () => {
    expect(getCardAccent({ institution: "Chase", name: "Freedom" })).toBe("#6D8ED9");
    expect(getCardAccent({ institution: "Capital One", name: "Savor" })).toBe("#E87284");
    expect(getCardAccent({ institution: "Local Bank", name: "Cash Card" })).toBe(T.accent.primary);
  });
});
