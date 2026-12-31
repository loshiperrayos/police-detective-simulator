const express = require("express");
const helmet = require("helmet");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
app.use(helmet());
app.use(express.json({ limit: "16kb" }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false }
});

const PORT = Number(process.env.PORT || 3000);
const TTL_MINUTES = Math.max(1, Number(process.env.CODE_TTL_MINUTES || 15));
const ROBLOX_SECRET = process.env.ROBLOX_API_SECRET;
const BOND_SECRET = process.env.BOND_API_SECRET;

if (!ROBLOX_SECRET || !BOND_SECRET || !process.env.DATABASE_URL) {
  console.error("Faltan DATABASE_URL, ROBLOX_API_SECRET o BOND_API_SECRET.");
  process.exit(1);
}

const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const makeCode = () => {
  const raw = crypto.randomBytes(5).toString("hex").toUpperCase();
  return raw.match(/.{1,5}/g).join("-");
};
const safeEqual = (a, b) => {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
};
const requireSecret = (expected, header) => (req, res, next) => {
  if (!safeEqual(req.get(header), expected)) return res.status(401).json({ ok: false, error: "unauthorized" });
  next();
};
const robloxAuth = requireSecret(ROBLOX_SECRET, "x-roblox-secret");
const bondAuth = requireSecret(BOND_SECRET, "x-bond-secret");

app.get("/health", (_req, res) => res.json({ ok: true, service: "police-detective-rewards" }));

// Roblox server creates a one-time code for the requesting player's UserId.
app.post("/api/roblox/create-code", robloxAuth, async (req, res) => {
  const userId = String(req.body.userId || "");
  if (!/^\d{1,20}$/.test(userId)) return res.status(400).json({ ok: false, error: "invalid_user_id" });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE reward_codes SET expires_at = NOW() WHERE user_id = $1 AND redeemed_at IS NULL AND expired_at IS NULL", [userId]);
    let code, codeHash;
    for (let attempt = 0; attempt < 5; attempt++) {
      code = makeCode();
      codeHash = hash(code);
      const exists = await client.query("SELECT 1 FROM reward_codes WHERE code_hash = $1", [codeHash]);
      if (!exists.rowCount) break;
      code = null;
    }
    if (!code) throw new Error("Could not generate unique code");
    await client.query(
      "INSERT INTO reward_codes (code_hash, user_id, expires_at) VALUES ($1, $2, NOW() + ($3 || ' minutes')::interval)",
      [codeHash, userId, String(TTL_MINUTES)]
    );
    await client.query("COMMIT");
    res.json({ ok: true, code, expiresInMinutes: TTL_MINUTES });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(error);
    res.status(500).json({ ok: false, error: "server_error" });
  } finally { client.release(); }
});

// Bond redeems the code. The conditional update guarantees one successful redemption.
app.post("/api/discord/redeem", bondAuth, async (req, res) => {
  const code = String(req.body.code || "").trim().toUpperCase();
  const discordUserId = String(req.body.discordUserId || "");
  if (!/^[A-F0-9]{5}(?:-[A-F0-9]{5})$/.test(code) || !/^\d{5,25}$/.test(discordUserId)) {
    return res.status(400).json({ ok: false, error: "invalid_input" });
  }
  try {
    const result = await pool.query(
      `UPDATE reward_codes
       SET redeemed_at = NOW(), discord_user_id = $2
       WHERE code_hash = $1 AND redeemed_at IS NULL AND expires_at > NOW()
       RETURNING user_id`,
      [hash(code), discordUserId]
    );
    if (!result.rowCount) return res.status(400).json({ ok: false, error: "invalid_expired_or_used" });
    res.json({ ok: true, message: "Código verificado. Vuelve al juego para recibir la recompensa." });
  } catch (error) {
    console.error(error);
    res.status(500).json({ ok: false, error: "server_error" });
  }
});

// Roblox polls this endpoint; each UserId can claim only once.
app.post("/api/roblox/claim", robloxAuth, async (req, res) => {
  const userId = String(req.body.userId || "");
  if (!/^\d{1,20}$/.test(userId)) return res.status(400).json({ ok: false, error: "invalid_user_id" });
  try {
    const result = await pool.query(
      `UPDATE reward_codes SET claimed_at = NOW()
       WHERE id = (
         SELECT id FROM reward_codes
         WHERE user_id = $1 AND redeemed_at IS NOT NULL AND claimed_at IS NULL
         ORDER BY redeemed_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       RETURNING id`,
      [userId]
    );
    res.json({ ok: true, rewardReady: result.rowCount === 1 });
  } catch (error) {
    console.error(error);
    res.status(500).json({ ok: false, error: "server_error" });
  }
});

async function start() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reward_codes (
      id BIGSERIAL PRIMARY KEY,
      code_hash CHAR(64) NOT NULL UNIQUE,
      user_id VARCHAR(20) NOT NULL,
      discord_user_id VARCHAR(25),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      redeemed_at TIMESTAMPTZ,
      claimed_at TIMESTAMPTZ
    )
  `);
  await pool.query("CREATE INDEX IF NOT EXISTS reward_codes_user_pending_idx ON reward_codes (user_id, redeemed_at, claimed_at)");
  app.listen(PORT, () => console.log(`Rewards API listening on ${PORT}`));
}
start().catch(error => { console.error("Startup failed:", error); process.exit(1); });
