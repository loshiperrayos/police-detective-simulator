CREATE TABLE IF NOT EXISTS reward_codes (
  id BIGSERIAL PRIMARY KEY,
  code_hash CHAR(64) NOT NULL UNIQUE,
  user_id VARCHAR(20) NOT NULL,
  discord_user_id VARCHAR(25),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS reward_codes_user_pending_idx
  ON reward_codes (user_id, redeemed_at, claimed_at);
-- One successful Discord redemption per Roblox account, permanently.
CREATE UNIQUE INDEX IF NOT EXISTS reward_codes_one_redemption_per_user_idx
  ON reward_codes (user_id)
  WHERE redeemed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS reward_codes_expiry_idx
  ON reward_codes (expires_at);
