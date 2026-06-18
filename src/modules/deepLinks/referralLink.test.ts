import { describe, expect, it } from "vitest";
import { getReferralCodeFromUrl, normalizeReferralCode } from "./referralLink.js";

describe("referral deep links", () => {
  it("normalizes valid referral codes", () => {
    expect(normalizeReferralCode(" cc-ab12z9 ")).toBe("CC-AB12Z9");
    expect(normalizeReferralCode("CC-TOO-SHORT")).toBeNull();
  });

  it.each([
    ["catalystcash://ref/CC-AB12Z9", "CC-AB12Z9"],
    ["catalystcash://ref?code=cc-ab12z9", "CC-AB12Z9"],
    ["https://catalystcash.app/ref/CC-AB12Z9", "CC-AB12Z9"],
    ["https://www.catalystcash.app/ref/cc-ab12z9?utm_source=share", "CC-AB12Z9"],
  ])("extracts %s", (url, expected) => {
    expect(getReferralCodeFromUrl(url)).toBe(expected);
  });

  it.each([
    "https://evil.example/ref/CC-AB12Z9",
    "catalystcash://settings/CC-AB12Z9",
    "catalystcash://ref/invalid",
    "not a url",
  ])("rejects untrusted or malformed URL %s", (url) => {
    expect(getReferralCodeFromUrl(url)).toBeNull();
  });
});
