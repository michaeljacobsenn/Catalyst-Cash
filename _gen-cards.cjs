const { chromium } = require("playwright");
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = __dirname;
const siteImg = path.join(root, "site", "img");
const docsAssets = path.join(root, "docs", "marketing", "assets");

const stamp = "20260607";
const brand = {
  name: "Catalyst Cash",
  tag: "Private iPhone finance app",
  url: "catalystcash.app",
  icon: path.join(root, "assets", "icon.png"),
  phoneMain: path.join(siteImg, "app-dashboard-20260526.png"),
  phoneAudit: path.join(siteImg, "app-audit-result-20260526.png"),
  phoneAi: path.join(siteImg, "app-askai-20260526.png"),
  phoneBackup: path.join(siteImg, "app-backup-20260526.png"),
  phoneCashflow: path.join(siteImg, "app-cashflow.png"),
};

const pages = [
  {
    id: "home",
    category: "Daily money system",
    title: "Know what your money can handle today.",
    subhead: "Daily spend guidance, weekly audits, bills, rewards, Ask AI, and private backup in one iPhone app.",
    trust: ["Open before spending", "Audit every week", "No data selling"],
    caption: [
      ["Daily", "Spend room"],
      ["Weekly", "Audit signal"],
      ["Private", "Ask AI"],
    ],
    urlPath: "",
  },
  {
    id: "about",
    category: "About the app",
    title: "One finance app built by a real person.",
    subhead: "Why Catalyst Cash exists, what it replaces, and why you are the customer instead of the product.",
    trust: ["One app instead of five", "Independent builder", "You pay, not advertisers"],
    caption: [
      ["Story", "Why I built it"],
      ["Model", "No data selling"],
      ["Focus", "Useful decisions"],
    ],
    urlPath: "about",
  },
  {
    id: "compare",
    category: "Compare money apps",
    title: "Budget, bills, rewards, and AI in one place.",
    subhead: "See how Catalyst Cash stacks up against Mint, YNAB, Monarch, Copilot, Rocket Money, and spreadsheets.",
    trust: ["Budget plus net worth", "Rewards built in", "Private by design"],
    caption: [
      ["Versus", "Budget apps"],
      ["Versus", "Subscription apps"],
      ["Versus", "Spreadsheets"],
    ],
    urlPath: "compare",
  },
  {
    id: "guide",
    category: "Setup guide",
    title: "Set up your weekly money rhythm.",
    subhead: "Import or enter balances, check bills and debts, review the audit, and use Ask AI when the plan gets messy.",
    trust: ["Start with the basics", "Review each week", "Ask focused questions"],
    caption: [
      ["Step 1", "Add accounts"],
      ["Step 2", "Run audit"],
      ["Step 3", "Plan moves"],
    ],
    urlPath: "guide",
  },
  {
    id: "faq",
    category: "Questions answered",
    title: "Switching, privacy, sync, and Pro explained.",
    subhead: "Straight answers about what Catalyst Cash does, what stays private, how syncing works, and what the paid plan adds.",
    trust: ["Clear switching path", "Privacy boundaries", "Free and Pro details"],
    caption: [
      ["FAQ", "Switching"],
      ["FAQ", "Privacy"],
      ["FAQ", "Pricing"],
    ],
    urlPath: "faq",
  },
  {
    id: "privacy",
    category: "Privacy policy",
    title: "Your financial record stays close to you.",
    subhead: "Local-first storage, no data selling, optional Plaid, scrubbed AI requests, secure storage, and encrypted backup choices.",
    trust: ["Local-first core", "No data selling", "Scrubbed AI requests"],
    caption: [
      ["Policy", "Data storage"],
      ["Controls", "Plaid optional"],
      ["Backup", "Encrypted paths"],
    ],
    urlPath: "privacy",
    phones: ["phoneMain", "phoneAi", "phoneBackup"],
  },
  {
    id: "security",
    category: "Security overview",
    title: "Trust and data controls in plain English.",
    subhead: "Understand what stays on device, what leaves for services, how AI requests are routed, and how deletion works.",
    trust: ["Device-first record", "Clear service boundaries", "User deletion controls"],
    caption: [
      ["Security", "Boundaries"],
      ["AI", "Proxy routing"],
      ["User", "Controls"],
    ],
    urlPath: "security",
  },
  {
    id: "terms",
    category: "Terms of service",
    title: "Software terms, subscriptions, and AI limits.",
    subhead: "Read the usage terms for Catalyst Cash, including educational AI output, subscriptions, disclaimers, and dispute terms.",
    trust: ["Educational software", "Subscription details", "Plain limits"],
    caption: [
      ["Terms", "Use of app"],
      ["Billing", "Subscriptions"],
      ["AI", "Limitations"],
    ],
    urlPath: "terms",
    phones: ["phoneAudit", "phoneMain", "phoneAi"],
  },
  {
    id: "ref",
    category: "Referral invite",
    title: "You were invited to Catalyst Cash.",
    subhead: "Join the privacy-first iPhone money system with Today Brief, Spend Check, weekly audits, bills, rewards, and Ask AI.",
    trust: ["Useful free tier", "Referral ready", "Private by design"],
    caption: [
      ["Invite", "Join"],
      ["Free", "Daily basics"],
      ["Pro", "More depth"],
    ],
    urlPath: "ref",
  },
];

