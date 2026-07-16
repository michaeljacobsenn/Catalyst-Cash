/* Render per-page OG share cards from the current banner template.
   Writes 1200x630 PNGs to site/img; pass an output directory to also keep 2400x1260 source renders. */
const path = require("node:path");
const fs = require("node:fs");
const sharp = require("sharp");

const ROOT = "/Users/michaeljacobsen/Desktop/CatalystCash";
const ASSETS = path.join(ROOT, "docs/marketing/assets");
const TEMPLATE = path.join(ROOT, "scripts/templates/catalyst-social-banner-2026-07-16.html");
const SITE_IMG_OUT = path.join(ROOT, "site/img");
const RAW_OUT = process.argv[2] || "";
const CARD_RELEASE = process.env.PAGE_CARD_RELEASE || "20260716-3";
const selectedSlugs = new Set(
  (process.env.PAGE_CARD_SLUGS || "")
    .split(",")
    .map((slug) => slug.trim())
    .filter(Boolean),
);

const PAGES = {
  about: {
    category: "About the app",
    h1: 'One finance app built by a <span class="safe">real person</span>.',
    subhead: "Why Catalyst Cash exists, what it replaces, and why you are the customer instead of the product.",
    trust: ["One app instead of five", "Independent builder", "You pay, not advertisers"],
    url: "catalystcash.app/about",
    shot: "home.png",
    alt: "Catalyst Cash money snapshot screenshot",
  },
  compare: {
    category: "Compare money apps",
    h1: 'Budget, bills, rewards, and AI in <span class="safe">one place</span>.',
    subhead: "See how Catalyst Cash stacks up against Mint, YNAB, Monarch, Copilot, Rocket Money, and spreadsheets.",
    trust: ["Budget plus net worth", "Rewards built in", "Private by design"],
    url: "catalystcash.app/compare",
    shot: "best-card.png",
    alt: "Catalyst Cash best card picker screenshot",
  },
  cardpointers: {
    category: "CardPointers alternative",
    h1: 'Card rewards with the <span class="safe">budget</span> attached.',
    subhead: "Compare offer-first card tooling with Catalyst's safe-to-spend, bills, ledger, audits, and rewards loop.",
    trust: ["Offers vs whole week", "Best card in context", "Manual users count"],
    url: "catalystcash.app/compare/cardpointers",
    shot: "best-card.png",
    alt: "Catalyst Cash best card picker screenshot",
  },
  maxrewards: {
    category: "MaxRewards alternative",
    h1: 'Card rewards without <span class="safe">bank passwords</span>.',
    subhead: "Best-card guidance and welcome-bonus tracking inside a local-first budget, with Plaid optional.",
    trust: ["No credential scraping", "Manual-first fallback", "Rewards plus budget"],
    url: "catalystcash.app/compare/maxrewards",
    shot: "best-card.png",
    alt: "Catalyst Cash best card picker screenshot",
  },
  "rocket-money": {
    category: "Rocket Money alternative",
    h1: 'Keep the savings. Keep the <span class="safe">control</span>.',
    subhead: "Budget, renewals, ledger, rewards, and weekly audits without a percentage-of-savings fee.",
    trust: ["No savings toll", "Manual ledger control", "Renewals in context"],
    url: "catalystcash.app/compare/rocket-money",
    shot: "bills.png",
    alt: "Catalyst Cash recurring bills and subscription savings screenshot",
  },
  ynab: {
    category: "YNAB alternative",
    h1: 'Budget discipline plus the <span class="safe">swipe decision</span>.',
    subhead: "Safe-to-spend, card rewards, net worth, renewals, debt, and weekly action guidance in one iPhone workflow.",
    trust: ["Budget plus rewards", "Weekly action packet", "Local-first record"],
    url: "catalystcash.app/compare/ynab",
    shot: "budget.png",
    alt: "Catalyst Cash monthly budget status screenshot",
  },
  "simple-safe-to-spend-replacement": {
    category: "Simple replacement",
    h1: 'The safe-to-spend answer <span class="safe">rebuilt</span>.',
    subhead: "A bank-independent daily spending answer for former Simple users who miss Goals, Expenses, and calm.",
    trust: ["Bank-independent", "Bills first", "Manual or Plaid"],
    url: "catalystcash.app/simple-safe-to-spend-replacement",
    shot: "home.png",
    alt: "Catalyst Cash money snapshot screenshot",
  },
  "budget-without-linking-your-bank": {
    category: "Manual budgeting",
    h1: 'Budget without linking your <span class="safe">bank</span>.',
    subhead: "Manual-first budgeting, bills, ledger, cards, renewals, audits, and Ask AI, with bank sync optional.",
    trust: ["Manual entry works", "Plaid optional", "No data selling"],
    url: "catalystcash.app/budget-without-linking-your-bank",
    shot: "budget.png",
    alt: "Catalyst Cash manual budget status screenshot",
  },
  faq: {
    category: "Questions answered",
    h1: 'Switching, privacy, sync, and Pro <span class="safe">explained</span>.',
    subhead: "Straight answers about what Catalyst Cash does, what stays private, how syncing works, and what the paid plan adds.",
    trust: ["Clear switching path", "Privacy boundaries", "Free and Pro details"],
    url: "catalystcash.app/faq",
    shot: "ask-ai.png",
    alt: "Catalyst Cash Ask AI screenshot",
  },
  guide: {
    category: "Setup guide",
    h1: 'Set up your <span class="safe">weekly money rhythm</span>.',
    subhead: "Import or enter balances, check bills and debts, review the audit, and use Ask AI when the plan gets messy.",
    trust: ["Start with the basics", "Review each week", "Ask focused questions"],
    url: "catalystcash.app/guide",
    shot: "audit-result.png",
    alt: "Catalyst Cash weekly audit results screenshot",
  },
  privacy: {
    category: "Privacy policy",
    h1: 'Your financial record <span class="safe">stays close to you</span>.',
    subhead: "Local-first storage, no data selling, optional Plaid, scrubbed AI requests, secure storage, and encrypted backup choices.",
    trust: ["Local-first core", "No data selling", "Scrubbed AI requests"],
    url: "catalystcash.app/privacy",
    shot: "backup.png",
    alt: "Catalyst Cash encrypted backup controls screenshot",
  },
  ref: {
    category: "Referral invite",
    h1: 'You were <span class="safe">invited</span> to Catalyst Cash.',
    subhead: "Join the privacy-first iPhone money system with Today Brief, Spend Check, weekly audits, bills, rewards, and Ask AI.",
    trust: ["Useful free tier", "Referral ready", "Private by design"],
    url: "catalystcash.app/ref",
    shot: "home.png",
    alt: "Catalyst Cash money snapshot screenshot",
  },
  security: {
    category: "Security overview",
    h1: 'Trust and data controls in <span class="safe">plain English</span>.',
    subhead: "Understand what stays on device, what leaves for services, how AI requests are routed, and how deletion works.",
    trust: ["Device-first record", "Clear service boundaries", "User deletion controls"],
    url: "catalystcash.app/security",
    shot: "backup.png",
    alt: "Catalyst Cash encrypted backup controls screenshot",
  },
  trust: {
    category: "Trust Center",
    h1: 'What stays local, what leaves, and what we <span class="safe">refuse</span>.',
    subhead: "Local-first records, optional Plaid, scrubbed AI context, encrypted backup, and no savings tolls.",
    trust: ["Plain boundaries", "No bank passwords", "No data selling"],
    url: "catalystcash.app/trust",
    shot: "backup.png",
    alt: "Catalyst Cash encrypted backup controls screenshot",
  },
  terms: {
    category: "Terms of service",
    h1: 'Software terms, subscriptions, and <span class="safe">AI limits</span>.',
    subhead: "Read the usage terms for Catalyst Cash, including educational AI output, subscriptions, disclaimers, and dispute terms.",
    trust: ["Educational software", "Subscription details", "Plain limits"],
    url: "catalystcash.app/terms",
    shot: "home.png",
    alt: "Catalyst Cash money snapshot screenshot",
  },
};

