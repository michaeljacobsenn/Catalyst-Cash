const SITE_FACTS = Object.freeze({
  brandName: "Catalyst Cash",
  appStoreUrl: "https://apps.apple.com/us/app/catalyst-cash/id6759579655",
  discordCommunityUrl: "https://discord.gg/uyKGmZj5cE",
  supportEmail: "support@catalystcash.app",
  footerBrandLine: "The private money app for people who like owning their own numbers.",
  assetVersion: "20260726-ux-unification",
});

const DISCORD_SYMBOL_PATH =
  "M37.1937 0C36.6265 1.0071 36.1172 2.04893 35.6541 3.11392C31.2553 2.45409 26.7754 2.45409 22.365 3.11392C21.9136 2.04893 21.3926 1.0071 20.8254 0C16.6928 0.70613 12.6644 1.94475 8.84436 3.69271C1.27372 14.9098 -0.775214 25.8374 0.243466 36.6146C4.67704 39.8906 9.6431 42.391 14.9333 43.9884C16.1256 42.391 17.179 40.6893 18.0819 38.9182C16.3687 38.2815 14.7133 37.4828 13.1274 36.5567C13.5442 36.2557 13.9493 35.9432 14.3429 35.6422C23.6384 40.0179 34.4039 40.0179 43.711 35.6422C44.1046 35.9663 44.5097 36.2789 44.9264 36.5567C43.3405 37.4943 41.6852 38.2815 39.9604 38.9298C40.8633 40.7009 41.9167 42.4025 43.109 44C48.3992 42.4025 53.3653 39.9137 57.7988 36.6377C59.0027 24.1358 55.7383 13.3007 49.1748 3.70429C45.3663 1.95633 41.3379 0.717706 37.2053 0.0231518L37.1937 0ZM19.3784 29.9816C16.5192 29.9816 14.1461 27.3886 14.1461 24.1821C14.1461 20.9755 16.4266 18.371 19.3669 18.371C22.3071 18.371 24.6455 20.9871 24.5992 24.1821C24.5529 27.377 22.2956 29.9816 19.3784 29.9816ZM38.6639 29.9816C35.7931 29.9816 33.4431 27.3886 33.4431 24.1821C33.4431 20.9755 35.7236 18.371 38.6639 18.371C41.6042 18.371 43.9309 20.9871 43.8846 24.1821C43.8383 27.377 41.581 29.9816 38.6639 29.9816Z";

const NAV_LINKS = Object.freeze([
  { href: "/about.html", label: "About" },
  { href: "/compare.html", label: "Compare" },
  { href: "/guide.html", label: "Guide" },
  { href: "/faq.html", label: "FAQ" },
  { href: "/security.html", label: "Security" },
]);

const FOOTER_LEGAL = Object.freeze({
  default:
    "Catalyst Cash provides AI-generated educational information only and is not tax, legal, investment,\n" +
    "                or financial advice. Copyright 2026 Catalyst Cash. All rights reserved.",
  home:
    "App screens shown with sample demo data. Catalyst Cash provides AI-generated educational information\n" +
    "                only and is not tax, legal, investment, or financial advice. Copyright 2026 Catalyst Cash. All rights\n" +
    "                reserved.",
  competitors:
    "Catalyst Cash provides AI-generated educational information only and is not tax, legal, investment,\n" +
    "                or financial advice. App names and trademarks belong to their respective owners and do not imply\n" +
    "                endorsement. Copyright 2026 Catalyst Cash. All rights reserved.",
});

