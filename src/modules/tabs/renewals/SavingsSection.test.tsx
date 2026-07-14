import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SavingsSection from "./SavingsSection";

describe("SavingsSection", () => {
  it("labels annual reduction as projected and keeps realized savings at zero before the first due date", () => {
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

    expect(html).toContain("Projected annual reduction $261.12/yr");
    expect(html).toContain("Realized $0.00 so far");
    expect(html).not.toContain("Saved $261.12");
  });
});