// Page headlines run longer than the homepage's, so give the og variant more room.
const PAGE_CARD_CSS = `
  body[data-variant="og"] h1 { font-size: 118px; }
  body[data-variant="og"] .subhead { font-size: 36px; margin-top: 34px; }
`;

function buildPageHtml(template, cfg) {
  let html = template;
  html = html.replace(
    '<div class="category">Daily money system</div>',
    `<div class="category">${cfg.category}</div>`,
  );
  html = html.replace(
    "<h1>Know what&rsquo;s <span class=\"safe\">safe to spend</span>.</h1>",
    `<h1>${cfg.h1}</h1>`,
  );
  html = html.replace(
    /<p class="subhead">[^<]*<\/p>/,
    `<p class="subhead">${cfg.subhead}</p>`,
  );
  html = html.replace(
    /<div class="trust-item">Privacy-first<\/div>\s*<div class="trust-item">No data selling<\/div>\s*<div class="trust-item">Optional bank sync<\/div>/,
    cfg.trust.map((t) => `<div class="trust-item">${t}</div>`).join("\n      "),
  );
  html = html.replace(
    '<div class="url"><b>catalystcash.app</b> &nbsp;·&nbsp; on the App Store</div>',
    `<div class="url"><b>${cfg.url}</b> &nbsp;·&nbsp; on the App Store</div>`,
  );
  html = html.replace(
    'src="../../../site/img/shots/home.png" alt="Catalyst Cash money snapshot screenshot"',
    `src="../../../site/img/shots/${cfg.shot}" alt="${cfg.alt}"`,
  );
  html = html.replace("</style>", `${PAGE_CARD_CSS}</style>`);
  return html;
}