const SITE_PAGES = Object.freeze([
  { source: "404.html" },
  { source: "index.html", shell: { footerLegal: "home" } },
  {
    source: "about.html",
    destination: "about/index.html",
    shell: { currentNav: "About", footerLegal: "default" },
  },
  {
    source: "budget-without-linking-your-bank.html",
    destination: "budget-without-linking-your-bank/index.html",
    shell: { currentNav: "Compare", footerLegal: "competitors", includeTrust: true },
  },
  {
    source: "compare.html",
    destination: "compare/index.html",
    shell: { currentNav: "Compare", footerLegal: "competitors" },
  },
  {
    source: "compare/cardpointers.html",
    destination: "compare/cardpointers/index.html",
    shell: { currentNav: "Compare", footerLegal: "competitors", includeTrust: true },
  },
  {
    source: "compare/maxrewards.html",
    destination: "compare/maxrewards/index.html",
    shell: { currentNav: "Compare", footerLegal: "competitors", includeTrust: true },
  },
  {
    source: "compare/rocket-money.html",
    destination: "compare/rocket-money/index.html",
    shell: { currentNav: "Compare", footerLegal: "competitors", includeTrust: true },
  },
  {
    source: "compare/ynab.html",
    destination: "compare/ynab/index.html",
    shell: { currentNav: "Compare", footerLegal: "competitors", includeTrust: true },
  },
  {
    source: "faq.html",
    destination: "faq/index.html",
    shell: { currentNav: "FAQ", footerLegal: "competitors" },
  },
  {
    source: "guide.html",
    destination: "guide/index.html",
    shell: { currentNav: "Guide", footerLegal: "default" },
  },
  {
    source: "privacy.html",
    destination: "privacy/index.html",
    shell: { footerLegal: "default" },
  },
  { source: "ref.html", destination: "ref/index.html" },
  {
    source: "security.html",
    destination: "security/index.html",
    shell: { currentNav: "Security", footerLegal: "default" },
  },
  {
    source: "simple-safe-to-spend-replacement.html",
    destination: "simple-safe-to-spend-replacement/index.html",
    shell: { currentNav: "Compare", footerLegal: "competitors", includeTrust: true },
  },
  {
    source: "terms.html",
    destination: "terms/index.html",
    shell: { footerLegal: "default" },
  },
  {
    source: "trust.html",
    destination: "trust/index.html",
    shell: { currentNav: "Security", footerLegal: "competitors", includeTrust: true },
  },
]);

function renderDiscordSymbol() {
  return `<svg viewBox="0 0 59 44" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="${DISCORD_SYMBOL_PATH}" fill="currentColor"/></svg>`;
}

function renderNav({ currentNav } = {}) {
  const links = NAV_LINKS.map(({ href, label }) => {
    const current = label === currentNav ? ' aria-current="page"' : "";
    return `                <a href="${href}"${current}>${label}</a>`;
  }).join("\n");

  return `    <!-- site-shell:nav:start -->
    <nav class="site-nav" aria-label="Main navigation">
        <div class="wrap nav-inner">
            <a href="/" class="brand">
                <img src="/icon-192.png" alt="" width="34" height="34" />
                ${SITE_FACTS.brandName}
            </a>
            <button class="hamburger" id="hamburger-btn" aria-label="Toggle navigation menu" aria-controls="nav-links" aria-expanded="false">
                <span></span><span></span><span></span>
            </button>
            <div class="nav-links" id="nav-links">
${links}
                <a href="${SITE_FACTS.discordCommunityUrl}" target="_blank" rel="noopener noreferrer" class="nav-discord" data-discord-community-link="nav" aria-label="Join the Catalyst Cash Discord community">${renderDiscordSymbol()}<span>Discord</span></a>
                <a href="${SITE_FACTS.appStoreUrl}" class="nav-cta">Get the app</a>
            </div>
        </div>
    </nav>
    <!-- site-shell:nav:end -->`;
}

