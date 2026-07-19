import { describe, expect, it } from "vitest";
import {
  getCanonicalDomain,
  normalizeBrandIdentifier,
  shouldRequestServerMerchantBrandResolution,
} from "./domainRegistry.js";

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
    ["CLEAR Plus", "clearme.com"],
    ["OpenTable", "opentable.com"],
    ["Oura Ring", "ouraring.com"],
    ["viagogo", "viagogo.com"],
    ["G2A Com", "g2a.com"],
    ["Active N Fit Dirsan", "activeandfitdirect.com"],
    ["ParkMobile", "parkmobile.us"],
    ["SpotHero", "spothero.com"],
    ["LAZ Parking", "lazparking.com"],
    ["Railway", "railway.com"],
    ["One Medical", "onemedical.com"],
    ["Carbon Health", "carbonhealth.com"],
    ["CityMD", "citymd.com"],
    ["Google Workspace", "workspace.google.com"],
    ["ZipRecruiter", "ziprecruiter.com"],
    ["monday.com", "monday.com"],
    ["Steamgames Store", "steampowered.com"],
    ["Box", "box.com"],
    ["The Washington Post", "washingtonpost.com"],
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
    ["BTC", "bitcoin.org"],
    ["ETH", "ethereum.org"],
    ["SOL", "solana.com"],
    ["DOGE", "dogecoin.com"],
    ["USDC", "circle.com"],
    ["USDT", "tether.to"],
    ["ADA", "cardano.org"],
    ["LINK", "chain.link"],
  ])("resolves verified bare crypto asset domain for %s", (symbol, expectedDomain) => {
    expect(getCanonicalDomain(symbol, "asset")).toBe(expectedDomain);
  });

  it.each([
    ["BNB-USD", "bnb", "bnbchain.org"],
    ["xrp/usd", "xrp", "xrpl.org"],
    ["AvAx.Usd", "avax", "avax.network"],
    ["btc usd", "btc", "bitcoin.org"],
  ])("normalizes verified crypto quote suffix for %s", (symbol, expectedKey, expectedDomain) => {
    expect(normalizeBrandIdentifier(symbol, "asset")).toBe(expectedKey);
    expect(getCanonicalDomain(symbol, "asset")).toBe(expectedDomain);
  });

  it.each([
    ["1INCH-USD", "1inch"],
    ["TON11419-USD", "ton11419"],
  ])("preserves digits while normalizing unsupported crypto asset %s", (symbol, expectedKey) => {
    expect(normalizeBrandIdentifier(symbol, "asset")).toBe(expectedKey);
    expect(getCanonicalDomain(symbol, "asset")).toBeNull();
  });

  it.each([
    ["Coinbase", "coinbase.com"],
    ["Kraken", "kraken.com"],
    ["Gemini", "gemini.com"],
    ["Binance.US", "binance.us"],
    ["Crypto.com", "crypto.com"],
  ])("resolves crypto exchange provider as institution for %s", (institution, expectedDomain) => {
    expect(getCanonicalDomain(institution, "institution")).toBe(expectedDomain);
  });

  it.each([
    // "bank" is integral in these names — the filler-word strip must not
    // orphan them from their aliases/domains (regression: BofA logo missing).
    ["Bank of America", "bankofamerica.com"],
    ["Bank Of America", "bankofamerica.com"],
    ["US Bank", "usbank.com"],
    ["U.S. Bank", "usbank.com"],
    ["M&T Bank", "mtb.com"],
    ["TD Bank", "td.com"],
    ["Chase Bank", "chase.com"],
    ["Chase", "chase.com"],
    ["Wells Fargo", "wellsfargo.com"],
    ["Citibank", "citi.com"],
    ["Synchrony Bank", "synchrony.com"],
    ["Navy Federal", "navyfederal.org"],
  ])("resolves bank institution domain for %s", (institution, expectedDomain) => {
    expect(getCanonicalDomain(institution, "institution")).toBe(expectedDomain);
    expect(getCanonicalDomain(institution, "issuer")).toBe(expectedDomain);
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
    "Zelle Money Sent Matthew Albert",
    "Venmo Payment To Matthew Albert",
    "Cash App Transfer From Samantha Hunter",
  ])("does not resolve peer-transfer descriptors as merchant domains for %s", (merchant) => {
    expect(getCanonicalDomain(merchant, "merchant")).toBeNull();
  });

  it("allows clean future merchant labels to use worker-side brand resolution", () => {
    expect(shouldRequestServerMerchantBrandResolution("Future Brand")).toBe(true);
    expect(shouldRequestServerMerchantBrandResolution("ZZZ*1234SUBSCR")).toBe(false);
    expect(shouldRequestServerMerchantBrandResolution("Zelle Money Sent Matthew Albert")).toBe(false);
    expect(shouldRequestServerMerchantBrandResolution("Haircut")).toBe(false);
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