async function assertImagesLoaded(page, slug) {
  const broken = await page.locator("img").evaluateAll((images) =>
    images
      .filter((image) => !image.complete || image.naturalWidth === 0 || image.naturalHeight === 0)
      .map((image) => image.getAttribute("src") || "(missing src)"),
  );
  if (broken.length) {
    throw new Error(`${slug} card has broken images: ${broken.join(", ")}`);
  }
}

async function main() {
  fs.mkdirSync(SITE_IMG_OUT, { recursive: true });
  if (RAW_OUT) fs.mkdirSync(RAW_OUT, { recursive: true });
  const template = fs.readFileSync(TEMPLATE, "utf8");
  const { chromium } = require(path.join(ROOT, "node_modules/@playwright/test"));
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 2400, height: 1260 }, deviceScaleFactor: 1 });

  for (const [slug, cfg] of Object.entries(PAGES)) {
    if (selectedSlugs.size && !selectedSlugs.has(slug)) continue;
    const shotPath = path.join(SITE_IMG_OUT, "shots", cfg.shot);
    if (!fs.existsSync(shotPath)) {
      throw new Error(`${slug} card screenshot does not exist: ${shotPath}`);
    }
    const tempPath = path.join(ASSETS, `.tmp-card-${slug}.html`);
    fs.writeFileSync(tempPath, buildPageHtml(template, cfg));
    try {
      await page.goto(`file://${tempPath}?v=og`, { waitUntil: "networkidle" });
      await page.waitForTimeout(250);
      await assertImagesLoaded(page, slug);
      const screenshot = await page.screenshot({ type: "png" });
      if (RAW_OUT) {
        fs.writeFileSync(path.join(RAW_OUT, `share-${slug}-dark-${CARD_RELEASE}-2400.png`), screenshot);
      }
      await sharp(screenshot)
        .resize(1200, 630)
        .png()
        .toFile(path.join(SITE_IMG_OUT, `share-${slug}-dark-${CARD_RELEASE}.png`));
      console.log(`Rendered ${slug}`);
    } finally {
      fs.unlinkSync(tempPath);
    }
  }

  // Render the homepage through the same temp directory as page cards so its
  // relative icon and screenshot paths resolve consistently.
  if (!selectedSlugs.size || selectedSlugs.has("home")) {
    const tempPath = path.join(ASSETS, ".tmp-card-home.html");
    fs.writeFileSync(tempPath, template);
    try {
      await page.goto(`file://${tempPath}?v=og`, { waitUntil: "networkidle" });
      await page.waitForTimeout(250);
      await assertImagesLoaded(page, "home");
      const screenshot = await page.screenshot({ type: "png" });
      if (RAW_OUT) {
        fs.writeFileSync(path.join(RAW_OUT, `share-home-dark-${CARD_RELEASE}-2400.png`), screenshot);
      }
      await sharp(screenshot)
        .resize(1200, 630)
        .png()
        .toFile(path.join(SITE_IMG_OUT, `share-home-dark-${CARD_RELEASE}.png`));
      console.log("Rendered home");
    } finally {
      fs.unlinkSync(tempPath);
    }
  }

  await browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
