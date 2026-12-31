// Register the guild slash command. Keep the bot token private.
const applicationId = process.env.DISCORD_APPLICATION_ID;
const botToken = process.env.DISCORD_BOT_TOKEN;
const guildId = "1588186534589497520";

if (!applicationId || !botToken) {
  console.error("Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN before running this script.");
  process.exit(1);
}

async function main() {
  const response = await fetch(
    `https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify([{
        name: "panel-canje",
        description: "Publica el panel para canjear códigos de Roblox",
        default_member_permissions: "8",
        dm_permission: false,
        type: 1
      }])
    }
  );

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Discord command registration failed:", response.status, body);
    process.exit(1);
  }
  console.log("Slash command registered:", body.map(command => command.name).join(", "));
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
