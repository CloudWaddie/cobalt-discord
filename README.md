# Cobalt Discord

A Discord bot that turns supported media links into public download cards using Discord Components V2. Each result includes a download link. When the media fits the smaller of Discord's per-interaction upload limit and the bot's configured cap, the bot also attaches it to the card. Supported MP4, WebM, image, and GIF attachments appear as inline previews when Discord can render them.

## Run with Docker Compose

1. Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications). Under Installation, enable **User Install** and **Guild Install**, then select **Discord Provided Link**. Set the User Install scope to `applications.commands` and the Guild Install scopes to `bot` and `applications.commands`. Use the link to choose **Add to My Apps** or **Add to Server**. Give it View Channel, Send Messages, and Attach Files in the channels where it will run. Enable Send Messages in Threads if you use it in threads. The bot uses the Guilds intent and requires no privileged intents.
2. Copy `.env.example` to `.env` and fill in the settings below.
3. Run `docker compose up -d --build`. Use `docker compose logs -f bot` to check startup and command registration.

| Setting | Value |
| --- | --- |
| `DISCORD_TOKEN` | Bot token from the Discord Developer Portal |
| `ADMIN_USER_ID` | Your Discord user ID. Enable Developer Mode, then use Copy User ID on your profile. |
| `COBALT_API_URL` | Public base URL of your Cobalt instance |
| `COBALT_INTERNAL_URL` | Optional internal Docker/localhost URL for Cobalt (e.g. `http://cobalt:9000`). Routes bot API calls and tunnel downloads locally with zero public egress while keeping public download links for Discord users. |
| `COBALT_API_KEY` | Instance API key. Leave it empty if the instance allows unauthenticated requests. |
| `COBALT_WEB_URL` | Optional URL of the Cobalt web app, such as `https://cobalt.example.com/`. Download buttons for media the bot converts itself open the link there. |
| `DISCORD_GUILD_ID` | Optional server ID for server-only registration. Leave empty for global registration and User Install support. |
| `MAX_ATTACHMENT_MIB` | Optional per-file upload cap, from 1 to 100 MiB. Defaults to 25 MiB. Discord may impose a lower limit. |

Use a Cobalt instance you operate or have permission to use. Cobalt tunnel links need to be reachable by Discord users. When media is too large or the bot cannot fetch or upload it, the card still includes the download link. When media needs merging or conversion, such as YouTube video with separate audio, the bot asks Cobalt for the source streams and converts them with ffmpeg, as the Cobalt web app does. The Docker image includes ffmpeg; install it yourself for local development. The download button for those files opens the Cobalt web app when `COBALT_WEB_URL` is set, otherwise a Cobalt server-side link. The bot retries failed Cobalt transfers and requests fresh links up to twice. If Cobalt still sends an empty file, the bot shows an error instead of a link. Cobalt links may expire. While it works, the reply shows a checklist of steps (find, download, upload) with a progress bar when the server reports a file size or an estimate, or the amount downloaded when the size is unknown. When a video is too large to attach, the card offers a button to retry at a lower quality. Choose the **Fit** quality to have the bot start from the best quality and step down until the file fits the upload limit, skipping resolutions the source does not have. Set `upload` to Catbox (permanent), Litterbox (kept 72 hours) or tmpfiles.org (kept 60 minutes) to send the file to that host instead of attaching it, for files up to 200 MiB (100 MiB on tmpfiles.org). The card embeds videos and images from the host's direct link; tmpfiles.org direct links expire after a few minutes, so its embeds may stop playing. If the host upload fails, the bot attaches the file when it fits Discord's limit. Without `upload`, **Fit** targets Discord's limit; with it, the host's limit. Hosted transfers allow 3 minutes. The bot allows up to 45 seconds to fetch an attachment.

All commands are available in server channels and DMs with User Install and global command registration.

Startup replaces the slash command list for this bot in the chosen scope. If you switch scopes, commands in the previous scope may need to be removed separately.

## Commands

| Command | Behavior |
| --- | --- |
| `/download url [mode] [quality] [upload]` | Get the file, or choose from multiple files on a public picker card with up to four numbered choices and matching thumbnails per page where available. Pickers remain active for up to ten minutes while the bot stays online. |
| `Apps → Download media` | Message context menu: right-click or long-press any message with a link to download it with **Fit** quality. |
| `/stats` | View a PNG activity graph, request totals, and success rate. Buttons switch between 7 days, 30 days, and all time. In a server it shows server activity. In DMs it shows your own activity. |
| `/admin stats` | View bot-wide totals and the five most frequent error codes. |
| `/admin clear-errors [code]` | Clear recorded error stats (all errors, or a single error code). |
| `/admin status` | Check uptime, API latency, and Cobalt version. The Details button shows the build and supported services. |
| `/help` | View usage and an example. The Supported sites button lists the services the Cobalt instance reports. |

The bot requests public replies, including operator command output. In servers where the bot is only installed to a user account, Discord limits replies to the invoking user if **Use External Apps** is disabled. Install the bot to the server for public replies there. The bot uses the Gateway, so leave the Interactions Endpoint URL blank. Only `ADMIN_USER_ID` can run operator commands or change the date range on a cross-server stats card.

Stats count one result per processed `/download` command. A posted picker or download link counts as successful. Picker selections and file uploads do not add extra attempts. Each lower-quality retry counts as a new attempt. SQLite stores the interaction ID, Discord user ID, server ID when applicable, timestamp, and outcome. Requests logged before personal stats were added still count toward server and bot-wide totals. The Compose volume preserves stats across restarts.

## Appearance

On startup the bot uploads its icons as application emojis named `cd_*` and removes outdated `cd_*` emojis. If the upload fails, cards fall back to text symbols. The bot also sets its custom status, and fills in an app description, avatar and banner only where none is set, so your own profile choices are kept.

## Develop locally

Use Node.js 24 or newer with ffmpeg on your PATH. Run `npm ci`, `npm test`, then `npm start` with your `.env` in place.

[Cobalt API documentation](https://github.com/zImPatrick/cobalt/blob/meowing.de/docs/api.md)
