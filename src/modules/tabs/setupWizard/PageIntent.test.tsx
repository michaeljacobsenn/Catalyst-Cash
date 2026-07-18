/* @vitest-environment jsdom */

import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageIntent } from "./PageIntent.js";

afterEach(cleanup);

describe("PageIntent setup coverage", () => {
  it("defaults all setup sections on and keeps the control above the goals", () => {
    const onChange = vi.fn();
    render(<PageIntent profile={null} onChange={onChange} onNext={vi.fn()} onBack={vi.fn()} />);

    const includeAll = screen.getByRole("button", { name: /^Include All Setup Sections/ });
    const firstGoal = screen.getByRole("checkbox", { name: "Stop the Paycheck Cycle" });
    expect(includeAll.getAttribute("aria-pressed")).toBe("true");
    expect(includeAll.compareDocumentPosition(firstGoal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "Get Out of Debt" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      intents: ["escape_debt"],
      allModules: true,
    }));
  });

  it("persists the default coverage when the user continues without choosing a goal", () => {
    const onChange = vi.fn();
    const onNext = vi.fn();
    render(<PageIntent profile={null} onChange={onChange} onNext={onNext} onBack={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Shape My Setup" }));

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      intents: [],
      allModules: true,
    }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});
