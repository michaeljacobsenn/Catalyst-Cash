import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { displayNumberValue } from "./primitives.js";

const primitivesSource = readFileSync(new URL("./primitives.tsx", import.meta.url), "utf8");
const primitivesCss = readFileSync(new URL("./primitives.css", import.meta.url), "utf8");
const basicPrimitivesSource = readFileSync(new URL("./basicPrimitives.tsx", import.meta.url), "utf8");
const layoutSource = readFileSync(new URL("./layout.tsx", import.meta.url), "utf8");
const layoutCss = readFileSync(new URL("./layout.css", import.meta.url), "utf8");
const indexSource = readFileSync(new URL("../../../../index.html", import.meta.url), "utf8");

function exportBlock(source: string, name: string, nextName?: string): string {
  const start = source.indexOf(`export const ${name}`);
  const end = nextName ? source.indexOf(`export const ${nextName}`) : source.length;
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("setup wizard flat primitives", () => {
  it("keeps structural surfaces flat", () => {
    const blocks = [
      exportBlock(layoutSource, "WizardTopBar", "WizardContent"),
      exportBlock(primitivesSource, "WizardSection", "WizardChoiceTile"),
      exportBlock(basicPrimitivesSource, "WizardCallout", "WizardActionRow"),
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
    expect(basicPrimitivesSource).toContain("export const WIZ_SPACE");
    expect(basicPrimitivesSource).toContain("fieldGap: 14");
    expect(basicPrimitivesSource).toContain("labelGap: 6");
    expect(basicPrimitivesSource).toContain("hintGap: 6");
    expect(basicPrimitivesSource).toContain("sectionGap: 24");
    expect(basicPrimitivesSource).toContain("groupGap: 10");
    expect(primitivesSource).toContain("export const WizFieldStack");
    expect(primitivesSource).toContain("export const WizFieldRow");
    expect(primitivesSource).toContain("wiz-field-row-${columns}");
  });

  it("keeps navigation viewport-fixed above safe areas and the software keyboard", () => {
    const contentBlock = exportBlock(layoutSource, "WizardContent");
    const actionsBlock = exportBlock(basicPrimitivesSource, "WizardActions", "WizardPageLead");

    expect(actionsBlock).toContain("createPortal(dock, document.body)");
    expect(actionsBlock).toContain('position: "fixed"');
    expect(actionsBlock).toContain('bottom: "var(--cc-keyboard-overlap, 0px)"');
    expect(actionsBlock).toContain("env(safe-area-inset-bottom, 0px)");
    expect(actionsBlock).toContain("maxWidth: 860");
    expect(contentBlock).toContain("WIZARD_ACTION_DOCK_CLEARANCE");
    expect(contentBlock).toContain("scrollPaddingBottom");
    expect(layoutCss).toContain(".wizard-action-dock-inner");
    expect(layoutCss).toContain("min-width: 112px");
  });

  it("compacts the mobile header without removing progress or save status", () => {
    const headerBlock = exportBlock(layoutSource, "WizardPageHeader", "WizardTopBar");

    expect(layoutCss).toContain("@media (max-width: 480px)");
    expect(layoutCss).toContain(".wizard-header-title");
    expect(layoutCss).toContain("font-size: 24px");
    expect(headerBlock).toContain("<WizardProgress");
    expect(headerBlock).toContain("wizard-header-status-row");
    expect(headerBlock).toContain('aria-live="polite"');
  });

  it("allows browser zoom for onboarding accessibility", () => {
    const viewportMeta = indexSource.match(/<meta name="viewport"[\s\S]*?\/>/)?.[0] || "";
    expect(viewportMeta).toContain("width=device-width");
    expect(viewportMeta).toContain("initial-scale=1.0");
    expect(viewportMeta).not.toContain("maximum-scale");
    expect(viewportMeta).not.toContain("user-scalable=no");
  });

  it("exposes truthful save and within-stage progress status", () => {
    const headerBlock = exportBlock(layoutSource, "WizardPageHeader", "WizardTopBar");
    expect(headerBlock).toContain('aria-live="polite"');
    expect(headerBlock).toContain('role={saveState === "error" ? "alert" : "status"}');
    expect(headerBlock).toContain("Saved on This Device");
    expect(headerBlock).toContain("pathLabel");
  });

  it("renders field hints after controls and supports input affixes", () => {
    const fieldBlock = exportBlock(primitivesSource, "WizField", "WizInput");
    const inputBlock = exportBlock(primitivesSource, "WizInput", "WizSelect");

    expect(fieldBlock.indexOf("{children}")).toBeLessThan(fieldBlock.indexOf("{hint ?"));
    expect(fieldBlock).toContain("margin: 0");
    expect(fieldBlock).not.toContain('marginTop: "auto"');
    expect(inputBlock).toContain("prefix?: ReactNode");
    expect(inputBlock).toContain("suffix?: ReactNode");
    expect(inputBlock).toContain('position: "absolute"');
  });

  it("gives disclosure actions a professional solid style without shadows", () => {
    const choiceBlock = exportBlock(primitivesSource, "WizardChoiceTile", "NavRow");
    expect(choiceBlock).toContain('variant?: "selection" | "action"');
    expect(choiceBlock).toContain('wizard-choice-tile--${isAction ? "action" : "selection"}');
    expect(choiceBlock).toContain("T.bg.card");
    expect(primitivesCss).toContain(".wizard-choice-tile--action");
    expect(primitivesCss).toContain("border: 1px solid");
    expect(primitivesCss).toContain("padding: 11px 14px");
    expect(choiceBlock).not.toContain("boxShadow");
    expect(primitivesCss).not.toMatch(/box-shadow\s*:/);
    expect(primitivesCss).not.toContain("dashed");
  });

  it("hides hydrated zero defaults without changing non-zero values", () => {
    expect(displayNumberValue(0)).toBe("");
    expect(displayNumberValue("0")).toBe("");
    expect(displayNumberValue(2400)).toBe(2400);
    expect(displayNumberValue("8.5")).toBe("8.5");
  });
});
