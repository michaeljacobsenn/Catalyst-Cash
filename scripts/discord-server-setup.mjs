#!/usr/bin/env node

const args = process.argv.slice(2);

const flagValue = (name) => {
  const prefix = `--${name}=`;
  const exactIndex = args.indexOf(`--${name}`);
  if (exactIndex >= 0) return args[exactIndex + 1] || "";
  const inline = args.find((entry) => entry.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : "";
};

const token = flagValue("token") || process.env.DISCORD_BOT_TOKEN || "";
const guildId = flagValue("guild-id") || process.env.DISCORD_GUILD_ID || "";
const founderRoleId = flagValue("founder-role-id") || process.env.DISCORD_FOUNDER_ROLE_ID || "";
const moderatorRoleId = flagValue("moderator-role-id") || process.env.DISCORD_MODERATOR_ROLE_ID || "";
const botRoleId = flagValue("bot-role-id") || process.env.DISCORD_BOT_ROLE_ID || "";
const dryRun = args.includes("--dry-run");
const shouldCreate = args.includes("--create");
const shouldFixPermissions = args.includes("--fix-permissions");

const PERMISSIONS = {
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  ADD_REACTIONS: 1n << 6n,
  MANAGE_CHANNELS: 1n << 4n,
  USE_APPLICATION_COMMANDS: 1n << 31n,
};

const headers = token
  ? { Authorization: `Bot ${token}`, "Content-Type": "application/json" }
  : { "Content-Type": "application/json" };

async function discord(path, options = {}) {
  if (!token && !dryRun) {
    throw new Error("Missing DISCORD_BOT_TOKEN or --token.");
  }
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Discord API failed (${response.status}) for ${path}: ${body || "No response body"}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

async function putChannelPermission(channelId, overwriteId, payload) {
  return discord(`/channels/${channelId}/permissions/${overwriteId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

function byName(collection, name) {
  const target = normalizeName(name);
  return collection.find((entry) => normalizeName(entry?.name) === target);
}

function normalizeName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function hasNameLike(collection, names) {
  const normalizedNames = names.map(normalizeName);
  return collection.some((entry) => {
    const normalized = normalizeName(entry?.name);
    return normalizedNames.some((name) => normalized === name || normalized.endsWith(`-${name}`));
  });
}

function permissionBits(...keys) {
  return keys.reduce((value, key) => value | (PERMISSIONS[key] || 0n), 0n).toString();
}

function roleByName(roles, name) {
  const target = normalizeName(name);
  const matches = roles.filter((entry) => normalizeName(entry?.name) === target);
  if (matches.length > 1) {
    throw new Error(`Ambiguous Discord role name "${name}". Pass an explicit role id before using --fix-permissions.`);
  }
  return matches[0] || null;
}

function roleById(roles, id, label) {
  if (!id) return null;
  const role = roles.find((entry) => String(entry?.id || "") === String(id));
  if (!role) {
    throw new Error(`Configured Discord ${label} role id ${id} was not found in this guild.`);
  }
  return role;
}

function botRole(roles) {
  const configured = roleById(roles, botRoleId, "bot");
  if (configured) return configured;
  return roles.find((role) => role.managed && normalizeName(role.name) === "catalyst-cash") ||
    roleByName(roles, "Catalyst Cash");
}

function channelByAnyName(channels, names) {
  for (const name of names) {
    const match = byName(channels, name);
    if (match) return match;
  }
  return null;
}

function readOverwrite(channel, id) {
  return (channel.permission_overwrites || []).find((entry) => String(entry.id) === String(id));
}

function overwriteHasDeny(channel, id, permission) {
  const overwrite = readOverwrite(channel, id);
  if (!overwrite) return false;
  return (BigInt(overwrite.deny || "0") & permission) === permission;
}

function overwriteHasAllow(channel, id, permission) {
  const overwrite = readOverwrite(channel, id);
  if (!overwrite) return false;
  return (BigInt(overwrite.allow || "0") & permission) === permission;
}

function permissionReport(channels, roles) {
  const everyoneId = guildId;
  const bot = botRole(roles);
  const updates = channelByAnyName(channels, ["updates", "announcements"]);
  const suggestions = byName(channels, "suggestions");
  const support = byName(channels, "support");
  const staffChannels = channels.filter((channel) =>
    ["staff-chat", "bot-commands"].some((name) => {
      const normalized = normalizeName(channel.name);
      const target = normalizeName(name);
      return normalized === target || normalized.endsWith(`-${target}`);
    })
  );

  const checks = [];
  if (updates) {
    checks.push({
      name: `${updates.name} read-only`,
      ok: overwriteHasDeny(updates, everyoneId, PERMISSIONS.SEND_MESSAGES),
      note: "Everyone should be able to read updates, but only staff/bots should post.",
    });
  }
  if (suggestions) {
    checks.push({
      name: "suggestions public access",
      ok: overwriteHasAllow(suggestions, everyoneId, PERMISSIONS.VIEW_CHANNEL | PERMISSIONS.SEND_MESSAGES | PERMISSIONS.ADD_REACTIONS | PERMISSIONS.USE_APPLICATION_COMMANDS),
      note: "Everyone should be able to submit suggestions and vote.",
    });
    if (bot) {
      checks.push({
        name: "suggestions bot access",
        ok: overwriteHasAllow(suggestions, bot.id, PERMISSIONS.VIEW_CHANNEL | PERMISSIONS.SEND_MESSAGES | PERMISSIONS.EMBED_LINKS | PERMISSIONS.ADD_REACTIONS | PERMISSIONS.READ_MESSAGE_HISTORY),
        note: "Catalyst Cash bot needs to post embeds and add voting reactions.",
      });
    }
  }
  if (support) {
    checks.push({
      name: "support public access",
      ok: overwriteHasAllow(support, everyoneId, PERMISSIONS.VIEW_CHANNEL | PERMISSIONS.SEND_MESSAGES),
      note: "Support should remain visible and separate from suggestions.",
    });
  }
  for (const channel of staffChannels) {
    checks.push({
      name: `${channel.name} private`,
      ok: overwriteHasDeny(channel, everyoneId, PERMISSIONS.VIEW_CHANNEL),
      note: "Staff channels should be hidden from everyone by default.",
    });
  }
  return checks;
}

function recommendationReport(channels, roles) {
  const checks = [
    {
      name: "updates channel",
      ok: Boolean(byName(channels, "updates") || byName(channels, "announcements")),
      note: "Read-only product updates and release notes.",
    },
    {
      name: "suggestions channel",
      ok: Boolean(byName(channels, "suggestions")),
      note: "Public `/suggest` submissions and voting.",
    },
    {
      name: "support channel",
      ok: Boolean(byName(channels, "support")),
      note: "Separate help requests from product ideas.",
    },
    {
      name: "staff intake",
      ok: hasNameLike(channels, ["staff-chat", "bot-commands"]),
      note: "Private triage channel for team operations.",
    },
    {
      name: "Founder role",
      ok: Boolean(byName(roles, "Founder")),
      note: "Private channel access and release operations.",
    },
    {
      name: "Moderator role",
      ok: Boolean(byName(roles, "Moderator")),
      note: "Community cleanup and suggestion moderation.",
    },
  ];
  return checks;
}

async function createSuggestionChannel(channels) {
  if (byName(channels, "suggestions")) return null;
  const communityCategory =
    byName(channels, "💬 COMMUNITY 💬") ||
    byName(channels, "COMMUNITY") ||
    channels.find((channel) => channel.type === 4 && /community/i.test(channel.name || ""));
  return discord(`/guilds/${guildId}/channels`, {
    method: "POST",
    body: JSON.stringify({
      name: "suggestions",
      type: 0,
      parent_id: communityCategory?.id,
      topic: "Submit product ideas with /suggest. Vote with ✅ for yes or 🛑 for wait.",
      reason: "Catalyst Cash suggestion voting channel",
    }),
  });
}

async function fixPermissionOverwrites(channels, roles) {
  const everyoneId = guildId;
  const bot = botRole(roles);
  const founder = roleById(roles, founderRoleId, "founder") || roleByName(roles, "Founder");
  const moderator = roleById(roles, moderatorRoleId, "moderator") || roleByName(roles, "Moderator");
  const updates = channelByAnyName(channels, ["updates", "announcements"]);
  const suggestions = byName(channels, "suggestions");
  const support = byName(channels, "support");
  const staffChannels = channels.filter((channel) =>
    ["staff-chat", "bot-commands"].some((name) => {
      const normalized = normalizeName(channel.name);
      const target = normalizeName(name);
      return normalized === target || normalized.endsWith(`-${target}`);
    })
  );
  const changed = [];

  if (updates) {
    await putChannelPermission(updates.id, everyoneId, {
      type: 0,
      allow: permissionBits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY"),
      deny: permissionBits("SEND_MESSAGES"),
    });
    changed.push(`${updates.name}: public read-only`);
  }

  if (suggestions) {
    await putChannelPermission(suggestions.id, everyoneId, {
      type: 0,
      allow: permissionBits("VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY", "ADD_REACTIONS", "USE_APPLICATION_COMMANDS"),
      deny: "0",
    });
    if (bot) {
      await putChannelPermission(suggestions.id, bot.id, {
        type: 0,
        allow: permissionBits("VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY", "ADD_REACTIONS", "EMBED_LINKS", "USE_APPLICATION_COMMANDS"),
        deny: "0",
      });
    }
    changed.push("suggestions: public submit/vote access");
  }

  if (support) {
    await putChannelPermission(support.id, everyoneId, {
      type: 0,
      allow: permissionBits("VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY", "USE_APPLICATION_COMMANDS"),
      deny: "0",
    });
    changed.push("support: public support access");
  }

  for (const channel of staffChannels) {
    await putChannelPermission(channel.id, everyoneId, {
      type: 0,
      allow: "0",
      deny: permissionBits("VIEW_CHANNEL"),
    });
    for (const role of [founder, moderator, bot].filter(Boolean)) {
      await putChannelPermission(channel.id, role.id, {
        type: 0,
        allow: permissionBits("VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY", "EMBED_LINKS", "ADD_REACTIONS", "USE_APPLICATION_COMMANDS"),
        deny: "0",
      });
    }
    changed.push(`${channel.name}: staff-only visibility`);
  }

  return changed;
}

if (dryRun) {
  console.log(JSON.stringify({
    intent: shouldCreate ? "review-and-create-missing" : "review-only",
    requiresGuildId: !guildId,
    recommendedChannels: ["updates", "suggestions", "support", "private staff intake"],
    recommendedRoles: ["Founder", "Moderator", "Early Access", "Announcements"],
  }, null, 2));
  process.exit(0);
}

if (!guildId) {
  throw new Error("Missing DISCORD_GUILD_ID or --guild-id.");
}

const [channels, roles] = await Promise.all([
  discord(`/guilds/${guildId}/channels`),
  discord(`/guilds/${guildId}/roles`),
]);

let createdChannel = null;
if (shouldCreate) {
  createdChannel = await createSuggestionChannel(channels);
}
if (createdChannel) {
  channels.push(createdChannel);
}
let permissionChanges = [];
if (shouldFixPermissions) {
  permissionChanges = await fixPermissionOverwrites(channels, roles);
}
const refreshedChannels = shouldFixPermissions || createdChannel
  ? await discord(`/guilds/${guildId}/channels`)
  : channels;

console.log(JSON.stringify({
  guildId,
  checks: recommendationReport(refreshedChannels, roles),
  permissionChecks: permissionReport(refreshedChannels, roles),
  permissionChanges,
  created: createdChannel ? { id: createdChannel.id, name: createdChannel.name } : null,
}, null, 2));
