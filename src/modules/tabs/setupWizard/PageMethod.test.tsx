/* @vitest-environment jsdom */

import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALYST_METHOD_STEPS, CATALYST_METHOD_TITLE } from "../../methodFraming.js";
import { PageMethod } from "./PageMethod.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderPageMethod(props: { onNext?: () => void; onBack?: () => void; onSkip?: () => void } = {}) {
  const onNext = props.onNext ?? vi.fn();
  const onBack = props.onBack ?? vi.fn();
  const onSkip = props.onSkip ?? vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(<PageMethod onNext={onNext} onBack={onBack} onSkip={onSkip} />);
  });

  return { onNext, onBack, onSkip };
}

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  container?.remove();
  root = null;
  container = null;
});

describe("PageMethod", () => {
  it("renders the build-baked Catalyst method loop", () => {
    renderPageMethod();

    expect(document.body.textContent).toContain(CATALYST_METHOD_TITLE);
    for (const step of CATALYST_METHOD_STEPS) {
      expect(document.body.textContent).toContain(step.title);
      expect(document.body.textContent).toContain(step.body);
    }
  });

  it("keeps the method screen skippable", () => {
    const onBack = vi.fn();
    const onNext = vi.fn();
    const onSkip = vi.fn();
    renderPageMethod({ onBack, onNext, onSkip });

    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button"));

    act(() => {
      buttons[0]?.click();
      buttons[1]?.click();
      buttons[2]?.click();
    });

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });
});
