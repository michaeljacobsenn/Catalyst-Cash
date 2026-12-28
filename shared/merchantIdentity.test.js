import { describe, expect, it } from "vitest";

import { inferMerchantIdentity, normalizeMerchantName } from "./merchantIdentity.js";

describe("shared merchant identity", () => {
  it.each([
    ["NETFLIX.COM", "netflix"],
    ["Netflix Inc", "netflix"],
    ["NFLX*SUBSCRIPTION", "netflix"],
    ["SPOT*PREMIUM", "spotify"],
    ["Spotify USA", "spotify"],
    ["SPOTIFY.COM", "spotify"],
    ["APPLE.COM/BILL", "apple"],
    ["APL*ITUNES", "apple"],
    ["Apple Inc", "apple"],
    ["AppleCare One", "applecare"],
    ["AMZN*PRIME", "amazon prime"],
    ["Amazon Prime*123", "amazon prime"],
    ["AMAZON PRIME US", "amazon prime"],
    ["POS Debit Card Planet Fitness Inc. 1234", "planetfitness"],
    ["GEICO AUTO PAYMENT", "geico"],
    ["OPENAI CHATGPT SUBSCRIPTION", "chatgpt"],
    ["Active & Fit Direct", "activefit"],
    ["Active N Fit Dirsan", "activefit"],
    ["G2A Com", "g2a"],
    ["ParkMobile Zone 12345", "parkmobile"],
    ["One Medical Membership", "onemedical"],
    ["Con Edison Autopay", "coned"],
    ["monday.com Subscription", "monday"],
    ["Steamgames Store", "steam"],
    ["Hevy Pro", "hevy"],
    ["HIMS SUBSCRIPTION", "hims"],
    ["DentalSave Plan", "dentalsave"],
    ["Dad / EZPass", "ezpass"],
    ["HCTRA EZ TAG", "eztag"],
    ["XFINITY INTERNET AUTOPAY", "xfinity"],
    ["Trader Joe's", "traderjoes"],
    ["Target", "target"],
    ["Shell", "shell"],
    ["AMZN Mktp US*123456", "amazon"],
    ["Ring Monthly", "ring"],
    ["RING.COM", "ring"],
  ])("normalizes %s to %s", (input, expected) => {
    expect(normalizeMerchantName(input)).toBe(expected);
  });

  it("does not match short brand aliases inside longer words", () => {
    expect(normalizeMerchantName("SPRINGFIELD MOTO")).not.toBe("ring");
    expect(inferMerchantIdentity({ merchantName: "SPRINGFIELD MOTO" })).toMatchObject({
      merchantBrand: null,
    });
  });

  it("keeps narrow Box aliases from capturing unrelated brands", () => {
    expect(inferMerchantIdentity({ merchantName: "BOX.COM STORAGE" })).toMatchObject({
      merchantBrand: "box",
      rewardCategory: "catch-all",
    });
    expect(inferMerchantIdentity({ merchantName: "Jack in the Box" })).toMatchObject({
      merchantBrand: "jackinthebox",
      rewardCategory: "dining",
    });
    expect(inferMerchantIdentity({ merchantName: "BoxLunch" })).toMatchObject({
      merchantBrand: null,
    });
  });

  it("keeps YouTube billing variants distinct where product identity matters", () => {
    expect(normalizeMerchantName("GOOGL*YOUTUBE")).toBe("youtube");
    expect(normalizeMerchantName("YOUTUBE PREMIUM")).toBe("youtube premium");
    expect(normalizeMerchantName("YouTube TV")).toBe("youtube tv");
  });

  it("does not duplicate the merchant when raw name and context carry the same value", () => {
    expect(normalizeMerchantName("Internet", { merchantName: "Internet" })).toBe("internet");
    expect(normalizeMerchantName("Phone Plan", { merchantName: "Phone Plan", name: "Phone Plan" })).toBe("phone plan");
  });

  it("preserves the rich identity shape while using canonical merchant aliases internally", () => {
    expect(inferMerchantIdentity({ merchantName: "NFLX*SUBSCRIPTION" })).toMatchObject({
      merchantName: "NFLX*SUBSCRIPTION",
      normalizedName: "nflx subscription",
      merchantKey: "brand:netflix",
      merchantBrand: "netflix",
      rewardCategory: "streaming",
      confidence: "medium",
    });
  });

  it.each([
    ["Trader Joe's", "traderjoes", "groceries"],
    ["Target", "target", null],
    ["Walmart Supercenter", "walmart", null],
    ["Fred Meyer", "fredmeyer", "groceries"],
    ["Kroger", "kroger", "groceries"],
    ["Ralphs", "ralphs", "groceries"],
    ["Harris Teeter", "harristeeter", "groceries"],
    ["Air France", "airfrance", "travel"],
    ["Royal Caribbean Cruise", "royal_caribbean", "travel"],
    ["Amtrak", "amtrak", "travel"],
    ["L.L.Bean", "llbean", "online_shopping"],
    ["Pick 'n Save", "picknsave", "groceries"],
    ["Xfinity Internet", "xfinity", "utilities"],
    ["Shell", "shell", "gas"],
    ["Verizon Mobile", "verizon", "utilities"],
    ["CLEAR Plus", "clearplus", "travel"],
    ["Sapphire Exclusive Tables", "opentable", "dining"],
    ["Oura Ring", "ouraring", "catch-all"],
    ["StubHub", "stubhub", "entertainment"],
    ["Acura ZDX", "acura", "catch-all"],
    ["iCloud+", "icloud", "catch-all"],
    ["AppleCare One", "applecare", "catch-all"],
    ["ChatGPT Pro", "chatgpt", "catch-all"],
    ["OpenAI API Credits", "openai", "catch-all"],
    ["Perplexity Pro", "perplexity", "catch-all"],
    ["Microsoft Copilot Pro", "microsoftcopilot", "catch-all"],
    ["Midjourney Inc", "midjourney", "catch-all"],
    ["Peloton Interactive", "peloton", "catch-all"],
    ["NYTIMES Subscription", "newyorktimes", "catch-all"],
    ["WSJ Digital", "wallstreetjournal", "catch-all"],
    ["The Washington Post", "washingtonpost", "catch-all"],
    ["BOX.COM STORAGE", "box", "catch-all"],
    ["Nintendo Switch Online", "nintendo", "catch-all"],
    ["Microsoft OneDrive", "onedrive", "catch-all"],
    ["AT&T Wireless", "att", "utilities"],
    ["T-Mobile", "tmobile", "utilities"],
    ["Spectrum Internet", "spectrum", "utilities"],
    ["Cox Communications", "cox", "utilities"],
    ["USAA Insurance", "usaa", "catch-all"],
    ["Staples", "staples", "office_supply"],
    ["Office Depot", "officedepot", "office_supply"],
    ["FedEx Office", "fedex", "shipping"],
    ["The UPS Store", "upsstore", "shipping"],
    ["Royal Caribbean", "royal_caribbean", "travel"],
    ["Celebrity Cruises", "celebrity_cruises", "travel"],
    ["Silversea Cruises", "silversea", "travel"],
    ["Apple Music", "applemusic", "streaming"],
    ["Apple TV+", "appletv", "streaming"],
    ["G2A Com", "g2a", "online_shopping"],
    ["ParkMobile Zone 12345", "parkmobile", "transit"],
    ["H Mart", "hmart", "groceries"],
    ["Duke Energy", "dukeenergy", "utilities"],
    ["One Medical Membership", "onemedical", "catch-all"],
    ["Steamgames Store", "steam", "catch-all"],
    ["Railway", null, "transit"],
  ])("infers demo merchant identity for %s", (input, merchantBrand, rewardCategory) => {
    expect(inferMerchantIdentity({ merchantName: input })).toMatchObject({
      merchantBrand,
      rewardCategory,
    });
  });

  // Regression guard for the "orphaned bonus category" fix: entertainment and
  // office_supply are live card bonus categories (Capital One Savor 3%,
  // BofA business office-supply 3%) that no classifier path could previously
  // produce, so those bonuses never fired in Best Card.
  it.each([
    ["Live Nation Tickets", "livenation", "entertainment"],
    ["StubHub", "stubhub", "entertainment"],
    ["Viagogo", "viagogo", "entertainment"],
  ])("routes entertainment ticket/event brands: %s", (input, merchantBrand, rewardCategory) => {
    expect(inferMerchantIdentity({ merchantName: input })).toMatchObject({ merchantBrand, rewardCategory });
  });

  it.each([
    [7832, "entertainment"], // motion picture theaters
    [7922, "entertainment"], // theatrical producers / ticket agencies
    [7996, "entertainment"], // amusement parks, carnivals
    [5943, "office_supply"], // stationery / office & school supply stores
    [5111, "office_supply"], // commercial stationery / office supplies
    [4215, "shipping"], // courier services
    [9402, "shipping"], // government postal services
    [4900, "utilities"], // electric, gas, water, and sanitary utilities
  ])("maps issuer MCC %i to its bonus reward category %s", (mcc, rewardCategory) => {
    const identity = inferMerchantIdentity({ merchantName: "Unbranded Merchant", mcc });
    expect(identity.rewardCategory).toBe(rewardCategory);
    expect(identity.confidence).toBe("high");
  });

  it.each([
    ["AMC Cinema 12", "entertainment"],
    ["Downtown Office Supply Co", "office_supply"],
  ])("classifies %s by keyword when there is no MCC or brand", (input, rewardCategory) => {
    expect(inferMerchantIdentity({ merchantName: input }).rewardCategory).toBe(rewardCategory);
  });

  it.each([
    ["Capital One Business Travel", "capital_one_travel"],
    ["AmexTravel.com", "amex_travel"],
    ["cititravel.com", "citi_travel"],
  ])("recognizes the travel portal by its official name: %s", (merchantName, travelPortalBrand) => {
    expect(inferMerchantIdentity({ merchantName, mcc: 7011 })).toMatchObject({ travelPortalBrand, isTravelPortal: true, isDirectTravelMerchant: false });
  });
});
