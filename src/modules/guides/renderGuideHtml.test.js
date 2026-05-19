import { describe, expect, it } from "vitest";

import { DARK_TOKENS, LIGHT_TOKENS, SHARED_TOKENS } from "../constants.js";
import { renderGuideHtml } from "./renderGuideHtml.js";

describe("renderGuideHtml", () => {
  it("renders the free guide with current limits and upgrade CTA", () => {
    const html = renderGuideHtml("free");

    expect(html).toContain("2 audits / week");
    expect(html).toContain("5 Ask AI / day");
    expect(html).toContain("1 Plaid institution");
    expect(html).toContain("See what Pro unlocks");
    expect(html).toContain("Catalyst AI");
    expect(html).toContain("Get set up in under 5 minutes");
    expect(html).toContain('content="light dark"');
    expect(html).toContain('dataset.theme');
  });

  it("renders the pro guide with all pricing tiers", () => {
    const html = renderGuideHtml("pro");

    expect(html).toContain("20 audits / month");
    expect(html).toContain("30 Ask AI / day");
    expect(html).toContain("Up to 8 Plaid institutions");
    expect(html).toContain("$12.99/mo");
    expect(html).toContain("$119.99/yr");
    expect(html).toContain("$249.99 once");
    expect(html).toContain("Catalyst AI with advanced planning modes");
    expect(html).toContain("Get the most out of your Pro subscription");
  });

  it("emits guide CSS from app design tokens", () => {
    const html = renderGuideHtml("free");

    expect(html).toContain(`--bg: ${DARK_TOKENS.bg.base};`);
    expect(html).toContain(`--bg: ${LIGHT_TOKENS.bg.base};`);
    expect(html).toContain(`--accent: ${DARK_TOKENS.accent.primary};`);
    expect(html).toContain(`--shadow: ${DARK_TOKENS.shadow.elevated};`);
    expect(html).toContain(`--radius-xl: ${SHARED_TOKENS.radius.xl}px;`);
    expect(html).toContain(`--font-sans: ${SHARED_TOKENS.font.sans};`);
    expect(html).not.toContain("--emerald");
    expect(html).not.toContain("--cyan");
    expect(html).not.toContain("--gold");
  });

  it("preserves iframe integration hooks and section anchors", () => {
    const html = renderGuideHtml("free");
    const anchors = ["start", "workflow", "tabs", "matrix", "logic", "privacy", "faq"];

    expect(html).toContain('new URLSearchParams(window.location.search).get("theme")');
    expect(html).toContain("document.documentElement.dataset.theme");
    expect(html).toContain('data-upgrade="true"');
    expect(html).toContain('window.parent.postMessage({ type: "OPEN_UPGRADE" }, "*")');
    anchors.forEach((anchor) => {
      expect(html).toContain(`id="${anchor}"`);
      expect(html).toContain(`href="#${anchor}"`);
    });
  });
});
