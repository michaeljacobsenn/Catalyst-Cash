import { describe, expect, it } from "vitest";

import { renderGuideHtml } from "./renderGuideHtml.js";

describe("renderGuideHtml", () => {
  it("renders the free guide with current limits and upgrade CTA", () => {
    const html = renderGuideHtml("free");

    expect(html).toContain("2 audits / week");
    expect(html).toContain("5 Ask AI / day");
    expect(html).toContain("1 Plaid institution");
    expect(html).toContain("See what Pro unlocks");
    expect(html).toContain("Catalyst AI");
    expect(html).toContain("Set up the smallest honest version of your finances");
    expect(html).toContain('content="light dark"');
    expect(html).toContain('dataset.theme');
  });

  it("renders the pro guide with launch pricing posture", () => {
    const html = renderGuideHtml("pro");

    expect(html).toContain("20 audits / month");
    expect(html).toContain("30 Ask AI / day");
    expect(html).toContain("Up to 8 Plaid institutions");
    expect(html).toContain("$12.99/mo");
    expect(html).toContain("More options planned after approval");
    expect(html).not.toContain("$119.99/yr");
    expect(html).not.toContain("$249.99 once");
    expect(html).toContain("Catalyst AI with advanced planning modes");
    expect(html).toContain("Run Pro like an operator");
  });
});
