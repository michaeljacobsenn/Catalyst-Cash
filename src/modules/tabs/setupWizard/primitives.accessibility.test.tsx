/* @vitest-environment jsdom */

import { readFileSync } from "node:fs";
import path from "node:path";
import { getByRole } from "@testing-library/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WizardContent, WizardPageHeader, WizardShell } from "./layout.js";
import { WizardActions, WizBtn, WizField, WizInput, WizSelect, WizToggle } from "./primitives.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const layoutCss = readFileSync(path.resolve(process.cwd(), "src/modules/tabs/setupWizard/layout.css"), "utf8");

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

function render(element: React.ReactNode): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
  return container;
}

function describedText(control: Element): string[] {
  return String(control.getAttribute("aria-describedby") || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent || "");
}

describe("setup wizard primitive accessibility", () => {
  it("uses the visible field label instead of a numeric placeholder and merges descriptions", () => {
    const view = render(
      <>
        <WizField label="Typical paycheck" hint="Net take-home for a normal paycheck.">
          <WizInput
            value=""
            onChange={vi.fn()}
            placeholder="2400"
            aria-describedby="currency-help"
          />
        </WizField>
        <div id="currency-help">Amounts use US dollars.</div>
      </>
    );

    const input = getByRole(view, "textbox", { name: "Typical paycheck" });
    expect(input.getAttribute("aria-label")).toBeNull();
    expect(describedText(input)).toEqual([
      "Net take-home for a normal paycheck.",
      "Amounts use US dollars.",
    ]);
  });

  it("labels and describes native and searchable selects from WizField", () => {
    const manyOptions = Array.from({ length: 9 }, (_, index) => ({
      value: `currency-${index}`,
      label: `Currency ${index + 1}`,
    }));
    const view = render(
      <>
        <WizField label="Pay frequency" hint="Choose how often income arrives.">
          <WizSelect value="weekly" onChange={vi.fn()} options={["weekly", "monthly"]} />
        </WizField>
        <WizField label="Currency" hint="Used to format every amount.">
          <WizSelect value="currency-0" onChange={vi.fn()} options={manyOptions} />
        </WizField>
      </>
    );

    const nativeSelect = getByRole(view, "combobox", { name: "Pay frequency" });
    expect(describedText(nativeSelect)).toEqual(["Choose how often income arrives."]);

    const largeNativeSelect = getByRole(view, "combobox", { name: "Currency" });
    expect(largeNativeSelect.classList.contains("searchable-select-trigger")).toBe(true);
    expect(largeNativeSelect.classList.contains("wiz-input")).toBe(true);
    expect((largeNativeSelect as HTMLElement).dataset.nativeSelect).toBe("true");
    expect(describedText(largeNativeSelect)).toEqual(["Used to format every amount."]);
  });

  it("lets an explicit accessible name override the generated field label", () => {
    const view = render(
      <WizField label="Auto-lock after" hint="Time before the app locks.">
        <WizSelect
          aria-label="Auto-lock timeout"
          value="60"
          onChange={vi.fn()}
          options={[{ value: "60", label: "1 minute" }]}
        />
      </WizField>
    );

    const select = getByRole(view, "combobox", { name: "Auto-lock timeout" });
    expect(select.getAttribute("aria-labelledby")).toBeNull();
    expect(describedText(select)).toEqual(["Time before the app locks."]);
  });

  it("gives switches and skip actions 44px targets with an accessible label", () => {
    const view = render(
      <>
        <WizToggle
          label="Enable PIN lock"
          sub="Require a PIN to open the app."
          checked={false}
          onChange={vi.fn()}
        />
        <WizBtn variant="skip">Skip</WizBtn>
      </>
    );

    const toggle = getByRole(view, "switch", { name: "Enable PIN lock" });
    expect((toggle as HTMLElement).style.minHeight).toBe("44px");
    expect(describedText(toggle)).toEqual(["Require a PIN to open the app."]);
    expect((getByRole(view, "button", { name: "Skip" }) as HTMLElement).style.minHeight).toBe("44px");
  });

  it("uses a full-strength three-pixel keyboard focus outline inside the wizard", () => {
    render(
      <WizardShell>
        <WizBtn>Continue</WizBtn>
      </WizardShell>
    );

    expect(layoutCss).toContain("outline: 3px solid");
    expect(layoutCss).toContain("outline-offset: 2px");
    expect(layoutCss).not.toContain("outline: none");
  });

  it("moves programmatic focus to the page title when the wizard page changes", () => {
    const view = render(
      <WizardPageHeader
        title="Your Focus"
        currentStep={1}
        totalSteps={5}
      />
    );

    const heading = getByRole(view, "heading", { name: "Your Focus" });
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(heading);
  });

  it("portals a fixed, named action dock and reserves content clearance", () => {
    const view = render(
      <WizardShell>
        <WizardContent>
          <div>Setup fields</div>
          <WizardActions
            onBack={vi.fn()}
            onSecondary={vi.fn()}
            secondaryLabel="Continue Free"
            onNext={vi.fn()}
            nextLabel="Continue"
          />
        </WizardContent>
      </WizardShell>
    );

    const dock = getByRole(document.body, "navigation", { name: "Setup navigation" }) as HTMLElement;
    const dockInner = dock.querySelector<HTMLElement>(".wizard-action-dock-inner");
    const content = view.querySelector<HTMLElement>(".wizard-content");

    expect(dock.style.position).toBe("fixed");
    expect(dock.style.bottom).toBe("var(--cc-keyboard-overlap, 0px)");
    expect(dockInner?.style.maxWidth).toBe("860px");
    expect(content?.classList.contains("wizard-content")).toBe(true);
    expect(getByRole(dock, "button", { name: "Continue Free" })).toBeTruthy();
    expect(getByRole(dock, "button", { name: "Continue" })).toBeTruthy();
  });
});
