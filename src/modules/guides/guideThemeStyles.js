import { DARK_TOKENS, LIGHT_TOKENS, SHARED_TOKENS } from "../constants.js";

function px(value) {
  return `${value}px`;
}

function renderThemeVars(tokens) {
  const { radius, font, spacing, motion } = SHARED_TOKENS;
  return `
      --bg: ${tokens.bg.base};
      --bg-elevated: ${tokens.bg.elevated};
      --card: ${tokens.bg.card};
      --surface: ${tokens.bg.surface};
      --glass: ${tokens.bg.glass};
      --hover: ${tokens.bg.hover};
      --border: ${tokens.border.default};
      --border-subtle: ${tokens.border.subtle};
      --focus: ${tokens.border.focus};
      --text: ${tokens.text.primary};
      --text-secondary: ${tokens.text.secondary};
      --text-dim: ${tokens.text.dim};
      --text-muted: ${tokens.text.muted};
      --text-prominent: ${tokens.text.prominent};
      --purple: ${tokens.accent.primary};
      --purple-deep: ${tokens.accent.primaryDeep};
      --purple-soft: ${tokens.accent.primaryDim};
      --purple-glow: ${tokens.accent.primaryGlow};
      --green: ${tokens.status.green};
      --green-soft: ${tokens.status.greenDim};
      --blue: ${tokens.status.blue};
      --blue-soft: ${tokens.status.blueDim};
      --amber: ${tokens.status.amber};
      --amber-soft: ${tokens.status.amberDim};
      --red: ${tokens.status.red};
      --red-soft: ${tokens.status.redDim};
      --shadow-sm: ${tokens.shadow.sm};
      --shadow-card: ${tokens.shadow.card};
      --shadow-elevated: ${tokens.shadow.elevated};
      --radius-sm: ${px(radius.sm)};
      --radius-md: ${px(radius.md)};
      --radius-lg: ${px(radius.lg)};
      --radius-xl: ${px(radius.xl)};
      --space-xs: ${px(spacing.xs)};
      --space-sm: ${px(spacing.sm)};
      --space-md: ${px(spacing.md)};
      --space-lg: ${px(spacing.lg)};
      --space-xl: ${px(spacing.xl)};
      --font-sans: ${font.sans};
      --font-display: ${font.display};
      --font-mono: ${font.mono};
      --motion-fast: ${motion.fastMs}ms;
      --motion-base: ${motion.baseMs}ms;
      --motion-slow: ${motion.slowMs}ms;
      --ease-out: ${motion.easeOut};`;
}

