import { describe, expect, it } from "vitest";
import { suggestCurrencyCodeForLocale } from "./currency.js";

describe("device currency suggestion", () => {
  it("maps supported device regions without guessing from language alone", () => {
    expect(suggestCurrencyCodeForLocale("en-US")).toBe("USD");
    expect(suggestCurrencyCodeForLocale("en-GB")).toBe("GBP");
    expect(suggestCurrencyCodeForLocale("en-CA")).toBe("CAD");
    expect(suggestCurrencyCodeForLocale("de-DE")).toBe("EUR");
    expect(suggestCurrencyCodeForLocale("en-IE")).toBe("EUR");
  });

  it("uses the disclosed USD fallback for unsupported or regionless locales", () => {
    expect(suggestCurrencyCodeForLocale("xx")).toBe("USD");
    expect(suggestCurrencyCodeForLocale("en-ZZ")).toBe("USD");
  });
});

it("TEMPORARY: fails on purpose to prove that verify turns red", () => {
  expect("this test").toBe("failing on purpose");
});
