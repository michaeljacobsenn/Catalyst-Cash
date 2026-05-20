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
    ["Disney+", "disneyplus.com"],
    ["Paramount+", "paramountplus.com"],
    ["Discovery+", "discoveryplus.com"],
    ["ESPN+", "plus.espn.com"],
  ])("resolves plus-suffixed merchant domain for %s", (merchant, expectedDomain) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBe(expectedDomain);
  });

  it.each([
    ["7-Eleven", "7-eleven.com"],
    ["Food 4 Less", "food4less.com"],
    ["Take 5 Oil Change", "take5.com"],
    ["F45 Training", "f45training.com"],
    ["Pier 1", "pier1.com"],
  ])("resolves digit-bearing merchant domain for %s", (merchant, expectedDomain) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBe(expectedDomain);
  });

  it.each([
    ["Sprouts Farmers Market", "sprouts.com"],
    ["Ulta Beauty", "ulta.com"],
    ["Saks Fifth Avenue", "saksfifthavenue.com"],
    ["Spirit Airlines", "spirit.com"],
    ["Allegiant Air", "allegiantair.com"],
    ["Pet Valu", "petvalu.com"],
    ["Cricket Wireless", "cricketwireless.com"],
    ["Freshly", "freshly.com"],
    ["Market Basket", "shopmarketbasket.com"],
  ])("resolves exact full-name merchant domain for %s", (merchant, expectedDomain) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBe(expectedDomain);
  });

  it.each([
    ["Factor Meals", "factor75.com"],
    ["Factor75", "factor75.com"],
    ["Jared Jewelers", "jared.com"],
    ["Jared The Galleria", "jared.com"],
  ])("resolves scoped branded merchant domain for %s", (merchant, expectedDomain) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBe(expectedDomain);
  });

  it.each([
    "99 Cents Only",
    "Cedar Fair",
    "Disney Parks",
    "Bi-Lo",
    "Urgent Care",
  ])("leaves low-confidence merchant domain unresolved for %s", (merchant) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBeNull();
  });

  it.each([
    "foodless",
    "express",
    "forever",
    "fresh",
    "qt",
    "eleven",
    "market",
    "basket",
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