export function renderGuideThemeCss() {
  return `
    :root {${renderThemeVars(DARK_TOKENS)}
      color-scheme: dark;
    }
    html[data-theme="light"] {${renderThemeVars(LIGHT_TOKENS)}
      color-scheme: light;
    }
    * { box-sizing: border-box; }
    html {
      scroll-behavior: smooth;
      scroll-padding-top: 132px;
      background: var(--bg);
    }
    body {
      margin: 0;
      min-width: 0;
      overflow-x: hidden;
      background:
        radial-gradient(circle at 8% -4%, var(--purple-glow), transparent 30%),
        radial-gradient(circle at 96% 4%, var(--green-soft), transparent 24%),
        var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    button,
    input,
    summary {
      font: inherit;
    }
    button,
    summary,
    a {
      -webkit-tap-highlight-color: transparent;
    }
    button {
      color: inherit;
    }
    :focus-visible {
      outline: 3px solid var(--focus);
      outline-offset: 3px;
    }
    [hidden] {
      display: none !important;
    }
    .skip-link {
      position: fixed;
      left: 12px;
      top: -64px;
      z-index: 100;
      min-height: 44px;
      padding: 11px 14px;
      border-radius: var(--radius-sm);
      background: var(--text-prominent);
      color: var(--bg);
      font-weight: 850;
      text-decoration: none;
      transition: top var(--motion-fast) var(--ease-out);
    }
    .skip-link:focus {
      top: 12px;
    }
    .shell {
      width: min(900px, 100%);
      margin: 0 auto;
      padding: 14px 16px 64px;
    }
    .hero {
      position: relative;
      overflow: hidden;
      padding: clamp(20px, 4vw, 34px);
      border: 1px solid var(--border);
      border-radius: var(--radius-xl);
      background:
        linear-gradient(145deg, color-mix(in srgb, var(--card) 92%, var(--purple-soft)), var(--card) 68%),
        var(--card);
      box-shadow: var(--shadow-elevated);
    }
    .hero::before,
    .hero::after {
      content: "";
      position: absolute;
      pointer-events: none;
      border-radius: 999px;
      filter: blur(6px);
    }
    .hero::before {
      width: 240px;
      height: 240px;
      right: -100px;
      top: -130px;
      background: radial-gradient(circle, var(--purple-glow), transparent 68%);
    }
    .hero::after {
      width: 190px;
      height: 190px;
      left: -92px;
      bottom: -130px;
      background: radial-gradient(circle, var(--green-soft), transparent 70%);
    }
    .hero-content {
      position: relative;
      z-index: 1;
      display: grid;
      gap: 16px;
    }
    .eyebrow-row,
    .hero-facts,
    .section-meta,
    .goal-meta,
    .area-title-row,
    .callout-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
    }
    .eyebrow-row {
      justify-content: space-between;
      gap: 10px;
    }
    .eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 28px;
      color: var(--purple);
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 900;
      letter-spacing: .09em;
      text-transform: uppercase;
    }
    .eyebrow .icon {
      width: 16px;
      height: 16px;
    }
    .plan-badge,
    .time-chip,
    .path-label,
    .area-eyebrow {
      display: inline-flex;
      align-items: center;
      border-radius: 999px;
      font-family: var(--font-mono);
      font-weight: 850;
    }
    .plan-badge {
      min-height: 30px;
      padding: 6px 10px;
      border: 1px solid color-mix(in srgb, var(--purple) 34%, transparent);
      background: var(--purple-soft);
      color: var(--purple);
      font-size: 10px;
      letter-spacing: .05em;
      text-transform: uppercase;
    }
    h1,
    h2,
    h3 {
      margin: 0;
      color: var(--text-prominent);
      font-family: var(--font-display);
    }
    h1 {
      max-width: 16ch;
      font-size: clamp(32px, 7vw, 50px);
      font-weight: 950;
      letter-spacing: -.035em;
      line-height: .98;
    }
    .hero-copy {
      max-width: 680px;
      margin: 0;
      color: var(--text-secondary);
      font-size: clamp(14px, 2.5vw, 16px);
      line-height: 1.55;
    }
    .hero-facts {
      gap: 8px;
    }
    .fact-chip {
      display: inline-flex;
      align-items: center;
      min-height: 34px;
      padding: 7px 10px;
      border: 1px solid var(--border-subtle);
      border-radius: 999px;
      background: color-mix(in srgb, var(--surface) 54%, transparent);
      color: var(--text-secondary);
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 750;
    }
    .guide-tools {
      position: sticky;
      top: 0;
      z-index: 30;
      display: grid;
      gap: 10px;
      margin: 12px 0 0;
      padding: 10px;
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      background: color-mix(in srgb, var(--glass) 94%, transparent);
      box-shadow: var(--shadow-card);
      backdrop-filter: blur(20px) saturate(145%);
      -webkit-backdrop-filter: blur(20px) saturate(145%);
    }
    .search-box {
      position: relative;
      display: grid;
      grid-template-columns: 22px minmax(0, 1fr) 44px;
      align-items: center;
      min-height: 48px;
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      background: var(--card);
      color: var(--text-dim);
    }
    .search-box:focus-within {
      border-color: var(--focus);
      box-shadow: 0 0 0 3px var(--purple-soft);
    }
    .search-box > .icon {
      width: 17px;
      height: 17px;
      margin-left: 13px;
    }
    .search-box input {
      width: 100%;
      min-width: 0;
      min-height: 46px;
      padding: 0 8px 0 10px;
      border: 0;
      outline: 0;
      background: transparent;
      color: var(--text);
      font-size: 14px;
    }
    .search-box input::placeholder {
      color: var(--text-dim);
    }
    .search-box input::-webkit-search-cancel-button {
      appearance: none;
      -webkit-appearance: none;
    }
    .clear-search {
      width: 44px;
      height: 44px;
      border: 0;
      border-radius: 12px;
      background: transparent;
      color: var(--text-dim);
      cursor: pointer;
    }
    .clear-search .icon {
      width: 16px;
      height: 16px;
    }
    .section-nav {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      padding: 1px;
      scrollbar-width: none;
    }
    .section-nav::-webkit-scrollbar {
      display: none;
    }
    .section-nav a {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 40px;
      padding: 8px 12px;
      border: 1px solid transparent;
      border-radius: 999px;
      color: var(--text-dim);
      font-size: 12px;
      font-weight: 800;
      text-decoration: none;
      white-space: nowrap;
      transition:
        color var(--motion-base) var(--ease-out),
        background var(--motion-base) var(--ease-out),
        border-color var(--motion-base) var(--ease-out);
    }
    .section-nav a[aria-current="true"] {
      border-color: color-mix(in srgb, var(--purple) 28%, transparent);
      background: var(--purple-soft);
      color: var(--purple);
    }
    .search-results {
      position: relative;
      margin-top: 8px;
      padding: 12px;
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      background: var(--card);
      box-shadow: var(--shadow-elevated);
    }
    .search-summary {
      margin: 0 0 8px;
      color: var(--text-dim);
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 850;
      letter-spacing: .06em;
      text-transform: uppercase;
    }
    .search-list {
      display: grid;
      gap: 6px;
    }
    .search-result {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 20px;
      gap: 10px;
      width: 100%;
      min-height: 56px;
      padding: 10px 12px;
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      background: var(--bg-elevated);
      color: var(--text);
      cursor: pointer;
      text-align: left;
    }
    .search-result:hover {
      border-color: var(--focus);
      background: var(--hover);
    }
    .search-result strong,
    .search-result small {
      display: block;
    }
    .search-result strong {
      font-size: 13px;
      line-height: 1.3;
    }
    .search-result small {
      margin-top: 3px;
      color: var(--text-secondary);
      font-size: 11px;
      line-height: 1.4;
    }
    .search-result .icon {
      width: 16px;
      height: 16px;
      align-self: center;
      color: var(--purple);
    }
    .search-empty {
      margin: 0;
      padding: 12px;
      color: var(--text-secondary);
      text-align: center;
    }
    main {
      display: grid;
      gap: 14px;
      margin-top: 14px;
    }
    .section {
      scroll-margin-top: 132px;
      padding: clamp(18px, 3.4vw, 28px);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-xl);
      background: color-mix(in srgb, var(--card) 94%, transparent);
      box-shadow: var(--shadow-card);
    }
    .section-heading {
      display: grid;
      gap: 6px;
      margin-bottom: 18px;
    }
    .section-meta {
      gap: 7px;
      color: var(--purple);
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 900;
      letter-spacing: .08em;
      text-transform: uppercase;
    }
    .section-meta .icon {
      width: 15px;
      height: 15px;
    }
    h2 {
      font-size: clamp(23px, 4.5vw, 32px);
      font-weight: 940;
      letter-spacing: -.025em;
      line-height: 1.08;
    }
    .section-heading > p {
      max-width: 700px;
      margin: 0;
      color: var(--text-secondary);
      font-size: 14px;
      line-height: 1.55;
    }
`;
}
