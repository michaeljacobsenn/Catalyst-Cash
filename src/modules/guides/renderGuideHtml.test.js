import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { DARK_TOKENS, LIGHT_TOKENS, SHARED_TOKENS } from "../constants.js";
import {
  AUDIT_HISTORY_RETENTION_LIMIT,
  FREE_HISTORY_LIMIT,
  INSTITUTION_LIMITS,
  PLAN_DISPLAY,
} from "../planCatalog.js";
import { renderGuideHtml } from "./renderGuideHtml.js";

describe("renderGuideHtml", () => {
  it("renders a goal-led Free guide with current product language and limits", () => {
    const html = renderGuideHtml("free");

    expect(html).toContain("What do you want to do?");
    expect(html).toContain("Five places, each with one job");
    expect(html).toContain("The weekly loop");
    expect(html).toContain(PLAN_DISPLAY.free.audits);
    expect(html).toContain(PLAN_DISPLAY.free.chats);
    expect(html).toContain(PLAN_DISPLAY.free.plaid);
    expect(html).toContain("Latest " + FREE_HISTORY_LIMIT + " audits visible");
    expect(html).toContain("Recommended Steps can suggest a completion from matching ledger activity; you decide whether to confirm it.");
    expect(html).toContain("Free supports manual tracking; Pro adds catalog browsing with in-context evidence status and deeper guidance.");
    expect(html).toContain("Catalog browsing with evidence status and deeper guidance");
    expect(html).toContain("Eligible fresh users can try Pro for 7 days with no card and no auto-renewal.");
    expect(html).toContain('data-guide-action="open_upgrade"');
    expect(html).toContain('data-guide-search="true"');
    expect(html).toContain('data-guide-path="first-win"');
    expect(html).toContain('class="guide-flow"');
    expect(html).toContain("Pick one goal");
    expect(html).toContain("App shortcuts close the guide and open the selected tool.");
    expect(html).toContain('data-goal-state="true">Selected</span>');
  });

  it("renders Pro capacity and keeps purchase guidance price-neutral", () => {
    const html = renderGuideHtml("pro");

    expect(html).toContain(PLAN_DISPLAY.pro.audits);
    expect(html).toContain(PLAN_DISPLAY.pro.chats);
    expect(html).toContain(PLAN_DISPLAY.pro.plaid);
    expect(html).toContain("Full archive, up to " + AUDIT_HISTORY_RETENTION_LIMIT);
    expect(html).toContain("Your deeper workspace is unlocked");
    expect(html).toContain("Up to " + INSTITUTION_LIMITS.pro);
    expect(html).not.toContain('data-guide-action="open_upgrade"');
    expect(html).not.toContain("$12.99");
    expect(html).not.toContain("$119.99");
    expect(html).not.toContain("$249.99");
  });

  it("emits responsive, accessible CSS from app design tokens", () => {
    const html = renderGuideHtml("free");

    expect(html).toContain(`--bg: ${DARK_TOKENS.bg.base};`);
    expect(html).toContain(`--bg: ${LIGHT_TOKENS.bg.base};`);
    expect(html).toContain(`--purple: ${DARK_TOKENS.accent.primary};`);
    expect(html).toContain(`--shadow-elevated: ${DARK_TOKENS.shadow.elevated};`);
    expect(html).toContain(`--radius-xl: ${SHARED_TOKENS.radius.xl}px;`);
    expect(html).toContain(`--font-sans: ${SHARED_TOKENS.font.sans};`);
    expect(html).toContain("min-height: 44px");
    expect(html).toContain(":focus-visible");
    expect(html).toContain("@media (prefers-reduced-motion: reduce)");
    expect(html).toContain('class="skip-link"');
    expect(html).toContain('aria-label="Search the Catalyst Cash guide"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain("backdrop-filter");
    expect(html).not.toContain("radial-gradient(circle at");
    expect(html).not.toContain("--emerald");
    expect(html).not.toContain("--cyan");
    expect(html).not.toContain("--gold");
  });

  it("preserves same-origin action hooks and current section anchors", () => {
    const html = renderGuideHtml("free");
    const anchors = ["start", "app", "routine", "plans", "privacy", "questions"];
    const removedAnchors = ["overview", "dashboard", "tools", "logic", "faq", "workflow", "tabs", "matrix"];

    expect(html).toContain('new URLSearchParams(window.location.search).get("theme")');
    expect(html).toContain("document.documentElement.dataset.theme");
    expect(html).toContain('"CATALYST_GUIDE_ACTION"');
    expect(html).toContain("window.location.origin");
    expect(html).not.toContain('"OPEN_UPGRADE"');
    expect(html).not.toContain('}, "*")');
    ["open_home", "open_audit", "open_budget", "open_portfolio", "open_chat", "open_backup"].forEach((action) => {
      expect(html).toContain(`data-guide-action="${action}"`);
    });
    anchors.forEach((anchor) => {
      expect(html).toContain(`id="${anchor}"`);
      expect(html).toContain(`href="#${anchor}"`);
    });
    removedAnchors.forEach((anchor) => {
      expect(html).not.toContain(`id="${anchor}"`);
      expect(html).not.toContain(`href="#${anchor}"`);
    });
  });

  it("keeps generated Free and Pro artifacts byte-for-byte aligned", async () => {
    const [freeGuide, proGuide] = await Promise.all([
      readFile("public/CatalystCash-Guide-Free.html", "utf8"),
      readFile("public/CatalystCash-Guide-Pro.html", "utf8"),
    ]);

    expect(freeGuide).toBe(renderGuideHtml("free"));
    expect(proGuide).toBe(renderGuideHtml("pro"));
  });
});
