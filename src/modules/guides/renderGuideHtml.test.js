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
});
