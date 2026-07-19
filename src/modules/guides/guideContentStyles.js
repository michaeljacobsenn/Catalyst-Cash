export const GUIDE_CONTENT_CSS = `    .goal-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .goal-card {
      position: relative;
      display: grid;
      grid-template-columns: 46px minmax(0, 1fr) 20px;
      gap: 12px;
      align-items: center;
      min-height: 104px;
      padding: 14px;
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      background: var(--bg-elevated);
      color: var(--text);
      cursor: pointer;
      text-align: left;
      transition:
        transform var(--motion-base) var(--ease-out),
        border-color var(--motion-base) var(--ease-out),
        background var(--motion-base) var(--ease-out);
    }
    .goal-card:hover {
      transform: translateY(-1px);
      border-color: var(--focus);
      background: var(--hover);
    }
    .goal-card[aria-pressed="true"] {
      border-color: color-mix(in srgb, var(--goal-accent, var(--purple)) 52%, transparent);
      background: color-mix(in srgb, var(--goal-accent, var(--purple)) 10%, var(--card));
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--goal-accent, var(--purple)) 18%, transparent);
    }
    .goal-icon,
    .area-icon,
    .callout-icon {
      display: grid;
      place-items: center;
      flex: 0 0 auto;
      border: 1px solid color-mix(in srgb, var(--item-accent, var(--purple)) 28%, transparent);
      background: color-mix(in srgb, var(--item-accent, var(--purple)) 10%, transparent);
      color: var(--item-accent, var(--purple));
    }
    .goal-icon {
      width: 46px;
      height: 46px;
      border-radius: 15px;
    }
    .goal-icon .icon {
      width: 21px;
      height: 21px;
    }
    .goal-card-copy {
      min-width: 0;
    }
    .goal-meta {
      gap: 7px;
      margin-bottom: 4px;
    }
    .path-label {
      color: var(--goal-accent, var(--purple));
      font-size: 9px;
      letter-spacing: .06em;
      text-transform: uppercase;
    }
    .time-chip {
      color: var(--text-dim);
      font-size: 9px;
    }
    .goal-card h3 {
      font-size: 15px;
      font-weight: 900;
      line-height: 1.2;
    }
    .goal-card p {
      margin: 5px 0 0;
      color: var(--text-secondary);
      font-size: 12px;
      line-height: 1.42;
    }
    .goal-card > .icon {
      width: 17px;
      height: 17px;
      color: var(--goal-accent, var(--purple));
    }
    .path-panel {
      scroll-margin-top: 132px;
      margin-top: 12px;
      overflow: hidden;
      border: 1px solid color-mix(in srgb, var(--path-accent, var(--purple)) 34%, var(--border-subtle));
      border-radius: var(--radius-lg);
      background:
        linear-gradient(145deg, color-mix(in srgb, var(--path-accent, var(--purple)) 8%, var(--card)), var(--card));
    }
    .path-header {
      display: grid;
      gap: 7px;
      padding: 17px;
      border-bottom: 1px solid var(--border-subtle);
    }
    .path-header .area-eyebrow {
      color: var(--path-accent, var(--purple));
    }
    .path-header h3 {
      font-size: 21px;
      font-weight: 920;
      line-height: 1.15;
    }
    .path-header p {
      margin: 0;
      color: var(--text-secondary);
    }
    .step-list {
      display: grid;
    }
    .step {
      display: grid;
      grid-template-columns: 34px minmax(0, 1fr) auto;
      gap: 12px;
      align-items: start;
      padding: 15px 17px;
      border-top: 1px solid var(--border-subtle);
    }
    .step:first-child {
      border-top: 0;
    }
    .step-number {
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border: 1px solid color-mix(in srgb, var(--path-accent, var(--purple)) 32%, transparent);
      border-radius: 12px;
      background: color-mix(in srgb, var(--path-accent, var(--purple)) 9%, transparent);
      color: var(--path-accent, var(--purple));
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 900;
    }
    .step-copy h4 {
      margin: 0;
      color: var(--text);
      font-size: 14px;
      font-weight: 880;
      line-height: 1.3;
    }
    .step-copy p {
      margin: 5px 0 0;
      color: var(--text-secondary);
      font-size: 12.5px;
      line-height: 1.5;
    }
    .action-button,
    .secondary-button,
    .upgrade-button {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      min-height: 44px;
      padding: 10px 14px;
      border-radius: 14px;
      font-size: 12px;
      font-weight: 880;
      line-height: 1.2;
      text-align: center;
      text-decoration: none;
      cursor: pointer;
      transition:
        transform var(--motion-fast) var(--ease-out),
        opacity var(--motion-fast) var(--ease-out),
        background var(--motion-base) var(--ease-out);
    }
    .action-button {
      border: 1px solid color-mix(in srgb, var(--purple) 36%, transparent);
      background: var(--purple-deep);
      color: white;
      box-shadow: var(--shadow-sm);
    }
    .action-button:hover,
    .upgrade-button:hover {
      transform: translateY(-1px);
      opacity: .94;
    }
    .action-button .icon,
    .secondary-button .icon,
    .upgrade-button .icon {
      width: 15px;
      height: 15px;
    }
    .secondary-button {
      border: 1px solid var(--border);
      background: var(--bg-elevated);
      color: var(--text);
    }
    .secondary-button:hover {
      border-color: var(--focus);
      background: var(--hover);
    }
    .area-grid,
    .privacy-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .area-card,
    .faq-item {
      overflow: hidden;
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      background: var(--bg-elevated);
    }
    .area-card[open],
    .faq-item[open] {
      border-color: color-mix(in srgb, var(--item-accent, var(--purple)) 32%, var(--border));
      background: color-mix(in srgb, var(--item-accent, var(--purple)) 6%, var(--card));
    }
    .area-card summary,
    .faq-item summary {
      list-style: none;
      cursor: pointer;
    }
    .area-card summary::-webkit-details-marker,
    .faq-item summary::-webkit-details-marker {
      display: none;
    }
    .area-summary {
      display: grid;
      grid-template-columns: 42px minmax(0, 1fr) 24px;
      gap: 11px;
      align-items: center;
      min-height: 92px;
      padding: 13px;
    }
    .area-icon {
      width: 42px;
      height: 42px;
      border-radius: 14px;
    }
    .area-icon .icon {
      width: 19px;
      height: 19px;
    }
    .area-title-row {
      gap: 7px;
    }
    .area-eyebrow {
      color: var(--item-accent, var(--purple));
      font-size: 9px;
      letter-spacing: .06em;
      text-transform: uppercase;
    }
    .area-summary h3 {
      margin-top: 3px;
      font-size: 15px;
      font-weight: 900;
      line-height: 1.22;
    }
    .area-summary p {
      margin: 5px 0 0;
      color: var(--text-secondary);
      font-size: 12px;
      line-height: 1.42;
    }
    .disclosure-icon {
      width: 18px;
      height: 18px;
      color: var(--text-dim);
      transition: transform var(--motion-base) var(--ease-out);
    }
    details[open] > summary .disclosure-icon {
      transform: rotate(90deg);
    }
    .area-body {
      padding: 0 14px 14px;
      border-top: 1px solid var(--border-subtle);
    }
    .area-body ul {
      display: grid;
      gap: 8px;
      margin: 13px 0;
      padding: 0;
      list-style: none;
    }
    .area-body li {
      position: relative;
      padding-left: 17px;
      color: var(--text-secondary);
      font-size: 12.5px;
      line-height: 1.48;
    }
    .area-body li::before {
      content: "";
      position: absolute;
      left: 1px;
      top: .65em;
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--item-accent, var(--purple));
    }
    .routine-list {
      display: grid;
    }
    .routine-row {
      display: grid;
      grid-template-columns: 42px minmax(0, 1fr) auto;
      gap: 12px;
      align-items: center;
      padding: 14px 0;
      border-top: 1px solid var(--border-subtle);
    }
    .routine-row:first-child {
      padding-top: 0;
      border-top: 0;
    }
    .routine-number {
      display: grid;
      place-items: center;
      width: 42px;
      height: 42px;
      border: 1px solid color-mix(in srgb, var(--green) 28%, transparent);
      border-radius: 14px;
      background: var(--green-soft);
      color: var(--green);
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 900;
    }
    .routine-copy h3 {
      font-size: 14px;
      font-weight: 900;
    }
    .routine-copy p {
      margin: 4px 0 0;
      color: var(--text-secondary);
      font-size: 12.5px;
      line-height: 1.48;
    }
    .plan-card {
      display: grid;
      gap: 14px;
      padding: 17px;
      border: 1px solid color-mix(in srgb, var(--purple) 30%, var(--border));
      border-radius: var(--radius-lg);
      background:
        linear-gradient(145deg, var(--purple-soft), transparent 52%),
        var(--bg-elevated);
    }
    .plan-card h3 {
      font-size: 20px;
      font-weight: 930;
    }
    .plan-card p {
      margin: 0;
      color: var(--text-secondary);
    }
`;
