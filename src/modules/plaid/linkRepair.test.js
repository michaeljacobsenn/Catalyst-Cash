import { describe, expect, it } from "vitest";
import { describePlaidLinkFailure, isPlaidLinkCancellation, mapPlaidLinkFailure } from "./linkRepair.js";

function err(props = {}) {
  const error = new Error(props.message || "boom");
  return Object.assign(error, props);
}

describe("mapPlaidLinkFailure", () => {
  it("stays silent on user cancellation", () => {
    expect(mapPlaidLinkFailure(err({ message: "cancelled" }))).toBeNull();
    expect(isPlaidLinkCancellation(err({ message: "cancelled" }))).toBe(true);
    expect(describePlaidLinkFailure(err({ message: "cancelled" }))).toBeNull();
  });

  it("maps ITEM_LOGIN_REQUIRED to a reconnect action", () => {
    const mapped = mapPlaidLinkFailure(err({ code: "ITEM_LOGIN_REQUIRED", institutionName: "Chase" }));
    expect(mapped).toMatchObject({ kind: "relink", action: "reconnect" });
    expect(mapped.title).toContain("Chase");
  });

  it("maps institution outages to honest wait guidance without a retry action", () => {
    const mapped = mapPlaidLinkFailure(err({ code: "INSTITUTION_NOT_RESPONDING", institutionName: "Ally" }));
    expect(mapped).toMatchObject({ kind: "institution_down", action: "retry_later" });
    expect(mapped.body).toContain("bank's side");
  });

  it("passes known-issue copy through verbatim", () => {
    const mapped = mapPlaidLinkFailure(
      err({
        message: "Discover is temporarily unavailable through Plaid.",
        knownIssueId: "KI756737",
        institutionName: "Discover",
      })
    );
    expect(mapped).toMatchObject({ kind: "known_issue", action: null });
    expect(mapped.body).toContain("Discover is temporarily unavailable");
  });

  it("honors worker retry-after hints for in-progress and recent-failure exchanges", () => {
    const inProgress = mapPlaidLinkFailure(err({ serverError: "exchange_in_progress", retryAfterMs: 12_000 }));
    expect(inProgress).toMatchObject({ kind: "wait", action: "wait", retryAfterMs: 12_000 });
    expect(inProgress.body).toContain("12 seconds");

    const failedRecently = mapPlaidLinkFailure(err({ serverError: "exchange_failed_recently", retryAfterMs: 8_000 }));
    expect(failedRecently).toMatchObject({ kind: "wait", action: "retry", retryAfterMs: 8_000 });
  });

  it("maps gone items, plan limits, and cooldowns to their repair paths", () => {
    expect(mapPlaidLinkFailure(err({ serverError: "plaid_item_not_found", status: 404 }))).toMatchObject({
      kind: "remove_relink",
      action: "remove_relink",
    });
    expect(mapPlaidLinkFailure(err({ serverError: "institution_limit", status: 403 }))).toMatchObject({
      kind: "limit",
      action: "manage_connections",
    });
    expect(mapPlaidLinkFailure(err({ status: 429, retryAfterMs: 180_000 }))).toMatchObject({
      kind: "cooldown",
      action: "retry_later",
      retryAfterMs: 180_000,
    });
  });

  it("maps abandoned OAuth handoffs to a clean-retry prompt", () => {
    const mapped = mapPlaidLinkFailure(
      err({ message: "Bank connection did not finish. Return to Catalyst Cash and try again when your bank is ready." })
    );
    expect(mapped).toMatchObject({ kind: "oauth_incomplete", action: "retry" });
    expect(mapped.body).toContain("Nothing was connected");
  });

  it("maps transient server trouble to try-again and keeps an honest unknown fallback", () => {
    expect(mapPlaidLinkFailure(err({ status: 502, retryable: true }))).toMatchObject({
      kind: "transient",
      action: "retry",
    });
    const unknown = mapPlaidLinkFailure(err({ message: "weird" }), { reconnect: true });
    expect(unknown).toMatchObject({ kind: "unknown", action: "retry" });
    expect(unknown.title).toContain("reconnect");
  });

  it("never emits promises we cannot keep", () => {
    const surfaces = [
      err({ code: "ITEM_LOGIN_REQUIRED" }),
      err({ code: "INSTITUTION_NOT_RESPONDING" }),
      err({ serverError: "exchange_in_progress", retryAfterMs: 9_000 }),
      err({ status: 429 }),
      err({ message: "weird" }),
    ];
    for (const failure of surfaces) {
      const mapped = mapPlaidLinkFailure(failure);
      const copy = `${mapped.title} ${mapped.body}`;
      expect(copy).not.toMatch(/will save|guaranteed|we can cancel|cancels? it for you|call(?:ing)? support on your behalf/i);
    }
  });
});
