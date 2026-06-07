# Catalyst Cash Discord Setup

## Server Shape

- Keep `#announcements` or `#updates` read-only for release notes and status updates.
- Add a public `#suggestions` channel for product ideas and follow-up discussion.
- Add a private staff channel for suggestion intake embeds from the bot.
- Pin one short community note in `#suggestions`: use `/suggest`, include the user problem, and keep financial or account details out of the message.
- Suggestions should remain visible in `#suggestions`; the bot adds ✅ and 🛑 reactions for lightweight preference voting.
- Keep support separate from suggestions so urgent account help does not disappear into feature requests.

## Suggestion Bot

The Worker handles Discord interactions at:

```text
https://api.catalystcash.app/discord/interactions
```

Create a Discord application, add that interactions endpoint, then configure these Worker secrets/vars:

```text
DISCORD_PUBLIC_KEY
DISCORD_BOT_TOKEN
DISCORD_SUGGESTIONS_WEBHOOK
DISCORD_SUGGESTION_COOLDOWN_SECONDS
```

`DISCORD_SUGGESTION_COOLDOWN_SECONDS` defaults to `21600` seconds, which is one suggestion every 6 hours per Discord user.

Register the slash command after setting `DISCORD_APPLICATION_ID` and `DISCORD_BOT_TOKEN` locally:

```sh
npm run discord:commands:register
```

For faster testing in one server, also set `DISCORD_GUILD_ID`; remove it when registering globally.

Review the current server shape and create the public suggestions channel when missing:

```sh
npm run discord:server:review
npm run discord:server:setup
```

## Suggested Roles

- `Founder` or `Team`: can see the private intake channel.
- `Early Access`: can discuss future features and help prioritize suggestions.
- `Announcements`: optional opt-in role for release pings.

## Operating Rhythm

- Review new suggestions weekly.
- Move promising ideas into the product backlog with the Discord suggestion ID.
- Reply publicly only when there is a clear decision, shipped fix, or useful workaround.
- Avoid promising exact release dates until the work is already in a release branch.

## Announcement Hygiene

- Use `npm run announce:discord:dry` before posting generated release notes.
- Keep each embed field under Discord's field limit; the announce script now fails before sending invalid payloads.
- Keep release notes customer-facing and avoid internal deployment, backup, or infrastructure details.
