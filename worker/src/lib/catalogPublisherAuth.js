// Proves a request came from the daily catalog job on the Mac.
//
// The job holds a P-256 private key in the Keychain; the Worker holds only the public half. The
// signature covers the method, path, time and exact body, so a captured request cannot be altered or
// replayed later. The key can submit catalogs and nothing else.

const CONTEXT = "CatalystCash/catalog-publisher/v1";
const MAX_CLOCK_DIFFERENCE_MS = 5 * 60 * 1000;

function decodeBase64Url(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("publisher_base64url_invalid");
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function catalogPublisherMessage({ method, pathname, time, body }) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)));
  const bodyHash = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return new TextEncoder().encode([CONTEXT, method, pathname, time, bodyHash].join("\n"));
}

/** Returns null when the request is authentic, otherwise a reason code. Fails closed. */
export async function catalogPublisherAuthError({ request, url, body, env, now = Date.now() }) {
  const publicKey = String(env?.CATALOG_PUBLISHER_PUBLIC_KEY || "").trim();
  if (!publicKey || publicKey === "UNSET") return "publisher_key_not_configured";
  const time = request.headers.get("X-Catalog-Publisher-Time") || "";
  const signature = request.headers.get("X-Catalog-Publisher-Signature") || "";
  const sentAt = Date.parse(time);
  if (!Number.isFinite(sentAt) || new Date(sentAt).toISOString() !== time
    || Math.abs(now - sentAt) > MAX_CLOCK_DIFFERENCE_MS) return "publisher_time_invalid";
  try {
    const signatureBytes = decodeBase64Url(signature);
    if (signatureBytes.byteLength !== 64) return "publisher_signature_invalid";
    const key = await crypto.subtle.importKey(
      "spki", decodeBase64Url(publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"],
    );
    const message = await catalogPublisherMessage({ method: request.method, pathname: url.pathname, time, body });
    const valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signatureBytes, message);
    return valid ? null : "publisher_signature_invalid";
  } catch {
    return "publisher_signature_invalid";
  }
}
