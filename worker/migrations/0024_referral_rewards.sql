CREATE TABLE IF NOT EXISTS referrals (
  code TEXT PRIMARY KEY,
  owner_device_id TEXT NOT NULL,
  owner_actor_id TEXT,
  owner_revenuecat_app_user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS referral_redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  referee_device_id TEXT NOT NULL,
  referee_actor_id TEXT,
  referee_revenuecat_app_user_id TEXT,
  referee_code TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  redeemed_at TEXT NOT NULL DEFAULT (datetime('now')),
  confirmed_at TEXT,
  confirmed_revenuecat_app_user_id TEXT,
  UNIQUE(referee_device_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_redemptions_referee_actor
  ON referral_redemptions(referee_actor_id)
  WHERE referee_actor_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_redemptions_referee_rc
  ON referral_redemptions(referee_revenuecat_app_user_id)
  WHERE referee_revenuecat_app_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_referral_redemptions_code_status
  ON referral_redemptions(code, status);
CREATE INDEX IF NOT EXISTS idx_referrals_owner_actor
  ON referrals(owner_actor_id);
CREATE INDEX IF NOT EXISTS idx_referrals_owner_rc
  ON referrals(owner_revenuecat_app_user_id);

CREATE TABLE IF NOT EXISTS referral_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  redemption_id INTEGER NOT NULL,
  beneficiary_role TEXT NOT NULL CHECK (beneficiary_role IN ('referrer', 'referee')),
  beneficiary_actor_id TEXT,
  beneficiary_revenuecat_app_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'earned' CHECK (status IN ('earned', 'granting', 'granted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  granted_at TEXT,
  UNIQUE(redemption_id, beneficiary_role)
);

CREATE INDEX IF NOT EXISTS idx_referral_rewards_actor_status
  ON referral_rewards(beneficiary_actor_id, status);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_rc_status
  ON referral_rewards(beneficiary_revenuecat_app_user_id, status);
