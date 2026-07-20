/* @vitest-environment jsdom */

import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { T } from "../constants.js";
import { SubscriptionRow } from "./SubscriptionRow";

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

describe("SubscriptionRow", () => {
  it("renders required subscription fields with canonical display casing", () => {
    render(
      <SubscriptionRow
        merchantName="NFLX*SUBSCRIPTION"
        amount={19}
        cadence="Monthly"
        nextRenewalDate="June 14"
        paymentMethod="Prime Visa"
        stackName="Apple stack"
        onEdit={vi.fn()}
      />
    );

    expect(container?.textContent).toContain("Netflix");
    expect(container?.textContent).toContain("$19.00");
    expect(container?.textContent).toContain("Monthly");
    expect(container?.textContent).toContain("June 14");
    expect(container?.textContent).toContain("Prime Visa");
    expect(container?.textContent).toContain("Apple stack");
  });

  it("supports institution branding and a Vault-owned edit label", () => {
    render(
      <SubscriptionRow
        merchantName="Chase Sapphire Preferred Annual Fee"
        amount={95}
        cadence="Yearly"
        nextRenewalDate="Due date needed"
        visualIdentifier="Chase"
        visualKind="institution"
        visualFallback="Chase"
        overflowLabels={{ edit: "Edit Card in Vault" }}
        onEdit={vi.fn()}
      />
    );

    expect(container?.querySelector("[data-brand-kind='institution'][data-brand-identifier='chase']")).toBeTruthy();
    const more = container?.querySelector('button[aria-label="Subscription options for Chase Sapphire Preferred Annual Fee"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.textContent).toContain("Edit Card in Vault");
  });

  it("makes merchant and amount the most prominent row text", () => {
    render(<SubscriptionRow merchantName="Apple Inc" amount={9.99} cadence="Monthly" nextRenewalDate="June 1" paymentMethod="Apple Card" onEdit={vi.fn()} />);

    const row = container?.querySelector("[data-variant='default']");
    const prominentNodes = Array.from(row?.querySelectorAll("div") || []).filter((node) => Number((node as HTMLElement).style.fontWeight) >= 900);
    expect(prominentNodes.some((node) => node.textContent === "Apple")).toBe(true);
    expect(prominentNodes.some((node) => node.textContent === "$9.99")).toBe(true);
  });

  it("does not render a Standalone tag when no stack is provided", () => {
    render(<SubscriptionRow merchantName="Netflix Inc" amount={19} cadence="Monthly" nextRenewalDate="June 14" onEdit={vi.fn()} />);

    expect(container?.textContent).not.toContain("Standalone");
  });

  it("fires primary row actions", () => {
    const onEdit = vi.fn();
    const onSwitchCard = vi.fn();
    render(<SubscriptionRow merchantName="Apple Inc" amount="$9.99" cadence="Monthly" nextRenewalDate="June 1" onEdit={onEdit} onSwitchCard={onSwitchCard} />);

    const switchCard = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("Switch card"));
    const more = container?.querySelector('button[aria-label="Subscription options for Apple"]');

    act(() => {
      switchCard?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const edit = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((item) => item.textContent === "Edit");
    act(() => {
      edit?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onSwitchCard).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it("opens overflow menu and fires menu callbacks", () => {
    const onSkip = vi.fn();
    const onManage = vi.fn();
    const onPause = vi.fn();
    const onChangeStack = vi.fn();
    const onLinkLedger = vi.fn();
    const onCancel = vi.fn();
    const onDelete = vi.fn();
    render(
      <SubscriptionRow
        merchantName="Spotify USA"
        amount={12}
        cadence="Monthly"
        nextRenewalDate="June 3"
        onEdit={vi.fn()}
        onSkip={onSkip}
        onManage={onManage}
        onPause={onPause}
        onChangeStack={onChangeStack}
        onLinkLedger={onLinkLedger}
        onCancel={onCancel}
        onDelete={onDelete}
      />
    );

    const more = container?.querySelector('button[aria-label="Subscription options for Spotify"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(more?.getAttribute("aria-expanded")).toBe("true");
    expect(container?.querySelector('[role="menu"]')).toBeTruthy();
    expect(Array.from(container?.querySelectorAll('[role="menuitem"]') || []).map((item) => item.textContent)).toEqual([
      "Edit",
      "Change Stack",
      "Link to Ledger",
      "Pause",
      "Skip Renewal",
      "Manage",
      "Cancel",
      "Delete",
    ]);

    const linkLedger = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((item) => item.textContent === "Link to Ledger");
    act(() => {
      linkLedger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onLinkLedger).toHaveBeenCalledTimes(1);

    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const skip = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((item) => item.textContent === "Skip Renewal");
    act(() => {
      skip?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(container?.querySelector('[role="menu"]')).toBeNull();

    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const del = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((item) => item.textContent === "Delete");
    act(() => {
      del?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("lifts the row above sibling rows while the overflow menu is open", () => {
    // Regression: every non-flat FinancialRow creates its own stacking context
    // (translateY transform), so without elevating the open row the menu paints
    // UNDER later list rows (device QA: renewals "..." menu behind next price).
    render(
      <SubscriptionRow
        merchantName="Spotify USA"
        amount={12}
        cadence="Monthly"
        nextRenewalDate="June 3"
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    const row = container?.querySelector('[data-financial-row="true"]') as HTMLElement | null;
    expect(row?.style.zIndex).toBe("auto");

    const more = container?.querySelector('button[aria-label="Subscription options for Spotify"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.querySelector('[role="menu"]')).toBeTruthy();
    expect(row?.style.zIndex).toBe(String(T.zIndex.dropdown));
  });

  it("accepts configurable overflow labels and closes the menu with Escape", () => {
    render(
      <SubscriptionRow
        merchantName="Netflix Inc"
        amount={19}
        cadence="Monthly"
        nextRenewalDate="June 14"
        onEdit={vi.fn()}
        onManage={vi.fn()}
        onCancel={vi.fn()}
        overflowLabels={{ manage: "Manage subscription", cancel: "Cancel subscription" }}
      />
    );

    const more = container?.querySelector('button[aria-label="Subscription options for Netflix"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container?.textContent).toContain("Manage subscription");
    expect(container?.textContent).toContain("Cancel subscription");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container?.querySelector('[role="menu"]')).toBeNull();
  });

  it("closes the overflow menu when clicking outside while trigger still toggles", () => {
    render(
      <div>
        <SubscriptionRow
          merchantName="Netflix Inc"
          amount={19}
          cadence="Monthly"
          nextRenewalDate="June 14"
          onEdit={vi.fn()}
          onManage={vi.fn()}
        />
        <button type="button">Outside target</button>
      </div>
    );

    const more = container?.querySelector('button[aria-label="Subscription options for Netflix"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelector('[role="menu"]')).toBeTruthy();

    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelector('[role="menu"]')).toBeNull();

    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelector('[role="menu"]')).toBeTruthy();

    act(() => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(container?.querySelector('[role="menu"]')).toBeNull();
  });

  it("exposes the editCard action in the overflow menu when onEditCard is provided", () => {
    const onEditCard = vi.fn();
    render(
      <SubscriptionRow
        merchantName="Apple"
        amount={46.07}
        cadence="3 subscriptions"
        nextRenewalDate="June 22"
        showEditAction={false}
        onEdit={vi.fn()}
        onAddToStack={vi.fn()}
        onEditCard={onEditCard}
        overflowLabels={{ addToStack: "Add bill", editCard: "Edit associated card" }}
      />
    );

    const more = container?.querySelector('button[aria-label="Subscription options for Apple"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(Array.from(container?.querySelectorAll('[role="menuitem"]') || []).map((item) => item.textContent)).toEqual([
      "Add bill",
      "Edit associated card",
    ]);

    const editCard = Array.from(container?.querySelectorAll('[role="menuitem"]') || []).find((item) => item.textContent === "Edit associated card");
    act(() => {
      editCard?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onEditCard).toHaveBeenCalledTimes(1);
  });

  it("dismisses an open overflow menu when the expanded state changes", () => {
    const element = (expanded: boolean) => (
      <SubscriptionRow
        merchantName="Apple"
        amount={46.07}
        cadence="3 subscriptions"
        nextRenewalDate="June 22"
        collapsible
        expanded={expanded}
        onToggleExpanded={vi.fn()}
        showEditAction={false}
        onEdit={vi.fn()}
        onAddToStack={vi.fn()}
        overflowLabels={{ addToStack: "Add bill" }}
      />
    );
    render(element(false));

    const more = container?.querySelector('button[aria-label="Subscription options for Apple"]');
    act(() => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container?.querySelector('[role="menu"]')).toBeTruthy();

    // Expanding the stack must close the menu, and it must stay closed on collapse.
    act(() => {
      root?.render(element(true));
    });
    expect(container?.querySelector('[role="menu"]')).toBeNull();

    act(() => {
      root?.render(element(false));
    });
    expect(container?.querySelector('[role="menu"]')).toBeNull();
  });

  it("renders a visible collapse toggle and lets the row body toggle stack expansion", () => {
    const onToggleExpanded = vi.fn();
    render(
      <SubscriptionRow
        merchantName="Apple"
        amount={13.98}
        cadence="2 children"
        nextRenewalDate=""
        scheduleText="Next: Apple Music on 06-01-2026"
        stackName="2 subscriptions"
        collapsible
        expanded={false}
        onToggleExpanded={onToggleExpanded}
        showEditAction={false}
        onEdit={vi.fn()}
      />
    );

    const toggle = container?.querySelector('button[aria-label="Expand Apple stack"]');
    expect(toggle).toBeTruthy();
    expect(container?.querySelector('button[aria-label="Edit Apple"]')).toBeNull();
    expect(container?.textContent).toContain("Next: Apple Music on 06-01-2026");

    act(() => {
      toggle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onToggleExpanded).toHaveBeenCalledTimes(1);

    const row = container?.querySelector("[data-variant='default']");
    act(() => {
      row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onToggleExpanded).toHaveBeenCalledTimes(2);
  });

  it("renders the child variant with the shared row geometry and accessible actions", () => {
    render(
      <SubscriptionRow
        variant="child"
        merchantName="Apple Music"
        amount={10.99}
        cadence="Monthly"
        nextRenewalDate="June 1"
        signal={{ severity: "info", title: "Stack child" }}
        onEdit={vi.fn()}
        onSkip={vi.fn()}
      />
    );

    const row = container?.querySelector("[data-variant='child']") as HTMLElement | null;
    expect(row).toBeTruthy();
    expect(row?.style.marginLeft).toBe(`${T.spacing.lg}px`);
    expect(row?.style.borderStyle).toBe("solid");
    expect(row?.style.borderRadius).toBe(`${T.radius.md}px`);
    expect(container?.textContent).toContain("Stack child");
    expect(container?.querySelector('button[aria-label^="Edit Apple"]')).toBeNull();
    expect(container?.querySelector('button[aria-label^="Subscription options for Apple"]')).toBeTruthy();
  });

  it("preserves clean stack child display names while normalizing billing descriptors", () => {
    render(
      <div>
        <SubscriptionRow variant="child" merchantName="Apple Music" amount={10.99} cadence="Monthly" nextRenewalDate="June 1" onEdit={vi.fn()} />
        <SubscriptionRow variant="child" merchantName="iCloud+" amount={2.99} cadence="Monthly" nextRenewalDate="June 2" onEdit={vi.fn()} />
        <SubscriptionRow merchantName="NFLX*SUBSCRIPTION" amount={19} cadence="Monthly" nextRenewalDate="June 14" onEdit={vi.fn()} />
      </div>
    );

    expect(container?.textContent).toContain("Apple Music");
    expect(container?.textContent).toContain("iCloud+");
    expect(container?.textContent).toContain("Netflix");
    expect(container?.textContent).not.toContain("Applemusic");
  });

  it("renders inline signals and accessible icon-only buttons", () => {
    render(
      <SubscriptionRow
        merchantName="AMZN*PRIME"
        amount={14.99}
        cadence="Monthly"
        nextRenewalDate="June 8"
        signal={{ severity: "warning", title: "Price up 26%", description: "Review renewal" }}
        onEdit={vi.fn()}
        onManage={vi.fn()}
      />
    );

    expect(container?.querySelector("[data-compact='true']")).toBeTruthy();
    expect(container?.textContent).toContain("Price up 26%");
    for (const button of Array.from(container?.querySelectorAll("button") || [])) {
      if (button.getAttribute("data-variant") === "icon") {
        expect(button.getAttribute("aria-label")).toBeTruthy();
      }
    }
  });

  it("renders recommendation reasoning and best-card callouts with opportunity styling", () => {
    render(
      <SubscriptionRow
        merchantName="Internet"
        amount={68}
        cadence="Monthly"
        nextRenewalDate="June 9"
        paymentMethod="Checking"
        recommendationReasoning="Switch to Freedom to earn 1.5x on utilities."
        recommendationTone="success"
        bestCardCallout="Best card +$0.61"
        onEdit={vi.fn()}
      />
    );

    expect(container?.textContent).toContain("Switch to Freedom");
    expect(container?.textContent).toContain("Best card +$0.61");
    expect(container?.querySelector("[data-subscription-row-recommendation='true']")).toBeTruthy();
    expect(container?.querySelector("[data-recommendation-tone='success']")).toBeTruthy();
  });

  it("renders all row variants", () => {
    render(
      <div>
        {(["default", "expanded", "edit-mode", "child"] as const).map((variant) => (
          <SubscriptionRow key={variant} variant={variant} merchantName="Apple Inc" amount={9.99} cadence="Monthly" nextRenewalDate="June 1" onEdit={vi.fn()} />
        ))}
      </div>
    );

    for (const variant of ["default", "expanded", "edit-mode"] as const) {
      expect(container?.querySelector(`[data-variant="${variant}"]`)).toBeTruthy();
    }
  });

  it("applies row hover and active micro-interactions", () => {
    render(<SubscriptionRow merchantName="Netflix Inc" amount={19} cadence="Monthly" nextRenewalDate="June 14" collapsible expanded={false} onToggleExpanded={vi.fn()} onEdit={vi.fn()} />);
    const row = container?.querySelector("[data-variant='default']") as HTMLElement | null;

    act(() => row?.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    expect(row?.getAttribute("data-hovered")).toBe("true");
    expect(row?.style.transform).toBe("translateY(-1px)");

    act(() => row?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(row?.getAttribute("data-pressed")).toBe("true");
    expect(row?.style.transform).toBe("translateY(1px)");
  });

  it("does not paint an inline focus outline on click/programmatic focus (keyboard-only ring)", () => {
    render(<SubscriptionRow merchantName="Netflix Inc" amount={19} cadence="Monthly" nextRenewalDate="June 14" collapsible expanded={false} onToggleExpanded={vi.fn()} onEdit={vi.fn()} />);
    const row = container?.querySelector("[data-variant='default']") as HTMLElement | null;

    act(() => row?.focus());
    // The focus ring is delegated to the global :focus-visible rule so a mouse
    // click / programmatic focus no longer sets a browser-style inline outline.
    expect(row?.style.outline === "" || row?.style.outline === "none").toBe(true);
  });
});
