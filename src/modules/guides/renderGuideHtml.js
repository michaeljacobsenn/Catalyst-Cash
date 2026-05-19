import {
  DARK_TOKENS,
  LIGHT_TOKENS,
  SHARED_TOKENS,
} from "../constants.js";
import {
  COMMON_QUESTIONS,
  FINANCE_LOGIC_CARDS,
  FIRST_ACTION_STEPS,
  FREE_UPGRADE_CARDS,
  GUIDE_BADGES,
  PAYWALL_FEATURES,
  PLAN_FACTS,
  PRICING_FACTS,
  PRIVACY_CARDS,
  PRO_PLAYBOOK,
  TAB_GUIDE_CARDS,
  WORKFLOW_STEPS,
} from "./guideData.js";

const PAGE_CONFIG = {
  free: {
    eyebrow: "Free Guide",
    lead:
      "A friendly walkthrough of your weekly audit, spending tools, rewards, and everything you need to feel confident from day one.",
    secondaryCta: true,
  },
  pro: {
    eyebrow: "Pro Guide",
    lead:
      "Your walkthrough for the full experience: more accounts, deeper AI, transaction tools, and the complete audit archive.",
    secondaryCta: false,
  },
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderStat(label, value) {
  return `
    <div class="stat-card">
      <div class="stat-label">${escapeHtml(label)}</div>
      <div class="stat-value">${escapeHtml(value)}</div>
    </div>
  `;
}

function renderStatus(status, pageTier) {
  const label = GUIDE_BADGES[status] || status;
  const tone = status === "pro" ? "status-pro" : status === "split" ? "status-split" : status === "native" ? "status-native" : "status-all";
  const locked = pageTier === "free" && status === "pro" ? " status-locked" : "";
  return `<span class="status-pill ${tone}${locked}">${escapeHtml(label)}</span>`;
}

function renderCard(card, pageTier) {
  const locked = pageTier === "free" && card.status === "pro";
  return `
    <article class="info-card${locked ? " info-card-locked" : ""}">
      <div class="card-top">
        <h3>${escapeHtml(card.title)}</h3>
        ${renderStatus(card.status || "all", pageTier)}
      </div>
      <p>${escapeHtml(card.body)}</p>
    </article>
  `;
}

function renderStep(step, index) {
  return `
    <div class="step-row">
      <div class="step-index">${index + 1}</div>
      <div>
        <h3>${escapeHtml(step.title)}</h3>
        <p>${escapeHtml(step.body)}</p>
      </div>
    </div>
  `;
}

function renderMatrixRow(row) {
  return `
    <div class="matrix-row">
      <div class="matrix-label"><span>${escapeHtml(row.icon)}</span>${escapeHtml(row.label)}</div>
      <div class="matrix-free">${escapeHtml(row.free)}</div>
      <div class="matrix-pro">${escapeHtml(row.pro)}</div>
    </div>
  `;
}

function renderFaq(item) {
  return `
    <details class="faq-item">
      <summary>${escapeHtml(item.question)}</summary>
      <p>${escapeHtml(item.answer)}</p>
    </details>
  `;
}

function renderCallout(pageTier) {
  if (pageTier !== "free") return "";
  return `
    <section class="panel upgrade-panel">
      <div class="section-head">
        <div>
          <span class="section-kicker">Why People Upgrade</span>
          <h2>Pro gives you the full picture and smarter tools to act on it</h2>
        </div>
        <button class="cta-button" type="button" data-upgrade="true">See Pro options</button>
      </div>
      <div class="card-grid">
        ${FREE_UPGRADE_CARDS.map(card => renderCard({ ...card, status: "pro" }, pageTier)).join("")}
      </div>
      <div class="price-strip">
        <span>${escapeHtml(PRICING_FACTS.monthly)}</span>
        <span>${escapeHtml(PRICING_FACTS.yearly)} (${escapeHtml(PRICING_FACTS.trial)})</span>
        <span>${escapeHtml(PRICING_FACTS.lifetime)}</span>
      </div>
    </section>
  `;
}

function renderTierSpecificSection(pageTier) {
  if (pageTier === "free") return renderCallout(pageTier);

  return `
    <section class="panel">
      <div class="section-head">
        <div>
          <span class="section-kicker">Pro Tips</span>
          <h2>Get the most out of your Pro subscription</h2>
        </div>
      </div>
      <div class="steps-list">
        ${PRO_PLAYBOOK.map(renderStep).join("")}
      </div>
    </section>
  `;
}

function px(value) {
  return `${value}px`;
}

function renderThemeVars(tokens) {
  const { radius, font } = SHARED_TOKENS;

  return `
      --bg: ${tokens.bg.base};
      --bg2: ${tokens.bg.elevated};
      --panel: ${tokens.bg.glass};
      --card: ${tokens.bg.card};
      --surface: ${tokens.bg.surface};
      --surface-hover: ${tokens.bg.hover};
      --border: ${tokens.border.default};
      --border-subtle: ${tokens.border.subtle};
      --border-focus: ${tokens.border.focus};
      --text: ${tokens.text.primary};
      --text2: ${tokens.text.secondary};
      --text3: ${tokens.text.dim};
      --text-muted: ${tokens.text.muted};
      --text-prominent: ${tokens.text.prominent};
      --accent: ${tokens.accent.primary};
      --accent-dim: ${tokens.accent.primaryDim};
      --accent-soft: ${tokens.accent.primarySoft};
      --accent-glow: ${tokens.accent.primaryGlow};
      --success: ${tokens.status.green};
      --success-soft: ${tokens.status.greenDim};
      --info: ${tokens.status.blue};
      --info-soft: ${tokens.status.blueDim};
      --warning: ${tokens.status.amber};
      --warning-soft: ${tokens.status.amberDim};
      --danger: ${tokens.status.red};
      --danger-soft: ${tokens.status.redDim};
      --purple: ${tokens.status.purple};
      --purple-soft: ${tokens.status.purpleDim};
      --shadow-sm: ${tokens.shadow.sm};
      --shadow-card: ${tokens.shadow.card};
      --shadow-elevated: ${tokens.shadow.elevated};
      --shadow-glow: ${tokens.shadow.glow};
      --shadow: ${tokens.shadow.elevated};
      --radius-sm: ${px(radius.sm)};
      --radius-md: ${px(radius.md)};
      --radius-lg: ${px(radius.lg)};
      --radius-xl: ${px(radius.xl)};
      --font-sans: ${font.sans};
      --font-display: ${font.display};
      --font-mono: ${font.mono};`;
}

function renderGuideCss() {
  return `
    :root {${renderThemeVars(DARK_TOKENS)}
      color-scheme: dark;
    }
    html[data-theme="light"] {${renderThemeVars(LIGHT_TOKENS)}
      color-scheme: light;
    }
    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      font-family: var(--font-sans);
      background:
        radial-gradient(circle at 50% -18%, var(--accent-glow) 0%, transparent 38%),
        linear-gradient(180deg, var(--bg2) 0%, var(--bg) 42%, var(--bg) 100%);
      color: var(--text);
      line-height: 1.5;
      padding-bottom: 72px;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      pointer-events: none;
      background:
        linear-gradient(90deg, color-mix(in srgb, var(--text) 5%, transparent) 1px, transparent 1px),
        linear-gradient(180deg, color-mix(in srgb, var(--text) 5%, transparent) 1px, transparent 1px);
      background-size: 28px 28px;
      mask-image: linear-gradient(180deg, rgba(0,0,0,0.42), transparent 76%);
      opacity: 0.16;
    }
    .shell {
      width: min(768px, calc(100vw - 24px));
      margin: 0 auto;
      position: relative;
      z-index: 1;
    }
    .hero {
      padding: 14px 0 0;
    }
    .hero-panel,
    .panel {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      box-shadow: var(--shadow-card);
    }
    .hero-panel {
      overflow: hidden;
      position: relative;
      background: linear-gradient(180deg, var(--card), var(--bg2));
    }
    .hero-panel::after {
      content: "";
      position: absolute;
      inset: 0;
      background:
        linear-gradient(135deg, var(--accent-dim) 0%, transparent 48%),
        radial-gradient(circle at 16% 0%, var(--accent-glow) 0%, transparent 42%);
      pointer-events: none;
    }
    .hero-top {
      padding: clamp(15px, 2.4vw, 18px);
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(174px, 0.42fr);
      gap: 12px;
      position: relative;
      z-index: 1;
      border-bottom: 1px solid var(--border-subtle);
    }
    .eyebrow-row {
      display: contents;
    }
    .eyebrow {
      display: inline-flex;
      align-items: center;
      justify-self: flex-start;
      gap: 8px;
      padding: 7px 12px;
      border-radius: 999px;
      border: 1px solid var(--border-focus);
      background: var(--accent-dim);
      color: var(--accent);
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .eyebrow-sub {
      grid-column: 2;
      align-self: start;
      justify-self: stretch;
      display: flex;
      align-items: flex-start;
      justify-content: flex-end;
      padding: 10px 12px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-subtle);
      background: linear-gradient(180deg, var(--surface), var(--card));
      color: var(--text3);
      font-family: var(--font-mono);
      font-size: 11px;
      letter-spacing: 0;
      text-transform: uppercase;
      text-align: right;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text) 6%, transparent);
    }
    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: clamp(36px, 8vw, 44px);
      line-height: 0.98;
      letter-spacing: 0;
      max-width: 22ch;
      color: var(--text-prominent);
      font-weight: 950;
      text-shadow: 0 2px 18px var(--accent-glow);
    }
    .hero-copy {
      grid-column: 1 / -1;
      display: grid;
      gap: 8px;
      max-width: none;
    }
    .hero-copy p,
    .panel p,
    .step-row p,
    .faq-item p,
    .coming-card p,
    .info-card p {
      margin: 0;
      color: var(--text2);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.45;
    }
    .hero-actions {
      grid-column: 1 / -1;
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      padding-top: 2px;
    }
    .cta-button,
    .ghost-button,
    .nav-chip {
      appearance: none;
      border: none;
      cursor: pointer;
      text-decoration: none;
      font: inherit;
      transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), background 180ms cubic-bezier(0.16, 1, 0.3, 1), border-color 180ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 180ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .cta-button {
      min-height: 36px;
      padding: 8px 13px;
      border-radius: var(--radius-md);
      background: var(--accent);
      color: #fff;
      font-weight: 800;
      box-shadow: var(--shadow-glow);
    }
    .cta-button:hover,
    .ghost-button:hover,
    .nav-chip:hover {
      transform: translateY(-1px);
      border-color: var(--border-focus);
    }
    .ghost-button {
      min-height: 36px;
      padding: 8px 13px;
      border-radius: var(--radius-md);
      background: var(--surface-hover);
      color: var(--text);
      border: 1px solid var(--border);
    }
    .hero-stats {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 8px;
      background: transparent;
      padding: 12px;
      position: relative;
      z-index: 1;
    }
    .stat-card {
      min-width: 0;
      display: grid;
      gap: 4px;
      background: linear-gradient(180deg, var(--surface), var(--card));
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      padding: 10px 11px;
      min-height: 104px;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text) 6%, transparent);
    }
    .stat-label {
      font-family: var(--font-mono);
      font-size: 10px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--text3);
      font-weight: 850;
      line-height: 1.35;
    }
    .stat-value {
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 950;
      line-height: 1.3;
      color: var(--text-prominent);
      font-variant-numeric: tabular-nums;
      font-feature-settings: "tnum" 1;
    }
    .chip-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 12px 0 0;
    }
    .nav-chip {
      display: inline-flex;
      align-items: center;
      padding: 8px 12px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--text2);
      font-size: 12px;
      box-shadow: var(--shadow-sm);
    }
    .content {
      display: grid;
      gap: 12px;
      margin-top: 12px;
    }
    .panel {
      padding: clamp(15px, 2.4vw, 18px);
      margin-bottom: 2px;
    }
    .section-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 12px;
      flex-wrap: wrap;
    }
    .section-kicker {
      display: inline-block;
      color: var(--accent);
      font-family: var(--font-mono);
      font-size: 10px;
      letter-spacing: 0.07em;
      text-transform: uppercase;
      margin-bottom: 7px;
      font-weight: 850;
    }
    h2 {
      margin: 0;
      font-family: var(--font-display);
      font-size: clamp(20px, 4vw, 24px);
      letter-spacing: 0;
      line-height: 1.14;
      color: var(--text-prominent);
      font-weight: 900;
    }
    .card-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }
    .info-card {
      background: linear-gradient(180deg, var(--surface), var(--card));
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      padding: 14px;
      min-height: 124px;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text) 6%, transparent);
    }
    .info-card-locked {
      background: linear-gradient(180deg, var(--card), var(--warning-soft));
      border-color: color-mix(in srgb, var(--warning) 34%, var(--border));
    }
    .card-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 8px;
    }
    .card-top h3,
    .step-row h3,
    .coming-card h3 {
      margin: 0;
      font-size: 15px;
      letter-spacing: 0;
      color: var(--text);
      line-height: 1.25;
    }
    .status-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 25px;
      padding: 5px 9px;
      border-radius: 999px;
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .status-all {
      color: var(--success);
      background: var(--success-soft);
      border: 1px solid color-mix(in srgb, var(--success) 32%, transparent);
    }
    .status-pro {
      color: var(--warning);
      background: var(--warning-soft);
      border: 1px solid color-mix(in srgb, var(--warning) 32%, transparent);
    }
    .status-split {
      color: var(--info);
      background: var(--info-soft);
      border: 1px solid color-mix(in srgb, var(--info) 32%, transparent);
    }
    .status-native {
      color: var(--purple);
      background: var(--purple-soft);
      border: 1px solid color-mix(in srgb, var(--purple) 32%, transparent);
    }
    .steps-list {
      display: grid;
      gap: 0;
    }
    .step-row {
      display: grid;
      grid-template-columns: 42px minmax(0, 1fr);
      gap: 12px;
      align-items: flex-start;
      padding: 12px 0;
      border-top: 1px solid var(--border-subtle);
    }
    .step-row:first-child {
      border-top: none;
      padding-top: 0;
    }
    .step-index {
      width: 42px;
      height: 42px;
      border-radius: var(--radius-md);
      display: grid;
      place-items: center;
      background: var(--accent-dim);
      border: 1px solid var(--border-focus);
      color: var(--accent);
      font-weight: 800;
      font-family: var(--font-mono);
    }
    .matrix {
      overflow: hidden;
      border-radius: var(--radius-lg);
      border: 1px solid var(--border-subtle);
      background: linear-gradient(180deg, var(--surface), var(--card));
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text) 6%, transparent);
    }
    .matrix-header,
    .matrix-row {
      display: grid;
      grid-template-columns: minmax(0, 1.8fr) minmax(110px, 0.8fr) minmax(130px, 0.9fr);
      gap: 10px;
      align-items: center;
      padding: 12px 14px;
    }
    .matrix-header {
      background: var(--surface-hover);
      font-family: var(--font-mono);
      font-size: 11px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--text3);
    }
    .matrix-row {
      border-top: 1px solid var(--border-subtle);
      font-size: 13px;
      background: color-mix(in srgb, var(--card) 84%, transparent);
    }
    .matrix-label {
      display: flex;
      align-items: center;
      gap: 9px;
      font-weight: 700;
      color: var(--text);
    }
    .matrix-free { color: var(--text2); }
    .matrix-pro {
      color: var(--accent);
      font-weight: 700;
    }
    .price-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 2px;
    }
    .price-strip span {
      padding: 8px 10px;
      border-radius: 999px;
      border: 1px solid var(--border-focus);
      background: var(--accent-dim);
      color: var(--accent);
      font-size: 12px;
      font-family: var(--font-mono);
    }
    .faq-list {
      display: grid;
      gap: 10px;
    }
    .faq-item {
      border-radius: var(--radius-md);
      border: 1px solid var(--border-subtle);
      background: linear-gradient(180deg, var(--surface), var(--card));
      padding: 13px 15px;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text) 6%, transparent);
    }
    .faq-item summary {
      cursor: pointer;
      font-weight: 700;
      color: var(--text);
      list-style: none;
    }
    .faq-item summary::-webkit-details-marker { display: none; }
    .faq-item p { margin-top: 10px; }
    .coming-grid {
      margin-top: 14px;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }
    .coming-card {
      border-radius: var(--radius-md);
      border: 1px solid var(--border-subtle);
      background: linear-gradient(180deg, var(--surface), var(--card));
      padding: 15px;
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text) 6%, transparent);
    }
    .coming-icon {
      width: 42px;
      height: 42px;
      border-radius: var(--radius-md);
      display: grid;
      place-items: center;
      margin-bottom: 12px;
      background: var(--accent-dim);
      color: var(--accent);
      font-size: 20px;
    }
    .footer {
      text-align: center;
      padding: 18px 10px 0;
      color: var(--text3);
      font-size: 11px;
      line-height: 1.6;
    }
    .footer strong {
      color: var(--text2);
    }
    @media (max-width: 900px) {
      .hero-stats,
      .card-grid,
      .coming-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 640px) {
      .shell {
        width: min(100vw - 14px, 960px);
      }
      .hero-top,
      .panel {
        padding: 16px;
      }
      .hero-top {
        grid-template-columns: 1fr;
      }
      .eyebrow-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .eyebrow-sub,
      .hero-copy,
      .hero-actions {
        grid-column: auto;
      }
      .eyebrow-sub {
        grid-row: auto;
        justify-content: flex-start;
        text-align: left;
      }
      .hero-stats,
      .card-grid,
      .coming-grid,
      .matrix-header,
      .matrix-row {
        grid-template-columns: 1fr;
      }
      .matrix-header {
        gap: 4px;
      }
      .matrix-row {
        gap: 6px;
      }
      .matrix-free::before,
      .matrix-pro::before {
        display: inline-block;
        margin-right: 8px;
        font-family: var(--font-mono);
        font-size: 10px;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text3);
      }
      .matrix-free::before { content: "Free"; }
      .matrix-pro::before { content: "Pro"; }
    }
  `;
}

export function renderGuideHtml(pageTier = "free") {
  const tier = pageTier === "pro" ? "pro" : "free";
  const page = PAGE_CONFIG[tier];
  const plan = PLAN_FACTS[tier];
  const oppositePlan = PLAN_FACTS[tier === "free" ? "pro" : "free"];

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light dark" />
  <meta name="theme-color" content="${escapeHtml(DARK_TOKENS.bg.base)}" />
  <title>Catalyst Cash ${tier === "pro" ? "Pro" : "Free"} Guide</title>
  <script>
    (function () {
      var requestedTheme = new URLSearchParams(window.location.search).get("theme");
      var prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
      document.documentElement.dataset.theme = requestedTheme === "light" || (!requestedTheme && prefersLight) ? "light" : "dark";
    })();
  </script>
  <style>
${renderGuideCss().trimEnd()}
  </style>
</head>
<body>
  <div class="shell">
    <header class="hero">
      <div class="hero-panel">
        <div class="hero-top">
          <div class="eyebrow-row">
            <span class="eyebrow">${escapeHtml(page.eyebrow)}</span>
            <span class="eyebrow-sub">${escapeHtml(plan.badge)} · ${escapeHtml(plan.label)}</span>
          </div>
          <div class="hero-copy">
            <h1>${escapeHtml(plan.heroTitle)}</h1>
            <p>${escapeHtml(plan.heroBody)}</p>
            <p>${escapeHtml(page.lead)}</p>
          </div>
          <div class="hero-actions">
            <a class="ghost-button" href="#start">${tier === "free" ? "What to set up first" : "Best setup order"}</a>
            ${page.secondaryCta ? `<button class="cta-button" type="button" data-upgrade="true">See what Pro unlocks</button>` : `<a class="ghost-button" href="#matrix">Plan differences</a>`}
          </div>
        </div>
        <div class="hero-stats">
          ${renderStat("Audit access", plan.audits)}
          ${renderStat("Ask AI", plan.chats)}
          ${renderStat("AI models", plan.models)}
          ${renderStat("Plaid", plan.plaid)}
          ${renderStat("History", plan.history)}
        </div>
      </div>
      <nav class="chip-row" aria-label="Guide sections">
        <a class="nav-chip" href="#start">Start</a>
        <a class="nav-chip" href="#workflow">Weekly use</a>
        <a class="nav-chip" href="#tabs">Surfaces</a>
        <a class="nav-chip" href="#matrix">Plans</a>
        <a class="nav-chip" href="#logic">What it looks at</a>
        <a class="nav-chip" href="#privacy">Privacy</a>
        <a class="nav-chip" href="#faq">Questions</a>
      </nav>
    </header>

    <main class="content">
      <section class="panel" id="start">
        <div class="section-head">
          <div>
            <span class="section-kicker">Start Here</span>
            <h2>Get set up in under 5 minutes</h2>
          </div>
        </div>
        <div class="steps-list">
          ${FIRST_ACTION_STEPS.map(renderStep).join("")}
        </div>
      </section>

      <section class="panel" id="workflow">
        <div class="section-head">
          <div>
            <span class="section-kicker">Weekly Rhythm</span>
            <h2>A simple routine that keeps you ahead</h2>
          </div>
        </div>
        <div class="steps-list">
          ${WORKFLOW_STEPS.map(renderStep).join("")}
        </div>
      </section>

      <section class="panel" id="tabs">
        <div class="section-head">
          <div>
            <span class="section-kicker">What Each Tab Does</span>
            <h2>Everything has a purpose, and here's a quick tour</h2>
          </div>
        </div>
        <div class="card-grid">
          ${TAB_GUIDE_CARDS.map(card => renderCard(card, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="matrix">
        <div class="section-head">
          <div>
            <span class="section-kicker">Plans</span>
            <h2>Free gets you started. Pro gives you the full picture.</h2>
          </div>
          <div class="price-strip">
            <span>${escapeHtml(PRICING_FACTS.monthly)}</span>
            <span>${escapeHtml(PRICING_FACTS.yearly)}</span>
            <span>${escapeHtml(PRICING_FACTS.lifetime)}</span>
          </div>
        </div>
        <div class="matrix">
          <div class="matrix-header">
            <div>Feature</div>
            <div>Free</div>
            <div>Pro</div>
          </div>
          ${PAYWALL_FEATURES.map(renderMatrixRow).join("")}
        </div>
        <p style="margin-top:16px;">Free gives you everything you need to get started. Pro adds broader account coverage, stronger AI, full transaction tools, and enough history to see whether your decisions are actually working over time.</p>
      </section>

      <section class="panel" id="logic">
        <div class="section-head">
          <div>
            <span class="section-kicker">How Catalyst Thinks</span>
            <h2>The signals behind every recommendation</h2>
          </div>
        </div>
        <div class="card-grid">
          ${FINANCE_LOGIC_CARDS.map(card => renderCard({ ...card, status: "all" }, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="privacy">
        <div class="section-head">
          <div>
            <span class="section-kicker">Privacy & Security</span>
            <h2>Your data stays on your device. Here's exactly how.</h2>
          </div>
        </div>
        <div class="card-grid">
          ${PRIVACY_CARDS.map(card => renderCard(card, tier)).join("")}
        </div>
      </section>

      ${renderTierSpecificSection(tier)}

      <section class="panel" id="faq">
        <div class="section-head">
          <div>
            <span class="section-kicker">Common Questions</span>
            <h2>Quick answers to things people usually ask</h2>
          </div>
        </div>
        <div class="faq-list">
          ${COMMON_QUESTIONS.map(renderFaq).join("")}
          ${tier === "free" ? renderFaq({
            question: "What am I upgrading from and to?",
            answer: `You currently have ${PLAN_FACTS.free.audits}, ${PLAN_FACTS.free.chats}, ${PLAN_FACTS.free.plaid}, and ${PLAN_FACTS.free.history}. Pro changes that to ${oppositePlan.audits}, ${oppositePlan.chats}, ${oppositePlan.plaid}, and ${oppositePlan.history}.`,
          }) : ""}
        </div>
      </section>
    </main>

    <footer class="footer">
      <p><strong>Catalyst Cash provides educational analysis only.</strong> It is not tax, legal, investment, or professional financial advice. Confirm major decisions with a qualified advisor when the stakes justify it.</p>
      <p>Guide facts are aligned to the current app tier limits, pricing, and gating states.</p>
    </footer>
  </div>
  <script>
    document.querySelectorAll("[data-upgrade='true']").forEach(function (button) {
      button.addEventListener("click", function () {
        if (window.parent) {
          window.parent.postMessage({ type: "OPEN_UPGRADE" }, "*");
        }
      });
    });
  </script>
</body>
</html>`;
}
