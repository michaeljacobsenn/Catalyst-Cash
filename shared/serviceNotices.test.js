import { describe, expect, it } from "vitest";

import { activeServiceNotices, sanitizeServiceNotices } from "./serviceNotices.js";

const NOTICE = {
  id: "catalog-delay",
  title: "Card details are updating",
  body: "Some offers are hidden until we finish checking them.",
  startsAt: "2026-12-24T00:00:00.000Z",
  endsAt: "2026-12-26T00:00:00.000Z",
};

describe("service notices", () => {
  it("shows a notice only between its start and end", () => {
    const at = (time) => activeServiceNotices([NOTICE], Date.parse(time)).length;
    expect(at("2026-12-23T23:59:59.000Z")).toBe(0);
    expect(at("2026-12-24T00:00:00.000Z")).toBe(1);
    expect(at("2026-12-25T23:59:59.000Z")).toBe(1);
    expect(at("2026-12-26T00:00:00.000Z")).toBe(0);
  });

  it.each([
    ["no end", { endsAt: undefined }],
    ["an end before its start", { endsAt: "2026-12-23T00:00:00.000Z" }],
    ["a run longer than 30 days", { endsAt: "2027-01-24T00:00:00.000Z" }],
    ["an unreadable time", { startsAt: "tomorrow" }],
    ["no text", { body: "  " }],
    ["text too long to show whole", { body: "x".repeat(221) }],
    ["an unsafe id", { id: "<b>" }],
  ])("drops a notice with %s and keeps the others", (_label, change) => {
    const good = { ...NOTICE, id: "good" };
    expect(sanitizeServiceNotices([{ ...NOTICE, ...change }, good])).toEqual([good]);
  });

  it("keeps known fields only, at most three notices, and one per id", () => {
    const many = ["a", "a", "b", "c", "d"].map((id) => ({ ...NOTICE, id, html: "<script>" }));
    const kept = sanitizeServiceNotices(many);
    expect(kept.map((notice) => notice.id)).toEqual(["a", "b", "c"]);
    expect(kept[0]).toEqual({ ...NOTICE, id: "a" });
    expect(sanitizeServiceNotices("nonsense")).toEqual([]);
    expect(sanitizeServiceNotices([null, 4])).toEqual([]);
  });
});
