export const PLAID_ENV = "production"; // "sandbox", "development", or "production"
export const PLAID_TIMEOUT_MS = 15_000;
export const PLAID_INSTITUTION_LIMITS = {
  free: 1,
  pro: 8,
};
export const PLAID_LINK_TOKEN_COOLDOWN_MS = 15_000;
export const PLAID_EXCHANGE_COOLDOWN_MS = 30_000;
export const PLAID_DAILY_EXCHANGE_CAPS = {
  free: 3,
  pro: 8,
};
export const PLAID_DIRECT_FETCH_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  pro: 24 * 60 * 60 * 1000,
};
export const PLAID_WEBHOOK_REFRESH_COOLDOWNS = {
  free: 0,
  pro: 24 * 60 * 60 * 1000,
};
export const PLAID_MANUAL_SYNC_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  pro: 24 * 60 * 60 * 1000,
};
export const PLAID_BALANCE_REFRESH_COOLDOWNS = {
  // Defensive non-zero value; free users skip maintain entirely (line ~1671) but
  // if gating ever lapses this prevents unbounded Plaid calls.
  free: 7 * 24 * 60 * 60 * 1000,
  // Background auto-refresh: 48h. Balance is the ONLY per-request Plaid product
  // (transactions/liabilities/investments are flat per-item subscriptions), so this
  // cooldown is the primary lever on per-user Plaid cost. 24h->48h ~halves background
  // balance-call volume for multi-institution Pro users with no perceived staleness:
  // manual force-sync and on-view fetches always override, so an active user who
  // wants a live number still gets one on demand. Rationale + ROI math:
  // docs/ai/proposals/2026-06-07-plaid-refresh-roi.md.
  pro: 48 * 60 * 60 * 1000,
};
export const PLAID_TRANSACTION_REFRESH_COOLDOWNS = {
  free: 7 * 24 * 60 * 60 * 1000,
  // 72h saves ~60% on transaction-sync call volume vs 24h with minimal UX impact.
  // Transactions rarely change multiple times per day, and manual force-sync
  // always refreshes transactions immediately regardless of this cooldown.
  pro: 72 * 60 * 60 * 1000,
};
export const PLAID_LIABILITY_REFRESH_COOLDOWNS = {
  free: 30 * 24 * 60 * 60 * 1000,
  // Weekly liability refresh matches the audit cadence. Manual force-sync now
  // always refreshes liabilities on demand regardless of this cooldown.
  pro: 7 * 24 * 60 * 60 * 1000,
};
export const PLAID_DEEP_SYNC_COOLDOWNS = {
  free: 30 * 24 * 60 * 60 * 1000,
  pro: 7 * 24 * 60 * 60 * 1000,
};

