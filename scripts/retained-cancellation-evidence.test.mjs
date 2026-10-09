import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildRetainedCancellationArtifact, classifyRetainedCancellation, classifyRetainedCancellationDebt, classifyRetainedCancellationEmbeddedArticle, classifyRetainedCancellationStructuredFaq, extractEmbeddedArticle, extractStructuredFaqPairs } from "./retained-cancellation-evidence.mjs";
import { cancellationLinksHash } from "./catalog-cancellation-link-audit.mjs";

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

  it("accepts a GET-fallback HTTP observation whose cancelled body is a partial prefix, but never a partial destination", async () => {
    const input = await fixture({ destinationHtml: `<main><h1>Target Membership</h1><p>To cancel your membership, open Account Settings and choose Cancel.</p><p>${"Membership terms and account disclosures. ".repeat(20)}</p></main>` });
    const prefix = Buffer.from("<!doctype html><html><head><title>Target Membership");
    input.http.captures = [
      { ...structuredClone(input.http.captures[0]), method: "HEAD", status: 405, receivedBytes: 0, retainedBytes: 0, sha256: await sha256(Buffer.alloc(0)), bodyBase64: "" },
      { ...structuredClone(input.http.captures[0]), method: "GET", status: 200, complete: false, receivedBytes: prefix.length, retainedBytes: prefix.length, sha256: await sha256(prefix), bodyBase64: prefix.toString("base64") },
    ];
    const profile = { brandPhrase: "target membership", actionPhrase: "to cancel your membership, open account settings and choose cancel." };
    expect(classifyRetainedCancellation({ ...input, ...profile })).toMatchObject({ supported: true });

    const mutatedPrefix = structuredClone(input);
    mutatedPrefix.http.captures[1].bodyBase64 = Buffer.from("<!doctype html><html><head><title>Other Membership").toString("base64");
    expect(() => classifyRetainedCancellation({ ...mutatedPrefix, ...profile })).toThrow("retained response integrity mismatch");

    const impossibleByteCount = structuredClone(input);
    impossibleByteCount.http.captures[1].receivedBytes = prefix.length - 1;
    expect(() => classifyRetainedCancellation({ ...impossibleByteCount, ...profile })).toThrow("incomplete retained response");

    const headIncomplete = structuredClone(input);
    headIncomplete.http.result.method = "HEAD";
    headIncomplete.http.captures = [{ ...headIncomplete.http.captures[1], method: "HEAD" }];
    expect(() => classifyRetainedCancellation({ ...headIncomplete, ...profile })).toThrow("incomplete HTTP terminal capture");

    const partialDestination = structuredClone(input);
    partialDestination.destination.captures[0].complete = false;
    expect(() => classifyRetainedCancellation({ ...partialDestination, ...profile })).toThrow("incomplete retained response");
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
  describe("structured FAQ adapter", () => {
    const filler = `<p>${"Membership benefits, delivery terms and account disclosures. ".repeat(12)}</p>`;
    const nextData = (pairs, extra = {}) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { modules: [{ faqs: pairs.map(([q, a]) => ({ question: { text: q }, answer: { text: a } })) }], ...extra } } })}</script>`;
    const page = (pairs, { brandVisible = true, extra } = {}) => `<html><head><title>Target Plus</title></head><body><main><h1>${brandVisible ? "Target+ membership" : "Membership"}</h1>${filler}<section><p aria-hidden="true">How do I cancel?</p><div class="expand-collapse-content"></div></section>${nextData(pairs, extra)}</main></body></html>`;
    const profile = { brandPhrase: "target+", questionPhrase: "how do i cancel", actionPhrase: "you can cancel from your target+ account page or contact customer care", forbiddenPhrases: ["rival+", "target+ student"] };
    const supportedPairs = [["What plans are available?", "Monthly or annual."], ["How do I cancel?", "You can cancel from your Target+ account page or contact customer care."]];

    it("reads question/answer pairs from Next.js page data and JSON-LD FAQPage only", () => {
      const html = page(supportedPairs) + `<script type="application/ld+json">${JSON.stringify({ "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Can I pause?", acceptedAnswer: { "@type": "Answer", text: "Yes." } }] })}</script><script>window.__x = {"question":{"text":"How do I cancel?"},"answer":{"text":"Untrusted inline script."}}</script>`;
      expect(extractStructuredFaqPairs(html)).toEqual([
        { container: "__NEXT_DATA__", pairs: supportedPairs.map(([question, answer]) => ({ question, answer })), truncated: false },
        { container: "ld+json", pairs: [{ question: "Can I pause?", answer: "Yes." }], truncated: false },
      ]);
      expect(extractStructuredFaqPairs("<script id=\"__NEXT_DATA__\" type=\"application/json\">{not json</script>")).toEqual([]);
    });

    it("accepts the exact collapsed FAQ pair bound to the brand and pins its hashes", async () => {
      const input = await fixture({ destinationHtml: page(supportedPairs), encoding: "gzip" });
      const result = classifyRetainedCancellationStructuredFaq({ ...input, ...profile });
      expect(result).toMatchObject({
        supported: true,
        reason: "PUBLIC_BRAND_AND_STRUCTURED_FAQ_CANCELLATION_INSTRUCTIONS",
        cancellationFlowProof: "NOT_REVIEWED",
        brandExcerpt: "target+",
        structuredFaq: { container: "__NEXT_DATA__", pairCount: 2, pairIndex: 1, question: "how do i cancel" },
      });
      expect(result.structuredFaq.questionHash).toMatch(/^[a-f0-9]{64}$/);
      expect(result.structuredFaq.answerHash).toMatch(/^[a-f0-9]{64}$/);
    });

    it("refuses missing, ambiguous, unbound, contradictory and sibling-product pairs", async () => {
      const cases = [
        [[["What plans are available?", "Monthly or annual."]], "STRUCTURED_FAQ_PAIR_NOT_FOUND"],
        [[...supportedPairs, ["How do I cancel a trial?", "Open your account page."]], "AMBIGUOUS_STRUCTURED_FAQ_PAIR"],
        [[["How do I cancel?", "Open your account page or contact customer care."]], "BRAND_NOT_BOUND_TO_STRUCTURED_FAQ_ANSWER"],
        [[["How do I cancel?", "You can cancel from your Target+ account page or contact customer care. Annual plans cannot be cancelled online."]], "CONTRADICTORY_STRUCTURED_FAQ_ANSWER"],
        [[["How do I cancel?", "You can cancel from your Target+ account page or contact customer care for Rival+ add-ons."]], "SIBLING_PRODUCT_IN_STRUCTURED_FAQ_PAIR"],
        [[["How do I cancel?", "Visit your Target+ account page for details."]], "CANCELLATION_ACTION_NOT_ESTABLISHED_IN_STRUCTURED_FAQ"],
      ];
      for (const [pairs, reason] of cases) {
        const input = await fixture({ destinationHtml: page(pairs) });
        expect(classifyRetainedCancellationStructuredFaq({ ...input, ...profile })).toMatchObject({ supported: false, reason, cancellationFlowProof: "NOT_REVIEWED" });
      }
      const unbranded = await fixture({ destinationHtml: page(supportedPairs, { brandVisible: false }) });
      expect(classifyRetainedCancellationStructuredFaq({ ...unbranded, ...profile })).toMatchObject({ supported: false, reason: "BRAND_NOT_ESTABLISHED_IN_VISIBLE_CONTENT" });
    });

    it("fails closed when the structured FAQ exceeds the pair or depth cap", async () => {
      const filler = Array.from({ length: 200 }, (_, index) => [`Question ${index}?`, `Answer ${index}.`]);
      const overflow = await fixture({ destinationHtml: page([...filler, ...supportedPairs]) });
      expect(extractStructuredFaqPairs(page([...filler, ...supportedPairs]))[0]).toMatchObject({ truncated: true });
      expect(classifyRetainedCancellationStructuredFaq({ ...overflow, ...profile })).toMatchObject({ supported: false, reason: "STRUCTURED_FAQ_TOO_LARGE_TO_PROVE_UNIQUE_PAIR" });
      let deep = { question: { text: "How do I cancel?" }, answer: { text: "You can cancel from your Target+ account page or contact customer care." } };
      for (let level = 0; level < 70; level += 1) deep = { nested: deep };
      const buried = await fixture({ destinationHtml: page(supportedPairs.slice(0, 1), { extra: { deep } }) });
      expect(classifyRetainedCancellationStructuredFaq({ ...buried, ...profile })).toMatchObject({ supported: false, reason: "STRUCTURED_FAQ_TOO_LARGE_TO_PROVE_UNIQUE_PAIR" });
    });

    it("refuses mutated retained bytes and a destination that differs from the HTTP observation", async () => {
      const mutated = await fixture({ destinationHtml: page(supportedPairs) });
      const bytes = Buffer.from(mutated.destination.captures[0].bodyBase64, "base64");
      bytes[bytes.length - 20] ^= 0x01;
      mutated.destination.captures[0].bodyBase64 = bytes.toString("base64");
      expect(() => classifyRetainedCancellationStructuredFaq({ ...mutated, ...profile })).toThrow("retained response integrity mismatch");

      const redirected = await fixture({ destinationHtml: page(supportedPairs) });
      redirected.http.result.finalUrl = "https://accounts.example.com/login";
      redirected.http.captures[0].sourceUrl = redirected.http.result.finalUrl;
      expect(classifyRetainedCancellationStructuredFaq({ ...redirected, ...profile })).toMatchObject({ supported: false, reason: "DESTINATION_DIFFERS_FROM_HTTP_OBSERVATION" });
      expect(() => classifyRetainedCancellationStructuredFaq({ ...redirected, ...profile, actionPhrase: "short" })).toThrow("invalid structured FAQ profile");
    });
  });

  describe("embedded article adapter", () => {
    const escapeAttribute = (value) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const shell = (initialData) => `<html><head><title>Help Center</title></head><body><div id="app"></div><script id="initial-data" type="text/plain" data-json="${escapeAttribute(JSON.stringify(initialData))}"></script><script src="/app.js"></script></body></html>`;
    const articleBody = (steps) => `<h4>What is Target Premium?</h4><p>Target Premium is a monthly subscription with perks.</p><h2>Cancel Subscription</h2><p>From the Target app home screen:</p><p>1. Tap Account.</p><p>2. Tap Wallet.</p><p>${steps}</p><p>${"Benefits remain in effect until the end of the current term. ".repeat(4)}</p>`;
    const article = (steps, title = "What is Target Premium?") => ({ template: "article", data: { article: { title, body: articleBody(steps) } } });
    const profile = { brandPhrase: "target premium", titlePhrase: "what is target premium", actionPhrase: "under subscriptions, tap target premium. 4. tap manage subscription", forbiddenPhrases: ["rival premium"] };
    const goodSteps = "3. Under Subscriptions, tap Target Premium. 4. Tap Manage Subscription. 5. Tap Yes, cancel to confirm.";

    it("reads only the Kustomer initial-data article payload", () => {
      expect(extractEmbeddedArticle(shell(article(goodSteps)))).toMatchObject({ container: "kustomer-initial-data", title: "What is Target Premium?" });
      expect(extractEmbeddedArticle(shell({ template: "category", data: { article: { title: "x", body: "y" } } }))).toBeNull();
      expect(extractEmbeddedArticle("<script id=\"initial-data\" data-json=\"{broken\"></script>")).toBeNull();
      expect(extractEmbeddedArticle("<script>window.__DATA__ = {template:'article'}</script>")).toBeNull();
    });

    it("accepts brand and action text from the decoded article and pins its hashes", async () => {
      const input = await fixture({ destinationHtml: shell(article(goodSteps)), encoding: "gzip" });
      const result = classifyRetainedCancellationEmbeddedArticle({ ...input, ...profile });
      expect(result).toMatchObject({
        supported: true,
        reason: "PUBLIC_BRAND_AND_EMBEDDED_ARTICLE_CANCELLATION_INSTRUCTIONS",
        cancellationFlowProof: "NOT_REVIEWED",
        embeddedArticle: { container: "kustomer-initial-data", title: "what is target premium" },
      });
      expect(result.embeddedArticle.bodyHash).toMatch(/^[a-f0-9]{64}$/);
      expect(result.embeddedArticle.textHash).toMatch(/^[a-f0-9]{64}$/);
      expect(result.embeddedArticle.actionWindow).toContain("tap manage subscription");
    });

    it("refuses missing, wrong-product, actionless, contradictory and sibling-naming articles", async () => {
      const cases = [
        [shell({ template: "article", data: {} }), "EMBEDDED_ARTICLE_NOT_FOUND"],
        [shell(article(goodSteps, "What is Target Basic?")), "EMBEDDED_ARTICLE_TITLE_DOES_NOT_NAME_PRODUCT"],
        [shell(article("3. Contact support for help.")), "CANCELLATION_ACTION_NOT_ESTABLISHED_IN_EMBEDDED_ARTICLE"],
        [shell(article("3. Under Subscriptions, tap Target Premium. 4. Tap Manage Subscription. Annual members cannot cancel in the app.")), "CONTRADICTORY_EMBEDDED_ARTICLE_INSTRUCTION"],
        [shell(article(`${goodSteps} Rival Premium members follow the same steps.`)), "SIBLING_PRODUCT_IN_EMBEDDED_ARTICLE"],
      ];
      for (const [html, reason] of cases) {
        const input = await fixture({ destinationHtml: html });
        expect(classifyRetainedCancellationEmbeddedArticle({ ...input, ...profile })).toMatchObject({ supported: false, reason, cancellationFlowProof: "NOT_REVIEWED" });
      }
    });

    it("refuses mutated retained bytes and a destination that differs from the HTTP observation", async () => {
      const mutated = await fixture({ destinationHtml: shell(article(goodSteps)) });
      const bytes = Buffer.from(mutated.destination.captures[0].bodyBase64, "base64");
      bytes[40] ^= 0x01;
      mutated.destination.captures[0].bodyBase64 = bytes.toString("base64");
      expect(() => classifyRetainedCancellationEmbeddedArticle({ ...mutated, ...profile })).toThrow("retained response integrity mismatch");

      const redirected = await fixture({ destinationHtml: shell(article(goodSteps)) });
      redirected.http.result.finalUrl = "https://accounts.example.com/login";
      redirected.http.captures[0].sourceUrl = redirected.http.result.finalUrl;
      expect(classifyRetainedCancellationEmbeddedArticle({ ...redirected, ...profile })).toMatchObject({ supported: false, reason: "DESTINATION_DIFFERS_FROM_HTTP_OBSERVATION" });
      expect(() => classifyRetainedCancellationEmbeddedArticle({ ...redirected, ...profile, titlePhrase: "x" })).toThrow("invalid embedded article profile");
    });
  });

  describe("artifact rebuild across a governed link replacement", () => {
    const supportedHtml = `<main><h1>Target Membership</h1><p>To cancel your membership, open Account Settings and choose Cancel.</p><p>${"Membership terms and account disclosures. ".repeat(20)}</p></main>`;
    const phrases = { brandPhrase: "target membership", actionPhrase: "to cancel your membership, open account settings and choose cancel." };
    const observation = (url, aliases, observedAt) => ({ url, aliases, observedAt, method: "HEAD", reachability: "REACHABLE", cancellationFlowProof: "NOT_REVIEWED", httpStatus: 200, finalUrl: url, finalHost: new URL(url).hostname, redirectCount: 0, redirectHosts: [new URL(url).hostname] });
    const artifactFor = (links, observations) => ({ schemaVersion: 1, catalogVersion: "2026-07-27.1", cancellationLinksHash: cancellationLinksHash(links), generatedAt: "2026-07-27T00:00:00.000Z", policy: {}, summary: {}, observations });

    it("drops the orphaned observation, admits the lead's first observation and recomputes the links hash", async () => {
      const oldLinks = { target: "https://example.com/account", other: "https://other.example.com/cancel" };
      const newLinks = { target: "https://example.com/cancel", other: "https://other.example.com/cancel" };
      const artifact = artifactFor(oldLinks, [observation("https://example.com/account", ["target"], "2026-07-27T00:00:00.000Z"), observation("https://other.example.com/cancel", ["other"], "2026-09-10T00:00:00.000Z")]);
      const lead = await fixture({ destinationHtml: supportedHtml });
      const built = buildRetainedCancellationArtifact({ artifact, links: newLinks, entries: [{ ...lead, ...phrases }], now: new Date("2026-09-11T12:00:00.000Z"), catalogVersion: "2026-09-11.1" });
      expect(built.artifact.cancellationLinksHash).toBe(cancellationLinksHash(newLinks));
      expect(built.artifact.catalogVersion).toBe("2026-09-11.1");
      expect(built.artifact.observations.map((row) => [row.url, row.observedAt])).toEqual([
        ["https://example.com/cancel", lead.http.result.observedAt],
        ["https://other.example.com/cancel", "2026-09-10T00:00:00.000Z"],
      ]);
      expect(built.reports[0]).toMatchObject({ supported: true, url: "https://example.com/cancel" });
    });

    it("still refuses to regress a newer observation and refuses an incomplete artifact", async () => {
      const links = { target: "https://example.com/cancel" };
      const lead = await fixture({ destinationHtml: supportedHtml });
      const newer = artifactFor(links, [observation("https://example.com/cancel", ["target"], "2026-09-12T00:00:00.000Z")]);
      expect(() => buildRetainedCancellationArtifact({ artifact: newer, links, entries: [{ ...lead, ...phrases }], now: new Date() })).toThrow("replace newer observation");
      const unsupported = await fixture({ destinationHtml: "<main><h1>Target Membership</h1><p>Sign in.</p></main>" });
      const empty = artifactFor(links, []);
      expect(() => buildRetainedCancellationArtifact({ artifact: empty, links, entries: [{ ...unsupported, ...phrases }], now: new Date() })).toThrow();
    });
  });

});
