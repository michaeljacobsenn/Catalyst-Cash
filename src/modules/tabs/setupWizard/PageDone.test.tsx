/* @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageDone } from "./PageDone.js";

afterEach(cleanup);

describe("PageDone next action", () => {
  it("shows a focused setup-complete dialog with an animated checkmark", () => {
    render(<PageDone onFinish={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: "Setup Complete" })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Setup Complete" })).not.toBeNull();
    expect(document.querySelector('[data-setup-complete-checkmark="true"]')).not.toBeNull();
    expect(screen.getByText("Your starting point is saved and editable. Nothing has been audited yet.")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Run First Audit" })).not.toBeNull();
  });

  it("orders the primary audit action before Dashboard", () => {
    render(<PageDone onFinish={vi.fn()} onDashboard={vi.fn()} />);

    const actions = screen.getAllByRole("button");
    expect(actions.map((button) => button.textContent)).toEqual(["Run First Audit", "Dashboard"]);
  });

  it("disables the final action while setup is being saved", () => {
    render(<PageDone onFinish={vi.fn()} onDashboard={vi.fn()} saving />);

    expect(screen.getByRole("button", { name: "Saving Setup…" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Dashboard" }).hasAttribute("disabled")).toBe(true);
  });

  it("keeps dashboard available without competing with the first-audit action", () => {
    const onFinish = vi.fn();
    const onDashboard = vi.fn();
    render(<PageDone onFinish={onFinish} onDashboard={onDashboard} />);

    fireEvent.click(screen.getByRole("button", { name: "Run First Audit" }));
    fireEvent.click(screen.getByRole("button", { name: "Dashboard" }));

    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onDashboard).toHaveBeenCalledTimes(1);
  });

  it("traps keyboard focus inside the completion dialog", () => {
    render(<PageDone onFinish={vi.fn()} onDashboard={vi.fn()} />);

    const firstAction = screen.getByRole("button", { name: "Run First Audit" });
    const lastAction = screen.getByRole("button", { name: "Dashboard" });
    lastAction.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(firstAction);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastAction);
  });

  it("keeps founder and deferred-trial copy out of the completion handoff", () => {
    render(<PageDone onFinish={vi.fn()} trialDeferred />);

    expect(screen.queryByText(/Michael, Founder/)).toBeNull();
    expect(screen.queryByText(/free Pro week/i)).toBeNull();
    expect(screen.queryByText("You Built This")).toBeNull();
    expect(screen.queryByText("Optional Improvement")).toBeNull();
  });
});
