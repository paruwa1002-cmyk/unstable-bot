# Unstabled Bot

Discord.js bot with:

- ticket system,
- welcome and leave messages,
- `/add`, which gives a role and sends a clean clan-add log,
- `/play`, which announces an admin's game session,
- YouTube new video notifications.

## Setup

1. Install Node.js.
2. In the bot folder, run:

```bash
npm install
```

3. Copy `.env.example` to `.env` and fill in the bot token, application ID, and server ID.
4. Set channel and role IDs in `config.json`.
5. Start the bot:

```bash
npm start
```

## Commands

- `/ticket-panel` - sends the ticket creation panel with an Application/Help dropdown. You can also set custom `title`, `description`, `footer`, and `placeholder` directly in the command.
- `/add user:@player role:@role` - gives the selected role. If no role is selected, the bot uses `defaultClanRoleId` from `config.json`.
- `/play when:today 8 PM game:Minecraft` - sends a clean announcement that the admin will play a specific game at a specific time.

## YouTube

Set these values in `config.json`:

- `youtubeChannelId` - the YouTube channel ID to watch.
- `youtubeNotifyChannelId` - the Discord channel ID for notifications.
- `youtubeMentionRoleId` - optional role ID to ping; it can stay empty.
- `youtubeCheckEveryMinutes` - how often the bot checks for new videos.

On the first start, the bot saves the newest video and does not spam old uploads. It only notifies about future videos.

Required bot permissions:

- Manage Roles,
- Manage Channels,
- Send Messages,
- Embed Links,
- Read Message History.
