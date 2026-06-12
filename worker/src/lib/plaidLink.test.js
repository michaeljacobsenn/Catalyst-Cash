import { describe, expect, it } from "vitest";

import { buildPlaidProxyErrorResponse } from "./plaidLink.js";

describe("Plaid link/proxy helpers", () => {
  it("maps upstream Plaid failures to safe client responses", async () => {
    const response = buildPlaidProxyErrorResponse(
      {
        status: 500,
        plaidErrorCode: "INTERNAL_SERVER_ERROR",
        plaidRequestId: "request-1",
        message: "sensitive upstream detail",
      },
      new URL("https://worker.test/plaid/link-token"),
      { "Access-Control-Allow-Origin": "https://app.test" },
      (base, extra = {}) => ({ ...base, ...extra })
    );

    await expect(response.json()).resolves.toEqual({
      error: "plaid_upstream_error",
      message: "Bank linking is temporarily unavailable. Please try again in a few minutes.",
      plaidErrorCode: "INTERNAL_SERVER_ERROR",
      plaidRequestId: "request-1",
    });
    expect(response.status).toBe(502);
    expect(response.headers.get("Content-Type")).toBe("application/json");
  });
});
