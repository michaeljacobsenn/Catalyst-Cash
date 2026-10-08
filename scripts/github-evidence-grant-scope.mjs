import { createHash } from "node:crypto";

// Pure qualification data. This module issues no grant and opens no transport.
export const GITHUB_EVIDENCE_GRANT_ID = "github-evidence-only-20261008";
export const GITHUB_EVIDENCE_RECEIPT_SHA256 = "41dfe8e9f005b6ce79916e316cfe6977695bd89267725ac1f71839d29b4f7b66";
export const GITHUB_EVIDENCE_PREFIX_SHA256 = "05f66c364c09f01a2979220118b5c70ab20e0db82c65b569dbc87fd40f43aecd";
export const GITHUB_EVIDENCE_WINDOW = Object.freeze({
  effectiveFrom: "2026-10-08T20:26:46.000Z", expiresAt: "2026-10-09T20:26:46.000Z",
});
export const GITHUB_EVIDENCE_LIMITS = Object.freeze({
  baseline: 884, policy: 8, issuer: 20, aggregate: 28, maximumResulting: 912,
  operating: 913, overall: 1250, freshnessReservation: 103,
});
const targets = [
  {
    "id": "policy:0",
    "group": "policy",
    "url": "https://platform.openai.com/docs/guides/your-data",
    "allowedHosts": [
      "platform.openai.com"
    ],
    "maximumStarts": 2
  },
  {
    "id": "policy:1",
    "group": "policy",
    "url": "https://plaid.com/legal/",
    "allowedHosts": [
      "plaid.com"
    ],
    "maximumStarts": 2
  },
  {
    "id": "policy:2",
    "group": "policy",
    "url": "https://www.revenuecat.com/privacy/",
    "allowedHosts": [
      "www.revenuecat.com"
    ],
    "maximumStarts": 2
  },
  {
    "id": "policy:3",
    "group": "policy",
    "url": "https://www.apple.com/legal/privacy/data/en/location-services/",
    "allowedHosts": [
      "www.apple.com"
    ],
    "maximumStarts": 2
  },
  {
    "id": "issuer:0",
    "group": "issuer",
    "url": "https://www.alliantcreditunion.org/images/uploads/files/CashbackVisaSignatureProgramTermsConditions.pdf",
    "allowedHosts": [
      "www.alliantcreditunion.org"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:1",
    "group": "issuer",
    "url": "https://www.citi.com/credit-cards/aadvantage-mile-up-credit-card",
    "allowedHosts": [
      "citi.com",
      "www.cardbenefits.citi.com",
      "www.citi.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:2",
    "group": "issuer",
    "url": "https://www.becu.org/everyday-banking/credit-card/low-rate-credit-card",
    "allowedHosts": [
      "www.becu.org"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:3",
    "group": "issuer",
    "url": "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-business-credit-card",
    "allowedHosts": [
      "citi.com",
      "www.cardbenefits.citi.com",
      "www.citi.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:4",
    "group": "issuer",
    "url": "https://www.citi.com/credit-cards/citi-costco-anywhere-visa-credit-card",
    "allowedHosts": [
      "citi.com",
      "www.cardbenefits.citi.com",
      "www.citi.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:5",
    "group": "issuer",
    "url": "https://www.fnbo.com/personal-banking/credit-cards",
    "allowedHosts": [
      "www.card.fnbo.com",
      "www.fnbo.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:6",
    "group": "issuer",
    "url": "https://creditcards.chase.com/small-business-credit-cards/ink-business-preferred",
    "allowedHosts": [
      "chase.com",
      "creditcards.chase.com",
      "media.chase.com",
      "www.chase.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:7",
    "group": "issuer",
    "url": "https://www.citi.com/credit-cards/citi-llbean-credit-card",
    "allowedHosts": [
      "citi.com",
      "www.cardbenefits.citi.com",
      "www.citi.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:8",
    "group": "issuer",
    "url": "https://www.onepay.com/credit-card",
    "allowedHosts": [
      "www.onepay.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:9",
    "group": "issuer",
    "url": "https://www.paypal.com/us/digital-wallet/manage-money/paypal-cashback-mastercard",
    "allowedHosts": [
      "www.paypal.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:10",
    "group": "issuer",
    "url": "https://creditcards.chase.com/cash-back-credit-cards/amazon-prime-rewards",
    "allowedHosts": [
      "chase.com",
      "creditcards.chase.com",
      "media.chase.com",
      "www.chase.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:11",
    "group": "issuer",
    "url": "https://creditcards.chase.com/travel-credit-cards/southwest/plus",
    "allowedHosts": [
      "chase.com",
      "creditcards.chase.com",
      "media.chase.com",
      "www.chase.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:12",
    "group": "issuer",
    "url": "https://creditcards.chase.com/travel-credit-cards/southwest/priority",
    "allowedHosts": [
      "chase.com",
      "creditcards.chase.com",
      "media.chase.com",
      "www.chase.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:13",
    "group": "issuer",
    "url": "https://www.synchrony.com/financing/synchrony-mastercards",
    "allowedHosts": [
      "www.synchrony.com"
    ],
    "maximumStarts": 5
  },
  {
    "id": "issuer:14",
    "group": "issuer",
    "url": "https://www.capitalone.com/credit-cards/t-mobile/",
    "allowedHosts": [
      "capitalone.com",
      "www.capitalone.com"
    ],
    "maximumStarts": 5
  }
];
export const GITHUB_EVIDENCE_TARGETS = Object.freeze(targets.map(target => Object.freeze({
  ...target, allowedHosts: Object.freeze([...target.allowedHosts]),
})));
export const githubEvidenceHash = bytes => createHash("sha256").update(bytes).digest("hex");

export function githubEvidenceTarget(id) {
  const target = GITHUB_EVIDENCE_TARGETS.find(entry => entry.id === id);
  if (!target) throw new TypeError("GITHUB_EVIDENCE_TARGET_UNAPPROVED");
  return target;
}

export function grantedGitHubRedirect(target, currentUrl, location) {
  if (!GITHUB_EVIDENCE_TARGETS.includes(target) || typeof location !== "string" || !location
    || location.length > 2048 || /[\r\n]/.test(location)) throw new TypeError("GITHUB_EVIDENCE_REDIRECT_INVALID");
  const url = new URL(location, currentUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.hash
    || (url.port && url.port !== "443") || !target.allowedHosts.includes(url.hostname)
    || /(?:^|\/)(?:login|signin|checkout|purchase)(?:\/|$)/i.test(url.pathname)) {
    throw new TypeError("GITHUB_EVIDENCE_REDIRECT_OUTSIDE_SCOPE");
  }
  return url.href;
}
