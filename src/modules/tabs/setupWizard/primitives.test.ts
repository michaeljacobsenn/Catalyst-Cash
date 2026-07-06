import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { displayNumberValue } from "./primitives.js";

const primitivesSource = readFileSync(new URL("./primitives.tsx", import.meta.url), "utf8");

function exportBlock(name: string, nextName: string): string {
  const start = primitivesSource.indexOf(`export const ${name}`);
  const end = primitivesSource.indexOf(`export const ${nextName}`);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return primitivesSource.slice(start, end);
}

describe("setup wizard flat primitives", () => {
  it("keeps section, callout, choice, and top bar surfaces flat", () => {
    const blocks = [
      exportBlock("WizardTopBar", "WizardContent"),
      exportBlock("WizardSection", "WizardPageLead"),
      exportBlock("WizardCallout", "WizardActionRow"),
      exportBlock("WizardChoiceTile", "NavRow"),
    ].join("\n");

    expect(blocks).not.toContain("linear-gradient");
    expect(blocks).not.toContain("T.shadow");
    expect(blocks).not.toContain("boxShadow");
    expect(blocks).not.toContain("T.bg.card");
    expect(blocks).not.toContain("T.bg.elevated");
    expect(blocks).toContain('background: "transparent"');
    expect(blocks).toContain("borderTop");
    expect(blocks).toContain("borderBottom");
  });

  it("owns the wizard spacing rhythm and responsive field layouts", () => {
    expect(primitivesSource).toContain("export const WIZ_SPACE");
    expect(primitivesSource).toContain("fieldGap: 14");
    expect(primitivesSource).toContain("labelGap: 6");
    expect(primitivesSource).toContain("hintGap: 6");
    expect(primitivesSource).toContain("sectionGap: 24");
    expect(primitivesSource).toContain("groupGap: 10");
    expect(primitivesSource).toContain("export const WizFieldStack");
    expect(primitivesSource).toContain("export const WizFieldRow");
    expect(primitivesSource).toContain("wiz-field-row-${columns}");
  });

  it("renders field hints after controls and supports input affixes", () => {
    const fieldBlock = exportBlock("WizField", "WizInput");
    const inputBlock = exportBlock("WizInput", "WizSelect");

    expect(fieldBlock.indexOf("{children}")).toBeLessThan(fieldBlock.indexOf("{hint ?"));
    expect(fieldBlock).toContain("margin: 0");
    expect(fieldBlock).not.toContain('marginTop: "auto"');
    expect(inputBlock).toContain("prefix?: ReactNode");
    expect(inputBlock).toContain("suffix?: ReactNode");
    expect(inputBlock).toContain('position: "absolute"');
  });

  it("gives disclosure actions a dashed variant", () => {
    const choiceBlock = exportBlock("WizardChoiceTile", "NavRow");
    expect(choiceBlock).toContain('variant?: "selection" | "action"');
    expect(choiceBlock).toContain('isAction ? "dashed" : "solid"');
    expect(choiceBlock).toContain('isAction ? "12px 14px"');
  });

  it("hides hydrated zero defaults without changing non-zero values", () => {
    expect(displayNumberValue(0)).toBe("");
    expect(displayNumberValue("0")).toBe("");
    expect(displayNumberValue(2400)).toBe(2400);
    expect(displayNumberValue("8.5")).toBe("8.5");
  });
});
