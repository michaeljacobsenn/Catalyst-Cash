#!/usr/bin/env node

const args = process.argv.slice(2);

const flagValue = (name) => {
  const prefix = `--${name}=`;
  const exactIndex = args.indexOf(`--${name}`);
  if (exactIndex >= 0) return args[exactIndex + 1] || "";
  const inline = args.find((entry) => entry.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : "";
};

const appId = flagValue("app-id") || process.env.DISCORD_APPLICATION_ID || "";
const guildId = flagValue("guild-id") || process.env.DISCORD_GUILD_ID || "";
const token = flagValue("token") || process.env.DISCORD_BOT_TOKEN || "";
const dryRun = args.includes("--dry-run");

const commands = [
  {
    name: "suggest",
    description: "Submit a Catalyst Cash product suggestion for a future release.",
    type: 1,
    options: [
      {
        name: "idea",
        description: "What should Catalyst Cash improve or add?",
        type: 3,
        required: true,
        min_length: 12,
        max_length: 900,
      },
      {
        name: "area",
        description: "Optional area, like Bills, Portfolio, Rewards, Ledger, or Community.",
        type: 3,
        required: false,
        max_length: 48,
      },
    ],
  },
];

if (dryRun) {
  console.log(JSON.stringify(commands, null, 2));
  process.exit(0);
}

if (!appId || !token) {
  throw new Error("Missing DISCORD_APPLICATION_ID or DISCORD_BOT_TOKEN.");
}

const endpoint = guildId
  ? `https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`
  : `https://discord.com/api/v10/applications/${appId}/commands`;

const response = await fetch(endpoint, {
  method: "PUT",
  headers: {
    "Authorization": `Bot ${token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(commands),
});

if (!response.ok) {
  const body = await response.text().catch(() => "");
  throw new Error(`Discord command registration failed (${response.status}): ${body || "No response body"}`);
}

console.log(`Registered ${commands.length} Discord command${commands.length === 1 ? "" : "s"}${guildId ? " for guild" : " globally"}.`);
