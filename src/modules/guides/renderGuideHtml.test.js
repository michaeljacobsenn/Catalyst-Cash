import { describe, expect, it } from "vitest";

import { DARK_TOKENS, LIGHT_TOKENS, SHARED_TOKENS } from "../constants.js";
import { FREE_HISTORY_LIMIT, FREE_REWARD_OFFER_LIMIT } from "../planCatalog.js";
import { renderGuideHtml } from "./renderGuideHtml.js";

describe("renderGuideHtml", () => {
  it("renders the free guide with current limits and upgrade CTA", () => {
    const html = renderGuideHtml("free");

    expect(html).toContain("2 audits per week");
    expect(html).toContain("5 AskAI per day");
    expect(html).toContain("1 Plaid institution");
    expect(html).toContain("See what Pro unlocks");
    expect(html).toContain("Catalyst AI");
    expect(html).toContain("Set up your basics");
    expect(html).toContain(`See last ${FREE_HISTORY_LIMIT}; full archive retained`);
    expect(html).toContain(`Eligible Free cohorts can track ${FREE_REWARD_OFFER_LIMIT} current or scheduled reward offer`);
    expect(html).toContain("Existing saved offers remain available and editable; Pro unlocks the full offer wallet.");
    expect(html).toContain('content="light dark"');
    expect(html).toContain('dataset.theme');
  });

  it("renders the pro guide with price-neutral App Store guidance", () => {
    const html = renderGuideHtml("pro");

    expect(html).toContain("20 audits per month");
    expect(html).toContain("30 AskAI per day");
    expect(html).toContain("Up to 8 Plaid institutions");
    expect(html).toContain("Current localized pricing and any eligible introductory offer are shown in the iOS paywall and Apple confirmation sheet.");
    expect(html).not.toContain("$12.99");
    expect(html).not.toContain("$119.99");
    expect(html).not.toContain("$249.99");
    expect(html).toContain("Catalyst AI with deeper planning modes");
    expect(html).toContain("500-entry audit archive");
    expect(html).toContain("Tools by job, not by tab");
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
    const anchors = ["overview", "start", "routine", "dashboard", "tools", "plans", "logic", "privacy", "faq"];
    const removedAnchors = ["workflow", "tabs", "matrix"];

    expect(html).toContain('new URLSearchParams(window.location.search).get("theme")');
    expect(html).toContain("document.documentElement.dataset.theme");
    expect(html).toContain('data-upgrade="true"');
    expect(html).toContain('window.parent.postMessage({ type: "OPEN_UPGRADE" }, "*")');
    anchors.forEach((anchor) => {
      expect(html).toContain(`id="${anchor}"`);
      expect(html).toContain(`href="#${anchor}"`);
    });
    removedAnchors.forEach((anchor) => {
      expect(html).not.toContain(`id="${anchor}"`);
      expect(html).not.toContain(`href="#${anchor}"`);
    });
  });
});