function renderFooter({ footerLegal = "default", includeTrust = false } = {}) {
  const legal = FOOTER_LEGAL[footerLegal];
  if (!legal) throw new Error(`Unknown footer legal variant: ${footerLegal}`);

  const trustLink = includeTrust ? '                    <a href="/trust.html">Trust Center</a>\n' : "";

  return `    <!-- site-shell:footer:start -->
    <footer class="site-footer">
        <div class="wrap">
            <div class="footer-grid">
                <div class="footer-brand">
                    <a href="/" class="brand">
                        <img src="/icon-192.png" alt="" width="34" height="34" />
                        ${SITE_FACTS.brandName}
                    </a>
                    <p>${SITE_FACTS.footerBrandLine}</p>
                </div>
                <div class="footer-col">
                    <h3>Product</h3>
                    <a href="/#how">How it works</a>
                    <a href="/#pricing">Pricing</a>
                    <a href="/compare.html">Compare</a>
                    <a href="/about.html">About</a>
                </div>
                <div class="footer-col">
                    <h3>Resources</h3>
                    <a href="/guide.html">Guide</a>
                    <a href="/faq.html">FAQ</a>
${trustLink}                    <a href="/security.html">Security</a>
                    <a href="/privacy.html">Privacy Policy</a>
                    <a href="/terms.html">Terms of Service</a>
                </div>
                <div class="footer-col">
                    <h3>Support</h3>
                    <a href="mailto:${SITE_FACTS.supportEmail}">${SITE_FACTS.supportEmail}</a>
                    <a href="${SITE_FACTS.discordCommunityUrl}" target="_blank" rel="noopener noreferrer" class="footer-discord" data-discord-community-link="footer" aria-label="Join the Catalyst Cash Discord community">${renderDiscordSymbol()}<span>Join Discord</span></a>
                    <a href="${SITE_FACTS.appStoreUrl}">Download on the App Store</a>
                </div>
            </div>
            <p class="footer-legal">
                ${legal}
            </p>
        </div>
    </footer>
    <!-- site-shell:footer:end -->`;
}

function replaceGeneratedBlock(html, name, fallbackPattern, rendered) {
  const markerPattern = new RegExp(
    `    <!-- site-shell:${name}:start -->[\\s\\S]*?    <!-- site-shell:${name}:end -->`
  );
  const pattern = markerPattern.test(html) ? markerPattern : fallbackPattern;
  if (!pattern.test(html)) throw new Error(`Could not find ${name} block to generate.`);
  return html.replace(pattern, rendered);
}

function applySiteShell(html, shell) {
  let generated = replaceGeneratedBlock(
    html,
    "nav",
    / {4}<nav class="site-nav"[\s\S]*? {4}<\/nav>/,
    renderNav(shell)
  );
  generated = replaceGeneratedBlock(
    generated,
    "footer",
    / {4}<footer class="site-footer"[\s\S]*? {4}<\/footer>/,
    renderFooter(shell)
  );
  return generated;
}

function applyAssetVersion(html) {
  return html
    .replace(/href="\/style\.css(?:\?v=[^"]*)?"/g, `href="/style.css?v=${SITE_FACTS.assetVersion}"`)
    .replace(/src="\/main\.js(?:\?v=[^"]*)?"/g, `src="/main.js?v=${SITE_FACTS.assetVersion}"`);
}

function assertGeneratedShell(html, page) {
  if (!page.shell) return;

  for (const marker of [
    "site-shell:nav:start",
    "site-shell:nav:end",
    "site-shell:footer:start",
    "site-shell:footer:end",
  ]) {
    if (html.split(marker).length !== 2) {
      throw new Error(`${page.source} must contain exactly one ${marker} marker.`);
    }
  }

  const currentMatches = html.match(/aria-current="page"/g) || [];
  const expectedCurrentCount = page.shell.currentNav ? 1 : 0;
  if (currentMatches.length !== expectedCurrentCount) {
    throw new Error(`${page.source} has an invalid active navigation state.`);
  }

  if (!html.includes('data-discord-community-link="nav"') || !html.includes('data-discord-community-link="footer"')) {
    throw new Error(`${page.source} is missing a generated Discord community link.`);
  }
}

module.exports = {
  SITE_FACTS,
  SITE_PAGES,
  applyAssetVersion,
  applySiteShell,
  assertGeneratedShell,
};
