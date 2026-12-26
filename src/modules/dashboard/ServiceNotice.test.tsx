import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { applyAppConfig } from "../appConfig.js";
import ServiceNotice from "./ServiceNotice";

const config = (notices: unknown) => ({ schemaVersion: 2, configVersion: "test.1", notices });

afterEach(() => {
  applyAppConfig(config([]));
  vi.useRealTimers();
});

describe("ServiceNotice", () => {
  it("shows a served notice as plain text without a restart, and nothing once it ends", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-24T12:00:00.000Z") });
    expect(renderToStaticMarkup(<ServiceNotice />)).toBe("");
    expect(applyAppConfig(config([{
      id: "delay", title: "Updating", body: "Back <b>soon</b>.",
      startsAt: "2026-12-24T00:00:00.000Z", endsAt: "2026-12-25T00:00:00.000Z",
    }]), { hotOnly: true })).toBe(true);
    const shown = renderToStaticMarkup(<ServiceNotice />);
    expect(shown).toContain("Updating");
    expect(shown).toContain("Back &lt;b&gt;soon&lt;/b&gt;.");
    vi.setSystemTime(Date.parse("2026-12-25T00:00:00.000Z"));
    expect(renderToStaticMarkup(<ServiceNotice />)).toBe("");
  });
});
