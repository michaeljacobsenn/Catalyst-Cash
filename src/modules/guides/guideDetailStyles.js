export const GUIDE_DETAIL_CSS = `    .plan-facts {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 0;
    }
    .plan-fact {
      min-width: 0;
      padding: 11px 10px;
      border: 0;
      border-bottom: 1px solid var(--border-subtle);
      border-radius: 0;
      background: transparent;
    }
    .plan-fact + .plan-fact {
      border-left: 1px solid var(--border-subtle);
    }
    .plan-fact span,
    .plan-fact strong {
      display: block;
    }
    .plan-fact span {
      color: var(--text-dim);
      font-family: var(--font-mono);
      font-size: 8.5px;
      font-weight: 850;
      letter-spacing: .06em;
      text-transform: uppercase;
    }
    .plan-fact strong {
      margin-top: 4px;
      color: var(--text);
      font-size: 11px;
      line-height: 1.35;
      overflow-wrap: anywhere;
    }
    .comparison {
      margin-top: 10px;
      border: 0;
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      border-radius: 0;
      background: transparent;
    }
    .comparison > summary {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 24px;
      align-items: center;
      min-height: 54px;
      padding: 12px 4px;
      color: var(--text);
      font-weight: 880;
      list-style: none;
      cursor: pointer;
    }
    .comparison > summary::-webkit-details-marker {
      display: none;
    }
    .comparison-table {
      border-top: 1px solid var(--border-subtle);
    }
    .comparison-row {
      display: grid;
      grid-template-columns: minmax(130px, .8fr) repeat(2, minmax(0, 1fr));
      gap: 10px;
      align-items: center;
      padding: 11px 14px;
      border-top: 1px solid var(--border-subtle);
    }
    .comparison-row:first-child {
      border-top: 0;
    }
    .comparison-row > strong {
      color: var(--text);
      font-size: 12px;
    }
    .comparison-value {
      min-width: 0;
      padding-left: 10px;
      border-left: 1px solid var(--border-subtle);
    }
    .comparison-value span,
    .comparison-value b {
      display: block;
    }
    .comparison-value span {
      color: var(--text-dim);
      font-family: var(--font-mono);
      font-size: 8px;
      font-weight: 850;
      letter-spacing: .06em;
      text-transform: uppercase;
    }
    .comparison-value b {
      margin-top: 2px;
      color: var(--text-secondary);
      font-size: 11px;
      line-height: 1.35;
      overflow-wrap: anywhere;
    }
    .comparison-value:last-child b {
      color: var(--green);
    }
    .upgrade-callout,
    .support-callout {
      display: grid;
      grid-template-columns: 44px minmax(0, 1fr) auto;
      gap: 13px;
      align-items: center;
      margin-top: 12px;
      padding: 14px 4px;
      border: 0;
      border-top: 1px solid color-mix(in srgb, var(--purple) 32%, transparent);
      border-bottom: 1px solid var(--border-subtle);
      border-left: 3px solid var(--purple);
      border-radius: 0;
      background: transparent;
    }
    .callout-icon {
      width: 44px;
      height: 44px;
      border-radius: 14px;
    }
    .callout-icon .icon {
      width: 20px;
      height: 20px;
    }
    .callout-copy h3 {
      font-size: 14px;
      font-weight: 900;
    }
    .callout-copy p {
      margin: 4px 0 0;
      color: var(--text-secondary);
      font-size: 11.5px;
      line-height: 1.45;
    }
    .upgrade-button {
      border: 1px solid color-mix(in srgb, var(--purple) 36%, transparent);
      background: var(--purple-deep);
      color: white;
    }
    .privacy-card {
      display: grid;
      align-content: start;
      gap: 8px;
      min-height: 0;
      padding: 15px 4px;
      border: 0;
      border-bottom: 1px solid var(--border-subtle);
      border-radius: 0;
      background: transparent;
    }
    .privacy-card h3 {
      font-size: 15px;
      font-weight: 900;
    }
    .privacy-card p {
      margin: 0 0 3px;
      color: var(--text-secondary);
      font-size: 12.5px;
      line-height: 1.5;
    }
    .privacy-card .secondary-button {
      align-self: end;
      justify-self: start;
      margin-top: auto;
    }
    .faq-list {
      display: grid;
      gap: 0;
    }
    .faq-item summary {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 24px;
      gap: 10px;
      align-items: center;
      min-height: 56px;
      padding: 12px 4px;
      color: var(--text);
      font-weight: 850;
    }
    .faq-answer {
      padding: 0 4px 14px;
      border-top: 1px solid var(--border-subtle);
      color: var(--text-secondary);
      font-size: 13px;
      line-height: 1.55;
    }
    .faq-answer p {
      margin: 12px 0 0;
    }
    .support-callout {
      margin-top: 14px;
      border-top-color: color-mix(in srgb, var(--green) 30%, transparent);
      border-left-color: var(--green);
      background: transparent;
    }
    .support-callout .callout-icon {
      --item-accent: var(--green);
    }
    .footer {
      padding: 22px 12px 0;
      color: var(--text-dim);
      font-size: 10.5px;
      line-height: 1.55;
      text-align: center;
    }
    .footer strong {
      color: var(--text-secondary);
    }
    .toast {
      position: fixed;
      left: 50%;
      bottom: max(18px, env(safe-area-inset-bottom));
      z-index: 80;
      width: min(calc(100% - 28px), 420px);
      min-height: 48px;
      padding: 13px 15px;
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      background: var(--bg-elevated);
      color: var(--text);
      box-shadow: var(--shadow-elevated);
      opacity: 0;
      pointer-events: none;
      transform: translate(-50%, 12px);
      transition:
        opacity var(--motion-base) var(--ease-out),
        transform var(--motion-base) var(--ease-out);
      text-align: center;
      font-size: 12px;
      font-weight: 750;
    }
    .toast[data-visible="true"] {
      opacity: 1;
      transform: translate(-50%, 0);
    }
    @media (min-width: 760px) {
      .guide-tools {
        grid-template-columns: minmax(250px, .8fr) minmax(0, 1.2fr);
        align-items: center;
      }
      .section-nav {
        justify-content: flex-end;
      }
      .search-results {
        grid-column: 1 / -1;
      }
    }
    @media (max-width: 720px) {
      .shell {
        padding: 10px 10px 52px;
      }
      .hero {
        padding: 20px 2px;
        border-radius: 0;
      }
      .guide-tools {
        margin-top: 0;
        border-radius: 0;
      }
      .section {
        scroll-margin-top: 150px;
        padding: 22px 2px;
        border-radius: 0;
      }
      .goal-grid,
      .area-grid,
      .privacy-grid {
        grid-template-columns: 1fr;
      }
      .step,
      .routine-row {
        grid-template-columns: 34px minmax(0, 1fr);
      }
      .step .action-button,
      .routine-row .secondary-button {
        grid-column: 2;
        justify-self: start;
      }
      .plan-facts {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .plan-fact:nth-child(odd) {
        border-left: 0;
      }
      .upgrade-callout,
      .support-callout {
        grid-template-columns: 44px minmax(0, 1fr);
      }
      .upgrade-callout .upgrade-button,
      .support-callout .callout-actions {
        grid-column: 1 / -1;
        width: 100%;
      }
      .upgrade-callout .upgrade-button {
        justify-self: stretch;
      }
    }
    @media (max-width: 430px) {
      .goal-card {
        grid-template-columns: 42px minmax(0, 1fr) auto;
        min-height: 96px;
        padding: 12px 4px;
      }
      .guide-flow li {
        grid-template-columns: 22px minmax(0, 1fr);
        gap: 6px;
        padding: 10px 6px;
      }
      .guide-flow small {
        display: none;
      }
      .goal-icon {
        width: 42px;
        height: 42px;
        border-radius: 14px;
      }
      .comparison-row {
        grid-template-columns: minmax(92px, .72fr) repeat(2, minmax(0, 1fr));
        gap: 6px;
        padding: 10px;
      }
      .comparison-value {
        padding-left: 6px;
      }
      .comparison-row > strong,
      .comparison-value b {
        font-size: 10px;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      html {
        scroll-behavior: auto;
      }
      *,
      *::before,
      *::after {
        animation-duration: .01ms !important;
        animation-iteration-count: 1 !important;
        scroll-behavior: auto !important;
        transition-duration: .01ms !important;
      }
    }
`;
