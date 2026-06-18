-- Referral offer-code fulfillment.
--
-- This migration is safe for a populated production referral_rewards table:
-- SQLite/D1 cannot alter a CHECK constraint in place, so we rebuild the table,
-- copy every existing row with its original id/status/timestamps, then recreate
-- the indexes. Existing economics remain unchanged; this only adds code_issued
-- as a durable intermediate reward state.

DROP TABLE IF EXISTS referral_rewards_next;

CREATE TABLE IF NOT EXISTS referral_rewards_next (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  redemption_id INTEGER NOT NULL,
  beneficiary_role TEXT NOT NULL CHECK (beneficiary_role IN ('referrer', 'referee')),
  beneficiary_actor_id TEXT,
  beneficiary_revenuecat_app_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'earned' CHECK (status IN ('earned', 'granting', 'code_issued', 'granted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  granted_at TEXT,
  UNIQUE(redemption_id, beneficiary_role)
);

INSERT INTO referral_rewards_next (
  id,
  redemption_id,
  beneficiary_role,
  beneficiary_actor_id,
  beneficiary_revenuecat_app_user_id,
  status,
  created_at,
  granted_at
)
SELECT
  id,
  redemption_id,
  beneficiary_role,
  beneficiary_actor_id,
  beneficiary_revenuecat_app_user_id,
  status,
  created_at,
  granted_at
FROM referral_rewards;

DROP TABLE referral_rewards;
ALTER TABLE referral_rewards_next RENAME TO referral_rewards;

CREATE INDEX IF NOT EXISTS idx_referral_rewards_actor_status
  ON referral_rewards(beneficiary_actor_id, status);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_rc_status
  ON referral_rewards(beneficiary_revenuecat_app_user_id, status);

CREATE TABLE IF NOT EXISTS referral_offer_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL CHECK (plan IN ('monthly', 'annual')),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'issued', 'redeemed', 'void')),
  issued_to_actor_id TEXT,
  issued_to_rc_app_user_id TEXT,
  redemption_id INTEGER,
  issued_at TEXT,
  redeemed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_referral_offer_codes_plan_status
  ON referral_offer_codes(plan, status, id);
CREATE INDEX IF NOT EXISTS idx_referral_offer_codes_issued_rc
  ON referral_offer_codes(issued_to_rc_app_user_id, status);
CREATE INDEX IF NOT EXISTS idx_referral_offer_codes_redemption
  ON referral_offer_codes(redemption_id, status);
