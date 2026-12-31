const express = require("express");
const helmet = require("helmet");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
app.use(helmet());

// Discord Interactions endpoint: direct integration (does not depend on Bond flows).
const DISCORD_PUBLIC_KEY = process.env.DISCORD_PUBLIC_KEY || "";
const DISCORD_GUILD_ID = "1588186534589497520";
const DISCORD_KEY_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function verifyDiscordRequest(req) {
  if (!DISCORD_PUBLIC_KEY || !Buffer.isBuffer(req.body)) return false;
  const signature = req.get("x-signature-ed25519") || "";
  const timestamp = req.get("x-signature-timestamp") || "";
  if (!/^[a-f0-9]{128}$/i.test(signature) || !/^\d+$/.test(timestamp)) return false;
  try {
    const key = crypto.createPublicKey({
      key: Buffer.concat([DISCORD_KEY_PREFIX, Buffer.from(DISCORD_PUBLIC_KEY, "hex")]),
      format: "der",
      type: "spki"
    });
    return crypto.verify(null, Buffer.concat([Buffer.from(timestamp), req.body]), key, Buffer.from(signature, "hex"));
  } catch { return false; }
}

function discordReply(res, content, ephemeral = true) {
  return res.json({ type: 4, data: { content, ...(ephemeral ? { flags: 64 } : {}) } });
}

app.post("/api/discord/interactions", express.raw({ type: "application/json", limit: "16kb" }), async (req, res) => {
  if (!DISCORD_PUBLIC_KEY) return res.status(503).send("Discord public key not configured");
  if (!verifyDiscordRequest(req)) return res.status(401).send("Invalid Discord signature");

  let interaction;
  try { interaction = JSON.parse(req.body.toString("utf8")); }
  catch { return res.status(400).send("Invalid JSON"); }

  if (interaction.type === 1) return res.json({ type: 1 }); // Discord PING
  if (interaction.guild_id !== DISCORD_GUILD_ID) return discordReply(res, "Este panel solo funciona en el servidor Police Detective Simulator.");

  if (interaction.type === 2 && interaction.data?.name === "panel-canje") {
    const permissions = BigInt(interaction.member?.permissions || "0");
    if ((permissions & 8n) !== 8n) return discordReply(res, "Solo un administrador puede publicar este panel.");
    return res.json({
      type: 4,
      data: {
        content: "**Canje de recompensa Roblox**\nPulsa el botón y escribe el código que te entregó el juego. Cada código se puede usar una sola vez y vence en 15 minutos.",
        components: [{
          type: 1,
          components: [{ type: 2, style: 1, label: "Verificar código", custom_id: "reward_open_modal" }]
        }]
      }
    });
  }

  if (interaction.type === 3 && interaction.data?.custom_id === "reward_open_modal") {
    return res.json({
      type: 9,
      data: {
        custom_id: "reward_submit_code",
        title: "Verificar código Roblox",
        components: [{
          type: 1,
          components: [{
            type: 4,
            custom_id: "code",
            label: "Código de Roblox",
            style: 1,
            min_length: 11,
            max_length: 11,
            required: true,
            placeholder: "ABCDE-12345"
          }]
        }]
      }
    });
  }

  if (interaction.type === 5 && interaction.data?.custom_id === "reward_submit_code") {
    const code = String(interaction.data.components?.[0]?.components?.[0]?.value || "").trim().toUpperCase();
    const discordUserId = String(interaction.member?.user?.id || interaction.user?.id || "");
    if (!/^[A-F0-9]{5}-[A-F0-9]{5}$/.test(code)) return discordReply(res, "El formato del código no es válido.");
    try {
      const result = await pool.query(
        `UPDATE reward_codes
         SET redeemed_at = NOW(), discord_user_id = $2
         WHERE code_hash = $1 AND redeemed_at IS NULL AND expires_at > NOW()
         RETURNING user_id`,
        [hash(code), discordUserId]
      );
      if (!result.rowCount) return discordReply(res, "El código no existe, venció o ya fue canjeado.");
      return discordReply(res, "Código verificado. Vuelve a Roblox; la recompensa se entregará automáticamente.");
    } catch (error) {
      if (error.code === "23505") {
        return discordReply(res, "Esta cuenta de Roblox ya canjeó su recompensa. No se puede reclamar otra vez.");
      }
      console.error("Discord redemption failed:", error);
      return discordReply(res, "No se pudo verificar ahora. Inténtalo nuevamente en un momento.");
    }
  }

  return discordReply(res, "Interacción no reconocida.");
});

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

  // A Roblox account that has already redeemed a Discord code cannot start another reward cycle.
  const priorRedemption = await pool.query(
    "SELECT 1 FROM reward_codes WHERE user_id = $1 AND redeemed_at IS NOT NULL LIMIT 1",
    [userId]
  );
  if (priorRedemption.rowCount) {
    return res.status(409).json({ ok: false, error: "already_verified", message: "This Roblox account has already redeemed its Discord reward." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE reward_codes SET expires_at = NOW() WHERE user_id = $1 AND redeemed_at IS NULL AND expires_at > NOW()", [userId]);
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
    if (error.code === "23505") {
      return res.status(409).json({ ok: false, error: "already_verified" });
    }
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
  // Enforce one successful Discord redemption for the lifetime of each Roblox UserId.
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS reward_codes_one_redemption_per_user_idx ON reward_codes (user_id) WHERE redeemed_at IS NOT NULL");
  app.listen(PORT, () => console.log(`Rewards API listening on ${PORT}`));
}
start().catch(error => { console.error("Startup failed:", error); process.exit(1); });
