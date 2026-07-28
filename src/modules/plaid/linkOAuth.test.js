import { describe, expect, it } from "vitest";

import {
  bucketPlaidAccountCount,
  bucketPlaidDuration,
  getPlaidInstitutionId,
  isPlaidOAuthRedirectUri,
  normalizePlaidLinkExitError,
} from "./linkOAuth.js";

describe("Plaid Link OAuth helpers", () => {
  it("detects Plaid OAuth return URLs", () => {
    expect(isPlaidOAuthRedirectUri("https://catalystcash.app/plaid-oauth?oauth_state_id=abc")).toBe(true);
    expect(isPlaidOAuthRedirectUri("catalystcash://plaid-oauth?oauth_state_id=abc")).toBe(true);
    expect(isPlaidOAuthRedirectUri("https://example.com/callback")).toBe(false);
    expect(isPlaidOAuthRedirectUri("https://evil.example/plaid-oauth?oauth_state_id=abc")).toBe(false);
    expect(isPlaidOAuthRedirectUri("https://catalystcash.app/other?oauth_state_id=abc")).toBe(false);
    expect(isPlaidOAuthRedirectUri("https://catalystcash.app/plaid-oauth")).toBe(false);
    expect(isPlaidOAuthRedirectUri("catalystcash://evil/plaid-oauth?oauth_state_id=abc")).toBe(false);
  });

  it.each([
    "https://evil.example/plaid-oauth?oauth_state_id=abc",
    "https://evil-plaid-oauth.example/callback?oauth_state_id=abc",
    "catalystcash://settings?oauth_state_id=abc",
    "https://catalystcash.app/plaid-oauth",
    "not a url with oauth_state_id=abc",
  ])("rejects untrusted or incomplete OAuth return URL %s", (url) => {
    expect(isPlaidOAuthRedirectUri(url)).toBe(false);
  });

  it("buckets link metadata for telemetry", () => {
    expect(bucketPlaidAccountCount(0)).toBe("0");
    expect(bucketPlaidAccountCount(4)).toBe("4-5");
    expect(bucketPlaidAccountCount(15)).toBe("11+");
    expect(bucketPlaidDuration(4_999)).toBe("<5s");
    expect(bucketPlaidDuration(30_000)).toBe("30-120s");
  });

  it("does not manufacture a known-issue claim for Discover institution outages", () => {
    const normalized = normalizePlaidLinkExitError(
      { error_code: "INSTITUTION_NOT_RESPONDING", error_type: "INSTITUTION_ERROR" },
      { institution: { institution_id: "ins_33", name: "Discover" } }
    );
    expect(getPlaidInstitutionId({ institution: { institution_id: "ins_33" } })).toBe("ins_33");
    expect(normalized.message).toBe("Plaid Link exited");
    expect(normalized.knownIssueId).toBeUndefined();
    expect(normalized.retryable).toBeUndefined();
  });
});
