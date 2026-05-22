import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
});
