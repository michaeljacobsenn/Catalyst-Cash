/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { T } from "../constants.js";
import { Pencil } from "../icons.js";
import { Button, type ButtonSize, type ButtonVariant } from "./Button";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => {
      root?.unmount();
    });
  }
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
});

function render(element: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(element);
  });
}

describe("Button", () => {
  it("renders every variant and size through the shared control contract", () => {
    const variants: ButtonVariant[] = ["primary", "secondary", "tertiary", "destructive", "icon"];
    const sizes: ButtonSize[] = ["small", "medium", "large"];

    render(
      <div>
        {variants.flatMap((variant) =>
          sizes.map((size) => (
            <Button key={`${variant}-${size}`} variant={variant} size={size} aria-label={variant === "icon" ? `${size} icon action` : undefined} icon={variant === "icon" ? <Pencil /> : undefined}>
              {variant === "icon" ? null : `${variant} ${size}`}
            </Button>
          ))
        )}
      </div>
    );

    const buttons = Array.from(container?.querySelectorAll<HTMLButtonElement>("button") || []);
    expect(buttons).toHaveLength(variants.length * sizes.length);
    expect(buttons.every((button) => button.dataset.uiControl === "button")).toBe(true);
    expect(Math.min(...buttons.map((button) => Number.parseFloat(button.style.minHeight)))).toBeGreaterThanOrEqual(44);
    expect(buttons.filter((button) => button.dataset.variant === "icon").every((button) => Boolean(button.getAttribute("aria-label")))).toBe(true);
  });

  it("renders variants with distinct visual treatment", () => {
    render(
      <div>
        <Button variant="primary">Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="tertiary">Tertiary</Button>
        <Button variant="destructive">Delete</Button>
        <Button variant="icon" aria-label="Edit" icon={<Pencil />} />
      </div>
    );

    const [primary, secondary, tertiary, destructive, icon] = Array.from(container?.querySelectorAll("button") || []) as HTMLButtonElement[];
    expect(primary.style.background).toBe("rgb(108, 61, 244)");
    expect(primary.style.background).not.toContain("gradient");
    expect(secondary.style.background).toBe("rgb(17, 24, 39)");
    expect(tertiary.style.background).toBe("transparent");
    expect(destructive.style.color).toBe("rgb(222, 107, 114)");
    expect(icon.style.padding).toBe("0px");
  });

  it("renders each size with the matching button-height token", () => {
    render(
      <div>
        <Button size="small">Small</Button>
        <Button size="medium">Medium</Button>
        <Button size="large">Large</Button>
      </div>
    );

    const [small, medium, large] = Array.from(container?.querySelectorAll("button") || []) as HTMLButtonElement[];
    expect(small.style.minHeight).toBe(`${T.buttonHeight.sm}px`);
    expect(medium.style.minHeight).toBe(`${T.buttonHeight.md}px`);
    expect(large.style.minHeight).toBe(`${T.buttonHeight.lg}px`);
  });

  it("warns when icon buttons are missing aria-label", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(<Button variant="icon" icon={<Pencil />} />);

    const button = container?.querySelector("button");
    expect(button?.getAttribute("data-accessibility-error")).toBe("icon-aria-label-required");
    expect(button?.getAttribute("aria-label")).toBe("Icon button missing aria-label");
    expect(warn).toHaveBeenCalledWith('Button variant="icon" requires an aria-label.');
    warn.mockRestore();
  });

  it("does not fire clicks when disabled", () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Edit
      </Button>
    );

    const button = container?.querySelector("button");
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(button?.hasAttribute("disabled")).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("marks loading state busy, disables the control, and prevents clicks", () => {
    const onClick = vi.fn();
    render(
      <Button loading variant="primary" onClick={onClick}>
        Run Audit
      </Button>
    );

    const button = container?.querySelector("button");
    act(() => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(button?.getAttribute("aria-busy")).toBe("true");
    expect(button?.getAttribute("data-loading")).toBe("true");
    expect(button?.hasAttribute("disabled")).toBe(true);
    expect(button?.querySelector("svg")).toBeTruthy();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("defines hover and active visual states", () => {
    render(<Button variant="secondary">Manage</Button>);

    const button = container?.querySelector("button") as HTMLButtonElement | null;
    expect(button?.style.transform).toBe("translateY(0)");
    act(() => {
      button?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(button?.style.transform).toBe("translateY(-1px)");
    act(() => {
      button?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(button?.style.transform).toBe("translateY(1px)");
  });

  it("removes spatial motion but keeps brief state feedback when reduced motion is preferred", () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
    render(<Button variant="secondary">Manage</Button>);

    const transition = (container?.querySelector("button") as HTMLButtonElement | null)?.style.transition || "";
    expect(transition).not.toContain("transform");
    expect(transition).toContain("background 90ms");
    window.matchMedia = original;
  });

  it("forwards refs to the underlying button", () => {
    const ref = React.createRef<HTMLButtonElement>();
    render(<Button ref={ref}>Manage</Button>);

    expect(ref.current?.tagName).toBe("BUTTON");
    expect(ref.current?.textContent).toContain("Manage");
  });
});
