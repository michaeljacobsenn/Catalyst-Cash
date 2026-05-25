import {
  DARK_TOKENS,
  LIGHT_TOKENS,
  SHARED_TOKENS,
} from "../constants.js";
import {
  COMMON_QUESTIONS,
  DASHBOARD_GUIDE_CARDS,
  FINANCE_LOGIC_CARDS,
  FIRST_ACTION_STEPS,
  FREE_UPGRADE_CARDS,
  GUIDE_BADGES,
  OVERVIEW_CARDS,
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
    eyebrow: "Free guide",
    lead:
      "Setup, weekly checks, tools, privacy, and plan limits in one clean reference.",
    secondaryCta: true,
  },
  pro: {
    eyebrow: "Pro guide",
    lead:
      "More checks, connected accounts, transaction tools, and retained history in one clean reference.",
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

function renderFlatCard(card, pageTier) {
  const locked = pageTier === "free" && card.status === "pro";
  return `
    <article class="flat-card${locked ? " flat-card-locked" : ""}">
      <div class="flat-card-copy">
        <h3>${escapeHtml(card.title)}</h3>
        <p>${escapeHtml(card.body)}</p>
      </div>
      ${renderStatus(card.status || "all", pageTier)}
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

function renderPlanFeature(row) {
  return `
    <article class="plan-feature-row">
      <div class="plan-feature-name">
        <span aria-hidden="true"></span>
        <h3>${escapeHtml(row.label)}</h3>
      </div>
      <div class="plan-feature-value">
        <span>Free</span>
        <strong>${escapeHtml(row.free)}</strong>
      </div>
      <div class="plan-feature-value plan-feature-value-pro">
        <span>Pro</span>
        <strong>${escapeHtml(row.pro)}</strong>
      </div>
    </article>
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
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      padding-bottom: 72px;
      overflow-x: hidden;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      pointer-events: none;
      background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 44%, transparent), transparent 34%);
      opacity: 0.38;
    }
    .shell {
      width: min(768px, 100%);
      margin: 0 auto;
      padding: 0 12px;
      position: relative;
      z-index: 1;
    }
    .hero {
      padding: clamp(18px, 3.8vw, 30px) 0 0;
    }
    .hero-panel,
    .panel {
      background: transparent;
      border: 0;
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border-subtle);
      border-radius: 0;
      box-shadow: none;
    }
    .hero-panel {
      overflow: hidden;
      position: relative;
      background: color-mix(in srgb, var(--card) 78%, transparent);
      border-radius: 0;
      border: 0;
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border-subtle);
    }
    .hero-panel::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, color-mix(in srgb, var(--surface) 42%, transparent), transparent 64%);
      pointer-events: none;
    }
    .hero-top {
      padding: clamp(18px, 3vw, 24px) clamp(14px, 3vw, 20px) clamp(16px, 2.8vw, 22px);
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
      padding: 0;
      border-radius: 999px;
      border: 0;
      background: transparent;
      color: var(--accent);
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 850;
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
      padding: 5px 0;
      border-radius: var(--radius-md);
      border: 0;
      background: transparent;
      color: var(--text3);
      font-family: var(--font-mono);
      font-size: 10px;
      letter-spacing: 0;
      text-transform: uppercase;
      text-align: right;
      box-shadow: none;
    }
    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: clamp(28px, 5.8vw, 38px);
      line-height: 1.04;
      letter-spacing: 0;
      max-width: 20ch;
      color: var(--text-prominent);
      font-weight: 920;
      text-shadow: none;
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
      padding-top: 4px;
    }
    .cta-button,
    .ghost-button,
    .nav-chip {
      appearance: none;
      border: none;
      cursor: pointer;
      text-decoration: none;
      font: inherit;
      transition: opacity 180ms cubic-bezier(0.16, 1, 0.3, 1), background 180ms cubic-bezier(0.16, 1, 0.3, 1), border-color 180ms cubic-bezier(0.16, 1, 0.3, 1), color 180ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .cta-button,
    .ghost-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 40px;
      padding: 9px 2px;
      border-radius: 0;
      background: transparent;
      border-top: 1px solid color-mix(in srgb, var(--accent) 58%, transparent);
      border-bottom: 1px solid color-mix(in srgb, var(--accent) 58%, transparent);
      color: var(--accent);
      font-family: var(--font-sans);
      font-size: 13px;
      font-weight: 800;
      line-height: 1.15;
      letter-spacing: 0;
      white-space: nowrap;
    }
    .cta-button {
      color: var(--purple);
      border-color: color-mix(in srgb, var(--purple) 58%, transparent);
    }
    .cta-button:hover,
    .ghost-button:hover {
      background: color-mix(in srgb, var(--accent) 8%, transparent);
      opacity: 0.92;
    }
    .cta-button:hover {
      background: color-mix(in srgb, var(--purple) 9%, transparent);
    }
    .nav-chip:hover {
      border-color: var(--border-focus);
    }
    .hero-stats {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 0;
      background: transparent;
      padding: 0 clamp(14px, 3vw, 20px) clamp(12px, 2.5vw, 16px);
      position: relative;
      z-index: 1;
      border-top: 1px solid var(--border-subtle);
    }
    .stat-card {
      min-width: 0;
      display: grid;
      gap: 4px;
      background: transparent;
      border: 0;
      border-left: 1px solid var(--border-subtle);
      border-radius: 0;
      padding: 13px 10px 11px;
      min-height: 62px;
      box-shadow: none;
    }
    .stat-card:first-child {
      border-left: none;
      padding-left: 0;
    }
    .stat-card:last-child {
      padding-right: 0;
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
      background: transparent;
      color: var(--text2);
      font-size: 12px;
      box-shadow: none;
    }
    .content {
      display: grid;
      gap: 12px;
      margin-top: 12px;
    }
    .panel {
      padding: clamp(16px, 2.4vw, 20px) 2px;
      margin-bottom: 0;
      --section-accent: var(--accent);
      --section-soft: var(--accent-dim);
    }
    .panel[data-tone="green"] {
      --section-accent: var(--success);
      --section-soft: var(--success-soft);
    }
    .panel[data-tone="purple"] {
      --section-accent: var(--purple);
      --section-soft: var(--purple-soft);
    }
    .panel[data-tone="amber"] {
      --section-accent: var(--warning);
      --section-soft: var(--warning-soft);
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
      color: var(--section-accent);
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
      background: color-mix(in srgb, var(--surface) 72%, transparent);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      padding: 13px;
      min-height: 108px;
      box-shadow: none;
    }
    .info-card-locked {
      background: color-mix(in srgb, var(--warning-soft) 24%, var(--card));
      border-color: color-mix(in srgb, var(--warning) 34%, var(--border));
    }
    .flat-list {
      display: grid;
      gap: 0;
      border-top: 1px solid color-mix(in srgb, var(--section-accent) 34%, var(--border-subtle));
      border-bottom: 1px solid var(--border-subtle);
    }
    .flat-card {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 14px;
      align-items: start;
      padding: 14px 0;
      border-top: 1px solid var(--border-subtle);
      background: transparent;
    }
    .flat-card:first-child {
      border-top: none;
    }
    .flat-card-locked {
      border-top-color: color-mix(in srgb, var(--warning) 34%, var(--border-subtle));
    }
    .flat-card-copy {
      display: grid;
      gap: 5px;
      min-width: 0;
    }
    .flat-card h3 {
      margin: 0;
      font-size: 15px;
      line-height: 1.22;
      letter-spacing: 0;
      color: var(--text);
      font-weight: 850;
    }
    .flat-card p {
      margin: 0;
      color: var(--text2);
      font-size: 14px;
      line-height: 1.45;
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
      min-height: 22px;
      padding: 4px 8px;
      border-radius: 999px;
      font-family: var(--font-mono);
      font-size: 9px;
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
      background: transparent;
      border: 1px solid var(--border-focus);
      color: var(--accent);
      font-weight: 800;
      font-family: var(--font-mono);
    }
    .plan-summary {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    .plan-card {
      display: grid;
      gap: 8px;
      padding: 14px 0;
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      background: transparent;
    }
    .plan-card-pro {
      border-color: color-mix(in srgb, var(--purple) 48%, var(--border-subtle));
    }
    .plan-card h3 {
      margin: 0;
      color: var(--text);
      font-size: 16px;
      line-height: 1.2;
      font-weight: 880;
      letter-spacing: 0;
    }
    .plan-card p {
      margin: 0;
      color: var(--text2);
      font-size: 13px;
      line-height: 1.42;
    }
    .plan-price {
      color: var(--purple);
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 850;
      letter-spacing: 0;
    }
    .plan-card-pro .section-kicker,
    .plan-card-pro .plan-price {
      color: var(--success);
    }
    .plan-card-pro {
      border-color: color-mix(in srgb, var(--success) 42%, var(--border-subtle));
    }
    .plan-feature-list {
      display: grid;
      gap: 0;
      border-top: 1px solid color-mix(in srgb, var(--section-accent) 38%, var(--border-subtle));
      border-bottom: 1px solid var(--border-subtle);
    }
    .plan-feature-row {
      display: grid;
      grid-template-columns: minmax(94px, 0.72fr) minmax(0, 1fr) minmax(0, 1fr);
      gap: 8px;
      align-items: center;
      padding: 11px 0;
      border-top: 1px solid var(--border-subtle);
    }
    .plan-feature-row:first-child {
      border-top: none;
    }
    .plan-feature-name {
      display: flex;
      align-items: center;
      gap: 7px;
      color: var(--text);
      min-width: 0;
    }
    .plan-feature-name span {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--section-accent);
      flex-shrink: 0;
    }
    .plan-feature-name h3 {
      margin: 0;
      font-size: 13px;
      line-height: 1.2;
      font-weight: 850;
      letter-spacing: 0;
      min-width: 0;
    }
    .plan-feature-value {
      min-width: 0;
      display: grid;
      gap: 2px;
      color: var(--text2);
      padding-left: 9px;
      border-left: 1px solid color-mix(in srgb, var(--purple) 30%, var(--border-subtle));
      min-height: 34px;
      align-content: center;
    }
    .plan-feature-value-pro {
      border-left-color: color-mix(in srgb, var(--success) 36%, var(--border-subtle));
    }
    .plan-feature-value span {
      color: var(--text3);
      font-family: var(--font-mono);
      font-size: 8px;
      font-weight: 800;
      letter-spacing: 0.07em;
      text-transform: uppercase;
    }
    .plan-feature-value strong {
      min-width: 0;
      color: var(--purple);
      font-size: clamp(10px, 2.25vw, 12.5px);
      line-height: 1.25;
      font-weight: 820;
      letter-spacing: 0;
      overflow-wrap: anywhere;
    }
    .plan-feature-value-pro strong {
      color: var(--success);
      font-weight: 850;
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
      background: var(--card);
      padding: 13px 15px;
      box-shadow: none;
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
      background: var(--card);
      padding: 15px;
      box-shadow: none;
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
      .coming-grid,
      .plan-summary {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 640px) {
      .shell {
        width: 100%;
        padding: 0 8px;
      }
      .hero-top,
      .panel {
        padding: 14px;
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
      .plan-summary {
        grid-template-columns: 1fr;
      }
      .hero-stats {
        padding-top: 2px;
      }
      .stat-card {
        border-left: none;
        border-top: 1px solid var(--border-subtle);
        padding: 12px 0;
        min-height: 0;
      }
      .stat-card:first-child {
        border-top: none;
      }
      .plan-feature-row {
        grid-template-columns: minmax(74px, 0.62fr) minmax(0, 1fr) minmax(0, 1fr);
        gap: 6px;
        padding: 10px 0;
      }
      .plan-feature-value {
        padding: 0 0 0 7px;
        border: 0;
        border-left: 1px solid color-mix(in srgb, var(--purple) 30%, var(--border-subtle));
        min-height: 30px;
      }
      .plan-feature-value-pro {
        border-left-color: color-mix(in srgb, var(--success) 36%, var(--border-subtle));
      }
      .plan-feature-name {
        gap: 5px;
      }
      .plan-feature-name h3 {
        font-size: clamp(10.5px, 2.9vw, 12px);
      }
      .plan-feature-name span {
        width: 5px;
        height: 5px;
      }
      .plan-feature-value span {
        font-size: 7.5px;
        letter-spacing: 0.05em;
      }
      .plan-feature-value strong {
        font-size: clamp(9px, 2.7vw, 11px);
      }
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
            <a class="ghost-button" href="#overview">Start with the overview</a>
            ${page.secondaryCta ? `<button class="cta-button" type="button" data-upgrade="true">See what Pro unlocks</button>` : `<a class="ghost-button" href="#plans">Plan differences</a>`}
          </div>
        </div>
        <div class="hero-stats">
          ${renderStat("Audit access", plan.audits)}
          ${renderStat("Ask AI", plan.chats)}
          ${renderStat("AI help", plan.models)}
          ${renderStat("Plaid", plan.plaid)}
          ${renderStat("History", plan.history)}
        </div>
      </div>
      <nav class="chip-row" aria-label="Guide sections">
        <a class="nav-chip" href="#overview">Overview</a>
        <a class="nav-chip" href="#start">Start</a>
        <a class="nav-chip" href="#routine">Routine</a>
        <a class="nav-chip" href="#dashboard">Results</a>
        <a class="nav-chip" href="#tools">Tools</a>
        <a class="nav-chip" href="#plans">Plans</a>
        <a class="nav-chip" href="#logic">Logic</a>
        <a class="nav-chip" href="#privacy">Privacy</a>
        <a class="nav-chip" href="#faq">Questions</a>
      </nav>
    </header>

    <main class="content">
      <section class="panel" id="overview" data-tone="purple">
        <div class="section-head">
          <div>
            <span class="section-kicker">Overview</span>
            <h2>What Catalyst Cash is for</h2>
          </div>
        </div>
        <div class="flat-list">
          ${OVERVIEW_CARDS.map(card => renderFlatCard({ ...card, status: "all" }, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="start" data-tone="green">
        <div class="section-head">
          <div>
            <span class="section-kicker">Start</span>
            <h2>Set up your basics</h2>
          </div>
        </div>
        <div class="steps-list">
          ${FIRST_ACTION_STEPS.map(renderStep).join("")}
        </div>
      </section>

      <section class="panel" id="routine" data-tone="purple">
        <div class="section-head">
          <div>
            <span class="section-kicker">Routine</span>
            <h2>Your weekly routine</h2>
          </div>
        </div>
        <div class="steps-list">
          ${WORKFLOW_STEPS.map(renderStep).join("")}
        </div>
      </section>

      <section class="panel" id="dashboard" data-tone="green">
        <div class="section-head">
          <div>
            <span class="section-kicker">Results</span>
            <h2>How to read your results</h2>
          </div>
        </div>
        <div class="flat-list">
          ${DASHBOARD_GUIDE_CARDS.map(card => renderFlatCard({ ...card, status: "all" }, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="tools" data-tone="purple">
        <div class="section-head">
          <div>
            <span class="section-kicker">Tools</span>
            <h2>Tools by job, not by tab</h2>
          </div>
        </div>
        <div class="flat-list">
          ${TAB_GUIDE_CARDS.map(card => renderFlatCard(card, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="plans" data-tone="purple">
        <div class="section-head">
          <div>
            <span class="section-kicker">Plans</span>
            <h2>Choose the right amount of workspace</h2>
          </div>
        </div>
        <div class="plan-summary">
          <article class="plan-card">
            <span class="section-kicker">${escapeHtml(PLAN_FACTS.free.label)}</span>
            <h3>Start with the essentials</h3>
            <p>Manual setup, weekly audits, AskAI basics, one bank connection, and your most recent audit history.</p>
            <div class="plan-price">$0</div>
          </article>
          <article class="plan-card plan-card-pro">
            <span class="section-kicker">${escapeHtml(PLAN_FACTS.pro.label)}</span>
            <h3>Expand when the app is part of your routine</h3>
            <p>More audits, more AskAI, more connected institutions, full ledger tools, and retained history.</p>
            <div class="plan-price">Monthly ${escapeHtml(PRICING_FACTS.monthly)} · Annual ${escapeHtml(PRICING_FACTS.yearly)} · Lifetime ${escapeHtml(PRICING_FACTS.lifetime)}</div>
          </article>
        </div>
        <div class="plan-feature-list">
          ${PAYWALL_FEATURES.map(renderPlanFeature).join("")}
        </div>
        <div class="card-grid" style="margin-top:16px;">
          ${(tier === "free" ? FREE_UPGRADE_CARDS : PRO_PLAYBOOK).map(card => renderCard({ ...card, status: tier === "free" ? "pro" : "all" }, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="logic" data-tone="green">
        <div class="section-head">
          <div>
            <span class="section-kicker">Logic</span>
            <h2>How recommendations work</h2>
          </div>
        </div>
        <div class="flat-list">
          ${FINANCE_LOGIC_CARDS.map(card => renderFlatCard({ ...card, status: "all" }, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="privacy" data-tone="purple">
        <div class="section-head">
          <div>
            <span class="section-kicker">Privacy</span>
            <h2>Privacy, backups, and restore</h2>
          </div>
        </div>
        <div class="flat-list">
          ${PRIVACY_CARDS.map(card => renderFlatCard(card, tier)).join("")}
        </div>
      </section>

      <section class="panel" id="faq" data-tone="green">
        <div class="section-head">
          <div>
            <span class="section-kicker">Common questions</span>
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
