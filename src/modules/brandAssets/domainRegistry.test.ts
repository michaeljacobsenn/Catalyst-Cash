import { describe, expect, it } from "vitest";
import { getCanonicalDomain } from "./domainRegistry.js";

describe("brand asset domain registry", () => {
  it.each([
    ["Texas Roadhouse", "texasroadhouse.com"],
    ["Raising Cane's", "raisingcanes.com"],
    ["Stop & Shop", "stopandshop.com"],
    ["DICK'S Sporting Goods", "dickssportinggoods.com"],
    ["seveneleven", "7-eleven.com"],
    ["QuikTrip", "quiktrip.com"],
    ["Pilot Flying J", "pilotflyingj.com"],
    ["Loves Travel Stops", "loves.com"],
    ["Hawaiian Airlines", "hawaiianairlines.com"],
    ["WMATA (DC Metro)", "wmata.com"],
    ["CTA Chicago L", "transitchicago.com"],
    ["take5", "take5.com"],
    ["Barrys Bootcamp", "barrys.com"],
    ["Pier One", "pier1.com"],
    ["Universal Studios", "universalstudios.com"],
    ["European Wax Center", "waxcenter.com"],
    ["discoveryplus", "discoveryplus.com"],
    ["Jasons Deli", "jasonsdeli.com"],
    ["Churchs Chicken", "churchs.com"],
    ["Long John Silvers", "ljsilvers.com"],
    ["Checkers Rallys", "checkers.com"],
    ["Krispy Kreme", "krispykreme.com"],
    ["Frys Food", "frysfood.com"],
    ["Quest Diagnostics", "questdiagnostics.com"],
    ["Charles Schwab", "schwab.com"],
    ["Verizon Mobile", "verizon.com"],
  ])("resolves newly added high-confidence merchant domain for %s", (merchant, expectedDomain) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBe(expectedDomain);
  });

  it.each([
    "99 Cents Only",
    "Pet Valu",
    "Cedar Fair",
    "Disney Parks",
    "Freshly",
    "Bi-Lo",
    "Market Basket",
    "Urgent Care",
  ])("leaves low-confidence merchant domain unresolved for %s", (merchant) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBeNull();
  });

  it.each([
    "foodless",
    "express",
    "forever",
    "qt",
    "eleven",
    "pilot",
    "loves",
    "bird",
    "cta",
    "spin",
    "takeoilchange",
    "barrybootcamp",
    "pier",
    "universal",
    "discovery",
    "factor",
    "jasondeli",
    "churchchicken",
    "longjohn",
    "fryfood",
    "smiths",
    "luckysupermarket",
    "jared",
    "checkers",
    "fedexoffice",
  ])("does not resolve removed overbroad merchant alias %s", (merchant) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBeNull();
  });
});
