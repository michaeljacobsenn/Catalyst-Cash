/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isKeyboardEditableTarget, resolveViewportKeyboardState } from "../../ui.js";
import { WizardContent, WizardPageHeader, WizardShell } from "./layout.js";

const layoutStyles = readFileSync(path.resolve(process.cwd(), "src/modules/tabs/setupWizard/layout.css"), "utf8");

describe("responsive setup shell", () => {
  it("lets the compact header flex within a 320px viewport", () => {
    const view = document.createElement("div");
    view.innerHTML = renderToStaticMarkup(createElement(
      WizardShell,
      null,
      createElement(WizardPageHeader, {
        title: "Your Starting Point",
        subtitle: "Review what Catalyst will use in your first audit.",
        stepLabel: "Stage 4 of 5",
        badge: "Required",
        currentStep: 3,
        totalSteps: 5,
      }),
    ));

    const shellStyles = layoutStyles.match(/\.wizard-shell\s*\{[^}]*\}/s)?.[0] || "";
    const row = view.querySelector<HTMLElement>(".wizard-page-header-row");
    const meta = view.querySelector<HTMLElement>(".wizard-header-meta");
    const responsiveStyles = layoutStyles;

    expect(shellStyles).toContain("max-width: 100vw");
    expect(row?.style.minWidth).toBe("0px");
    expect((row?.firstElementChild as HTMLElement | null)?.getAttribute("style")).toContain("flex:1 1 0");
    expect(meta?.style.maxWidth).toBe("42%");
    expect(responsiveStyles).toMatch(/\.wizard-page-header-row (?:>|&gt;) :first-child/);
    expect(responsiveStyles).toContain("overflow-wrap: anywhere");
    expect(responsiveStyles).toContain("grid-template-columns: minmax(0, 1fr) auto");
    expect(responsiveStyles).toContain("max-width: 92px");
    expect(responsiveStyles).toContain("white-space: nowrap");
    expect(responsiveStyles).not.toContain("overflow: hidden;\n        }");
  });

  it("reserves scrollable clearance for the fixed dock and software keyboard", () => {
    const view = document.createElement("div");
    view.innerHTML = renderToStaticMarkup(createElement(
      WizardShell,
      null,
      createElement(WizardContent, null, createElement("button", null, "Continue")),
    ));

    const content = view.querySelector<HTMLElement>(".wizard-content");
    const contentInner = view.querySelector<HTMLElement>(".wizard-content-inner");
    const responsiveStyles = layoutStyles;

    expect(content?.style.minHeight).toBe("0px");
    expect(content?.style.minWidth).toBe("0px");
    expect(content?.style.overflowY).toBe("auto");
    expect(content?.style.marginBottom).toContain("var(--cc-keyboard-overlap, 0px)");
    expect(content?.style.scrollPaddingBottom).not.toContain("var(--cc-keyboard-overlap, 0px)");
    expect(contentInner?.style.minWidth).toBe("0px");
    expect(responsiveStyles).toContain("scroll-margin-bottom: var(--wizard-action-dock-clearance, 24px)");
  });

  it("resets the height baseline when width changes", () => {
    expect(resolveViewportKeyboardState({
      stableHeight: 844,
      baselineWidth: 390,
      layoutWidth: 844,
      layoutHeight: 390,
      viewportHeight: 390,
      offsetTop: 0,
      editableFocused: false,
    })).toEqual({
      stableHeight: 390,
      baselineWidth: 844,
      keyboardOverlap: 0,
      keyboardOpen: false,
    });
  });

  it("only reports keyboard overlap while an editable control is focused", () => {
    const shared = {
      stableHeight: 844,
      baselineWidth: 390,
      layoutWidth: 390,
      layoutHeight: 844,
      viewportHeight: 500,
      offsetTop: 0,
    };

    expect(resolveViewportKeyboardState({ ...shared, editableFocused: false })).toMatchObject({
      keyboardOverlap: 0,
      keyboardOpen: false,
    });
    expect(resolveViewportKeyboardState({ ...shared, editableFocused: true })).toMatchObject({
      keyboardOverlap: 344,
      keyboardOpen: true,
    });
  });

  it("recognizes text-entry controls without treating toggles as keyboards", () => {
    const textInput = document.createElement("input");
    textInput.type = "text";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    const readOnlyInput = document.createElement("input");
    readOnlyInput.readOnly = true;
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");

    expect(isKeyboardEditableTarget(textInput)).toBe(true);
    expect(isKeyboardEditableTarget(document.createElement("textarea"))).toBe(true);
    expect(isKeyboardEditableTarget(editor)).toBe(true);
    expect(isKeyboardEditableTarget(checkbox)).toBe(false);
    expect(isKeyboardEditableTarget(readOnlyInput)).toBe(false);
  });
});
