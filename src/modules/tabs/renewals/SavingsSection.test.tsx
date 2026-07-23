import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SavingsSection from "./SavingsSection";

describe("SavingsSection", () => {
  it("labels annual reduction as projected and keeps modeled savings at zero before the first due date", () => {
    const html = renderToStaticMarkup(
      <SavingsSection
        opportunities={[]}
        outcomes={[{
          kind: "cancelled",
          renewalId: "chatgpt",
          label: "ChatGPT",
          beforeCents: 26112,
          afterCents: 0,
          cycleSavingsCents: 2176,
          nextDue: "2026-07-22",
          interval: 1,
          intervalUnit: "months",
          ts: Date.parse("2026-07-09T15:33:37Z"),
        }]}
        referenceDate="2026-07-13"
      />
    );

    expect(html).toContain("Subscription Savings");
    expect(html).toContain("Modeled to Date $0.00 · Projected $261.12/yr");
    expect(html).not.toContain("Saved $261.12");
  });
  it("prioritizes and marks an exact deep-linked savings row", () => {
    const opportunity = (id: string, renewalId: string, name: string, annualDeltaCents: number) => ({
      id,
      kind: "price_hike" as const,
      source: "worker" as const,
      renewalId,
      renewalIndex: 0,
      name,
      cadence: "monthly",
      beforeCents: 120000,
      afterCents: 120000 + annualDeltaCents,
      annualDeltaCents,
    });
    const html = renderToStaticMarkup(
      <SavingsSection
        opportunities={[
          opportunity("one", "renewal-1", "First", 10000),
          opportunity("two", "renewal-2", "Second", 9000),
          opportunity("three", "renewal-3", "Third", 8000),
          opportunity("four", "renewal-4", "Fourth", 7000),
          opportunity("five", "renewal-5", "Fifth", 6000),
          opportunity("focused", "renewal-focused", "Focused bill", 5000),
        ]}
        outcomes={[]}
        expanded
        focusedOpportunityId="renewal-focused"
      />
    );

    expect(html).toContain('data-savings-opportunity-target="renewal-focused"');
    expect(html).toContain('data-savings-opportunity-focused="true"');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Savings opportunity: Focused bill"');
    expect(html).not.toContain("outline:none");
    expect(html.indexOf("Focused bill")).toBeLessThan(html.indexOf("First"));
    expect(html).not.toContain("Fifth");
  });

  it("hides currency in opportunity details, uses 44px actions, and omits unsupported links", () => {
    const html = renderToStaticMarkup(
      <SavingsSection
        opportunities={[{
          id: "price-hike",
          kind: "price_hike",
          source: "worker",
          renewalId: "renewal-1",
          renewalIndex: 0,
          name: "Streaming",
          cadence: "monthly",
          pctIncrease: 0.25,
          previousCycleCents: 1200,
          currentCycleCents: 1500,
          annualDeltaCents: 3600,
        }]}
        outcomes={[]}
        expanded
        privacyMode
        onManageOpportunity={() => undefined}
        canManageOpportunity={() => false}
        onNegotiateOpportunity={() => undefined}
        canNegotiateOpportunity={() => false}
        onRecordNegotiatedOpportunity={() => undefined}
        onCancelOpportunity={() => undefined}
      />
    );

    expect(html).toContain("before and after amounts hidden");
    expect(html).toContain("Potential savings hidden");
    expect(html).not.toContain("$12.00");
    expect(html).not.toContain("$15.00");
    expect(html).not.toContain(">Manage<");
    expect(html).not.toContain(">Script<");
    expect(html).toContain(">Negotiated<");
    expect(html).toContain(">Cancelled<");
    expect(html).toContain("min-height:44px");
  });

  it("gives every repeated savings action an item-specific accessible name", () => {
    const html = renderToStaticMarkup(
      <SavingsSection
        opportunities={[{
          id: "price-hike",
          kind: "price_hike",
          source: "worker",
          renewalId: "renewal-1",
          renewalIndex: 0,
          name: "Streaming",
          cadence: "monthly",
          annualDeltaCents: 3600,
        }]}
        outcomes={[]}
        expanded
        onManageOpportunity={() => undefined}
        onNegotiateOpportunity={() => undefined}
        onRecordNegotiatedOpportunity={() => undefined}
        onCancelOpportunity={() => undefined}
      />
    );

    expect(html).toContain('aria-label="Manage Streaming"');
    expect(html).toContain('aria-label="Open negotiation script for Streaming"');
    expect(html).toContain('aria-label="Record negotiated outcome for Streaming"');
    expect(html).toContain('aria-label="Record Streaming as cancelled"');
  });

});
