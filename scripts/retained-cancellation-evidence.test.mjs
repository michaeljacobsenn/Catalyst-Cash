import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { classifyRetainedCancellation, classifyRetainedCancellationDebt } from "./retained-cancellation-evidence.mjs";

const sha256 = async (bytes) => {
  const crypto = await import("node:crypto");
  return crypto.createHash("sha256").update(bytes).digest("hex");
};

async function fixture({ aliases = ["target"], destinationHtml, encoding = "identity" }) {
  const url = "https://example.com/cancel";
  const raw = encoding === "gzip" ? gzipSync(Buffer.from(destinationHtml)) : Buffer.from(destinationHtml);
  const capture = {
    sourceUrl: url,
    observedAt: "2026-09-11T00:00:00.000Z",
    method: "GET",
    status: 200,
    headers: { "content-type": "text/html", "content-encoding": encoding },
    complete: true,
    receivedBytes: raw.length,
    retainedBytes: raw.length,
    sha256: await sha256(raw),
    bodyBase64: raw.toString("base64"),
  };
  return {
    group: { url, aliases },
    http: { url, result: { url, aliases, observedAt: capture.observedAt, finalUrl: url, method: "GET", httpStatus: 200, reachability: "REACHABLE", cancellationFlowProof: "NOT_REVIEWED" }, captures: [structuredClone(capture)] },
    destination: { sourceUrl: url, captures: [structuredClone(capture)] },
  };
}

describe("retained cancellation evidence", () => {
  it("accepts exact brand and action text from a gzip-compressed retained response", async () => {
    const input = await fixture({ destinationHtml: `<main><h1>Target Membership</h1><p>To cancel your membership, open Account Settings and choose Cancel.</p><p>${"Membership terms and account disclosures. ".repeat(20)}</p></main>`, encoding: "gzip" });
    const result = classifyRetainedCancellation({ ...input, brandPhrase: "target membership", actionPhrase: "to cancel your membership, open account settings and choose cancel." });
    expect(result).toMatchObject({ supported: true, cancellationFlowProof: "NOT_REVIEWED" });
  });

  it("refuses a reachable retained response without exact cancellation action text", async () => {
    const input = await fixture({ destinationHtml: `<main><h1>Target Membership</h1><p>Sign in to manage your account.</p><p>${"Membership terms and account disclosures. ".repeat(20)}</p></main>` });
    const result = classifyRetainedCancellation({ ...input, brandPhrase: "target membership", actionPhrase: "to cancel your membership, open account settings and choose cancel." });
    expect(result).toMatchObject({ supported: false, reason: "CANCELLATION_ACTION_NOT_ESTABLISHED_IN_VISIBLE_CONTENT" });
  });

  it("derives a debt reason from decisive retained content and refuses a contradictory mutation", async () => {
    const retained = await fixture({ destinationHtml: `<main><h1>Target Membership</h1><p>Sign in to manage your account.</p><p>${"Membership terms and account disclosures. ".repeat(20)}</p></main>` });
    const profile = {
      reason: "LOGIN_ACCOUNT_SHELL_WITHOUT_PUBLIC_CANCELLATION_ACTION",
      expectedStatus: 200,
      expectedExtractStatus: "OK",
      destinationBinding: "HTTP_FINAL",
      expectedHttpReachability: "REACHABLE",
      expectedHttpFinalUrl: retained.group.url,
      requiredPhrases: ["target membership", "sign in to manage your account"],
      forbiddenPhrases: ["cancel your membership"],
    };
    expect(classifyRetainedCancellationDebt({ ...retained, ...profile })).toMatchObject({
      supported: false,
      reason: profile.reason,
      decisiveEvidence: { status: 200, extractStatus: "OK" },
    });

    const contradicted = await fixture({ destinationHtml: `<main><h1>Target Membership</h1><p>Sign in to manage your account. You can cancel your membership from Account Settings.</p><p>${"Membership terms and account disclosures. ".repeat(20)}</p></main>` });
    expect(() => classifyRetainedCancellationDebt({ ...contradicted, ...profile })).toThrow("debt refusal contradicted");

    const redirected = structuredClone(retained);
    redirected.http.result.finalUrl = "https://accounts.example.com/login";
    redirected.http.captures[0].sourceUrl = redirected.http.result.finalUrl;
    const redirectProfile = { ...profile, destinationBinding: "GROUP_URL", expectedHttpFinalUrl: redirected.http.result.finalUrl };
    expect(classifyRetainedCancellationDebt({ ...redirected, ...redirectProfile }).supported).toBe(false);
    const changedFinal = structuredClone(redirected);
    changedFinal.http.result.finalUrl = "https://accounts.example.com/other";
    changedFinal.http.captures[0].sourceUrl = changedFinal.http.result.finalUrl;
    expect(() => classifyRetainedCancellationDebt({ ...changedFinal, ...redirectProfile })).toThrow("HTTP debt binding changed");
    const unboundBody = structuredClone(redirected);
    unboundBody.destination.captures[0].sourceUrl = "https://unbound.example.com/";
    expect(() => classifyRetainedCancellationDebt({ ...unboundBody, ...redirectProfile })).toThrow("destination debt binding changed");
  });
});