function fileUrl(filePath) {
  return `file://${filePath}`;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function assetUrl(key) {
  return fileUrl(brand[key]);
}

function renderHtml(page, options = {}) {
  const dark = options.dark !== false;
  const compact = options.compact === true;
  const phones = page.phones || ["phoneAudit", "phoneMain", "phoneAi"];
  const pathText = page.urlPath ? `${brand.url}/${page.urlPath}` : brand.url;

  const theme = dark
    ? {
        paper: "#071018",
        paper2: "#101a26",
        ink: "#f6fbff",
        muted: "#9aa8b6",
        line: "rgba(186, 204, 220, 0.18)",
        card: "rgba(10, 18, 29, 0.78)",
        grid: "rgba(202, 221, 236, 0.075)",
        grid2: "rgba(202, 221, 236, 0.055)",
        glow: "rgba(35, 221, 139, 0.2)",
        bg: "linear-gradient(132deg, #04070d 0%, #09131e 46%, #101924 100%)",
      }
    : {
        paper: "#f3f6f2",
        paper2: "#e8eee8",
        ink: "#071018",
        muted: "#54616d",
        line: "rgba(7, 16, 24, 0.14)",
        card: "rgba(243, 246, 242, 0.78)",
        grid: "rgba(7, 16, 24, 0.08)",
        grid2: "rgba(7, 16, 24, 0.06)",
        glow: "rgba(35, 221, 139, 0.18)",
        bg: "linear-gradient(132deg, #fbfcf8 0%, #eef4ee 46%, #dfe9e6 100%)",
      };

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(page.title)}</title>
  <style>
    :root {
      --paper: ${theme.paper};
      --paper-2: ${theme.paper2};
      --ink: ${theme.ink};
      --muted: ${theme.muted};
      --line: ${theme.line};
      --card: ${theme.card};
      --grid: ${theme.grid};
      --grid-2: ${theme.grid2};
      --mint: #23dd8b;
      --blue: #3a92ff;
      --violet: #815cff;
    }

    * { box-sizing: border-box; }
    html, body {
      width: 100%;
      height: 100%;
      margin: 0;
      overflow: hidden;
      background: var(--paper);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
      letter-spacing: 0;
    }

    .banner {
      position: relative;
      width: 100vw;
      height: 100vh;
      overflow: hidden;
      color: var(--ink);
      background:
        linear-gradient(90deg, var(--grid) 1px, transparent 1px),
        linear-gradient(var(--grid-2) 1px, transparent 1px),
        radial-gradient(circle at 76% 42%, ${theme.glow}, transparent 30%),
        ${theme.bg};
      background-size: 112px 112px, 112px 112px, auto, auto;
    }

    .banner::before {
      content: "";
      position: absolute;
      inset: ${compact ? "28px" : "54px"};
      border: 1px solid var(--line);
      border-radius: ${compact ? "28px" : "36px"};
      pointer-events: none;
    }

    .topline {
      position: absolute;
      left: ${compact ? "74px" : "132px"};
      top: ${compact ? "54px" : "116px"};
      z-index: 5;
      display: flex;
      align-items: center;
      gap: ${compact ? "14px" : "22px"};
      color: var(--ink);
    }

    .topline img {
      width: ${compact ? "56px" : "68px"};
      height: ${compact ? "56px" : "68px"};
      border-radius: ${compact ? "14px" : "18px"};
      box-shadow: 0 14px 38px rgba(0, 0, 0, 0.28);
    }

    .topline strong {
      font-size: ${compact ? "30px" : "34px"};
      line-height: 1;
      font-weight: 850;
    }

    .topline span {
      width: 1px;
      height: ${compact ? "26px" : "34px"};
      background: var(--line);
    }

    .topline em {
      color: var(--muted);
      font-size: ${compact ? "18px" : "21px"};
      font-style: normal;
      font-weight: 750;
      white-space: nowrap;
    }

    .copy {
      position: absolute;
      left: ${compact ? "74px" : "132px"};
      top: ${compact ? "148px" : "260px"};
      z-index: 5;
      width: min(1040px, 47vw);
    }

    .category {
      display: inline-flex;
      align-items: center;
      gap: ${compact ? "10px" : "14px"};
      margin-bottom: ${compact ? "18px" : "34px"};
      color: var(--ink);
      font-size: ${compact ? "18px" : "23px"};
      font-weight: 850;
      text-transform: uppercase;
      letter-spacing: 0.08em;
    }

    .category::before {
      content: "";
      width: ${compact ? "48px" : "58px"};
      height: ${compact ? "9px" : "10px"};
      border-radius: 999px;
      background: linear-gradient(90deg, var(--mint), var(--blue), var(--violet));
    }

    h1 {
      margin: 0;
      max-width: ${compact ? "900px" : "980px"};
      color: var(--ink);
      font-size: ${compact ? "88px" : "128px"};
      line-height: 0.94;
      font-weight: 900;
      letter-spacing: 0;
      text-wrap: balance;
    }

    .subhead {
      margin: ${compact ? "20px" : "40px"} 0 0;
      max-width: ${compact ? "840px" : "890px"};
      color: ${dark ? "#c8d3dd" : "#22303c"};
      font-size: ${compact ? "29px" : "39px"};
      line-height: 1.18;
      font-weight: 690;
      text-wrap: balance;
    }

    .trust-strip {
      position: absolute;
      left: ${compact ? "74px" : "132px"};
      bottom: ${compact ? "82px" : "148px"};
      z-index: 6;
      display: grid;
      grid-template-columns: repeat(3, max-content);
      gap: ${compact ? "18px" : "26px"};
      align-items: center;
    }

    .trust-item {
      display: grid;
      grid-template-columns: ${compact ? "12px" : "16px"} max-content;
      gap: ${compact ? "9px" : "12px"};
      align-items: center;
      color: var(--ink);
      font-size: ${compact ? "18px" : "24px"};
      font-weight: 800;
    }

    .trust-item::before {
      content: "";
      width: ${compact ? "12px" : "16px"};
      height: ${compact ? "12px" : "16px"};
      border-radius: 50%;
      background: var(--mint);
      box-shadow: 0 0 0 ${compact ? "5px" : "6px"} rgba(35, 221, 139, 0.12);
    }

    .url {
      position: absolute;
      left: ${compact ? "74px" : "132px"};
      bottom: ${compact ? "38px" : "88px"};
      z-index: 6;
      color: var(--muted);
      font-size: ${compact ? "19px" : "25px"};
      font-weight: 760;
    }

    .device-field {
      position: absolute;
      right: ${compact ? "26px" : "70px"};
      top: ${compact ? "26px" : "92px"};
      width: ${compact ? "1240px" : "1200px"};
      height: ${compact ? "820px" : "1250px"};
      z-index: 4;
    }

    .device-field::before {
      content: "";
      position: absolute;
      right: 42px;
      top: ${compact ? "140px" : "226px"};
      width: ${compact ? "860px" : "930px"};
      height: ${compact ? "500px" : "650px"};
      border-radius: 999px;
      background: linear-gradient(135deg, rgba(35, 221, 139, 0.24), rgba(58, 146, 255, 0.16));
      filter: blur(${compact ? "28px" : "38px"});
      opacity: 0.78;
    }

    .phone {
      position: absolute;
      margin: 0;
      padding: ${compact ? "9px" : "14px"};
      border-radius: ${compact ? "38px" : "58px"};
      background: linear-gradient(145deg, #4b5866, #0b1017 20%, #05070c 72%, #263240);
      box-shadow:
        0 44px 94px rgba(0, 0, 0, 0.34),
        0 0 0 1px rgba(255, 255, 255, 0.24),
        inset 0 0 0 2px rgba(255, 255, 255, 0.08);
    }

    .phone img {
      display: block;
      width: 100%;
      border-radius: ${compact ? "29px" : "43px"};
      background: #02050b;
    }

    .phone.main {
      right: ${compact ? "292px" : "290px"};
      top: ${compact ? "40px" : "76px"};
      width: ${compact ? "374px" : "486px"};
      z-index: 4;
      transform: rotate(0.8deg);
    }

    .phone.audit {
      right: ${compact ? "650px" : "694px"};
      top: ${compact ? "172px" : "268px"};
      width: ${compact ? "292px" : "366px"};
      z-index: 2;
      transform: rotate(-7.5deg);
    }

    .phone.ai {
      right: ${compact ? "36px" : "26px"};
      top: ${compact ? "190px" : "286px"};
      width: ${compact ? "278px" : "352px"};
      z-index: 1;
      transform: rotate(7deg);
    }

    .caption {
      position: absolute;
      right: ${compact ? "72px" : "104px"};
      bottom: ${compact ? "48px" : "84px"};
      z-index: 5;
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      width: ${compact ? "860px" : "800px"};
      border-top: 1px solid var(--line);
      border-bottom: 1px solid var(--line);
      background: var(--card);
    }

    .caption div {
      min-height: ${compact ? "86px" : "104px"};
      padding: ${compact ? "16px 20px" : "20px 24px"};
      border-right: 1px solid var(--line);
    }

    .caption div:last-child { border-right: 0; }

    .caption small {
      display: block;
      margin-bottom: 8px;
      color: var(--muted);
      font-size: ${compact ? "12px" : "14px"};
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.12em;
    }

    .caption span {
      color: var(--ink);
      font-size: ${compact ? "20px" : "23px"};
      line-height: 1.05;
      font-weight: 860;
    }
  </style>
</head>
<body>
  <main class="banner" aria-label="Catalyst Cash social preview">
    <header class="topline">
      <img src="${fileUrl(brand.icon)}" alt="" />
      <strong>${escapeHtml(brand.name)}</strong>
      <span aria-hidden="true"></span>
      <em>${escapeHtml(brand.tag)}</em>
    </header>

    <section class="copy">
      <div class="category">${escapeHtml(page.category)}</div>
      <h1>${escapeHtml(page.title)}</h1>
      <p class="subhead">${escapeHtml(page.subhead)}</p>
    </section>

    <section class="trust-strip" aria-label="Highlights">
      ${page.trust.map((item) => `<div class="trust-item">${escapeHtml(item)}</div>`).join("")}
    </section>

    <div class="url">${escapeHtml(pathText)}</div>

    <section class="device-field" aria-label="Catalyst Cash app screenshots">
      <figure class="phone audit">
        <img src="${assetUrl(phones[0])}" alt="" />
      </figure>
      <figure class="phone main">
        <img src="${assetUrl(phones[1])}" alt="" />
      </figure>
      <figure class="phone ai">
        <img src="${assetUrl(phones[2])}" alt="" />
      </figure>
    </section>

    <aside class="caption">
      ${page.caption
        .map(([label, value]) => `<div><small>${escapeHtml(label)}</small><span>${escapeHtml(value)}</span></div>`)
        .join("")}
    </aside>
  </main>
</body>
</html>`;
}

async function render(page, output, viewport, options) {
  const tempFile = path.join(os.tmpdir(), `catalyst-social-${page.id}-${viewport.width}x${viewport.height}-${Date.now()}.html`);
  fs.writeFileSync(tempFile, renderHtml(page, options));
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
  });
  const tab = await context.newPage();
  await tab.goto(fileUrl(tempFile), { waitUntil: "networkidle" });
  await tab.screenshot({ path: output, type: "png" });
  await context.close();
  fs.rmSync(tempFile, { force: true });
  console.log(`wrote ${path.relative(root, output)}`);
}

let browser;

(async () => {
  browser = await chromium.launch();
  const home = pages.find((page) => page.id === "home");

  await render(home, path.join(siteImg, `catalyst-social-banner-dark-${stamp}.png`), { width: 2560, height: 1440 }, { dark: true });
  await render(home, path.join(docsAssets, `catalyst-social-banner-dark-2560x1440.png`), { width: 2560, height: 1440 }, { dark: true });
  await render(home, path.join(siteImg, `x-header-dark-${stamp}.png`), { width: 3000, height: 1000 }, { dark: true, compact: true });
  await render(home, path.join(docsAssets, `catalyst-social-banner-x-header-dark-3000x1000.png`), { width: 3000, height: 1000 }, { dark: true, compact: true });

  for (const page of pages) {
    await render(page, path.join(siteImg, `share-${page.id}-dark-${stamp}.png`), { width: 2400, height: 1260 }, { dark: true, compact: true });
  }
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close();
  });
