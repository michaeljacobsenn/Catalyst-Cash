// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SecurityBootstrapGate from "./SecurityBootstrapGate";

describe("SecurityBootstrapGate", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("does not expose a bypass action when secure policy verification is blocked", () => {
    const onRetry = vi.fn();
    act(() => {
      root.render(
        <SecurityBootstrapGate
          status="blocked"
          message="Secure storage could not be verified."
          onRetry={onRetry}
        />,
      );
    });

    expect(host.textContent).toContain("Your data is still locked");
    expect(host.textContent).toContain("Secure storage could not be verified.");
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe("Retry secure check");
    act(() => buttons[0]?.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
