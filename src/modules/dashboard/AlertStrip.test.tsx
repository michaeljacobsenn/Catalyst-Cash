// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AlertStrip from "./AlertStrip.js";

const alerts = [
  { title: "Net worth", text: "Improved", color: "#22c55e" },
  { title: "Debt", text: "Needs attention", color: "#ef4444" },
  { title: "Savings", text: "On pace", color: "#3b82f6" },
  { title: "Investing", text: "Protected", color: "#a855f7" },
];

describe("AlertStrip", () => {
  it("reveals secondary signals only when requested", () => {
    render(<AlertStrip alerts={alerts} />);

    expect(screen.getByText("Net Worth")).toBeTruthy();
    expect(screen.queryByText("Investing")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show 1 more" }));
    expect(screen.getByText("Investing")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show fewer signals" }));
    expect(screen.queryByText("Investing")).toBeNull();
  });
});
