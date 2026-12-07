import {
  AttachmentBuilder, Client, DefaultRestOptions, GatewayIntentBits, type ChatInputCommandInteraction,
  type ButtonInteraction, type StringSelectMenuInteraction,
} from 'discord.js';
import { closeAttachments, fetchAttachment } from './attachment.js';
import { createCobalt, DownloadError, httpUrl, type Media } from './cobalt.js';
import { commands } from './commands.js';
import { openStats, periods, type Period, type StatsScope } from './stats.js';
import { attachmentProgress, downloadView, helpView, pickerPageSize, pickerView, problem, processing, statsView, statusView } from './views.js';

const token = process.env.DISCORD_TOKEN?.trim();
const admin = process.env.ADMIN_USER_ID?.trim();
const guild = process.env.DISCORD_GUILD_ID?.trim();
const endpoint = httpUrl(process.env.COBALT_API_URL?.trim());
const maxMiB = Number(process.env.MAX_ATTACHMENT_MIB ?? '25');
const snowflake = /^\d{17,20}$/;
if (!token || !admin || !snowflake.test(admin) || (guild && !snowflake.test(guild))
  || !endpoint || endpoint.search || endpoint.hash || !Number.isInteger(maxMiB) || maxMiB < 1 || maxMiB > 100) {
  console.error('Check DISCORD_TOKEN, ADMIN_USER_ID, DISCORD_GUILD_ID, COBALT_API_URL, and MAX_ATTACHMENT_MIB in .env.');
  process.exit(1);
}

const cobalt = createCobalt(endpoint, process.env.COBALT_API_KEY?.trim() ?? '');
const stats = openStats();
const requestMultipart = fetch as unknown as typeof DefaultRestOptions.makeRequest;
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
  rest: {
    // Send multipart bodies with the same Node implementation that creates the FormData.
    makeRequest: (url, init) => init.body instanceof FormData
      ? requestMultipart(url, init)
      : DefaultRestOptions.makeRequest(url, init),
  },
});
const pickers = new Map<string, { items: Media[]; expires: number }>();
const pickerLifetime = 10 * 60_000;
const cleanup = setInterval(() => {
  for (const [id, picker] of pickers) {
    if (picker.expires <= Date.now()) pickers.delete(id);
  }
}, 60_000);
cleanup.unref();

const mimeExtensions: Record<string, string> = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/webm': 'webm',
};
const busy = () => problem('Bot is busy', 'Try again in a moment.');
const forbidden = () => problem('Admin access required', 'Only the configured bot administrator can use this control.');
let active = 0;
const activeLimit = 3;

async function showDownload(interaction: ChatInputCommandInteraction | StringSelectMenuInteraction, item: Media) {
  const limit = Math.min(interaction.attachmentSizeLimit || 10 * 1024 ** 2, maxMiB * 1024 ** 2);
  await interaction.editReply(processing('Downloading attachment', 'Checking the file size…')).catch(() => {});
  let nextUpdate = performance.now() + 1_000;
  let pendingUpdate: Promise<void> | undefined;
  const file = await fetchAttachment(item.url, limit, (received, total, estimated) => {
    const now = performance.now();
    if (pendingUpdate || now < nextUpdate) return;
    nextUpdate = now + 2_000;
    pendingUpdate = interaction.editReply(attachmentProgress(received, total, estimated))
      .then(() => {}, () => {})
      .finally(() => { pendingUpdate = undefined; });
  });
  await pendingUpdate;
  if ('reason' in file) {
    if (file.reason === 'source' || file.reason === 'timeout' || file.reason === 'format') {
      console.warn(`Attachment transfer failed: ${file.diagnostic ?? file.reason}.`);
    }
    return interaction.editReply(downloadView(item, { reason: file.reason, limit }));
  }

  const extension = file.type && mimeExtensions[file.type];
  const baseName = file.filename ?? item.filename;
  const filename = extension && !/\.[a-z0-9]{1,8}$/i.test(baseName)
    ? `${baseName}.${extension}` : baseName;
  // Match Discord's attachment URL against a filename without spaces or non-ASCII characters.
  const uploadName = filename.replace(/[^a-z0-9._-]/gi, '_');
  const attachment = new AttachmentBuilder(file.buffer, { name: uploadName });
  const inline = /\.(mp4|webm)$/i.test(uploadName) && (!file.type
    || ['video/mp4', 'video/webm', 'application/octet-stream'].includes(file.type));
  const result = { ...item, filename };
  const options = { attachment, size: file.buffer.length };
  await interaction.editReply(processing('Uploading to Discord', 'Sending the attachment…')).catch(() => {});
  for (const preview of inline ? [true, false] : [false]) {
    try {
      return await interaction.editReply(downloadView(result, { ...options, inline: preview }));
    } catch (error) {
      console.warn(`Discord ${preview ? 'video preview' : 'attachment'} upload failed${discordErrorCode(error)}.`);
    }
  }
  return interaction.editReply(downloadView(result, { size: file.buffer.length, reason: 'upload' }));
}

async function download(interaction: ChatInputCommandInteraction) {
  const guildId = interaction.guildId;
  if (active >= activeLimit) {
    await interaction.reply(busy());
    return;
  }
  active++;
  try {
    const url = httpUrl(interaction.options.getString('url', true));
    if (!url) {
      await interaction.reply(problem('Invalid link', 'Enter a full http or https media link.'));
      stats.record(interaction.id, guildId, interaction.user.id, 'bot.invalid_url');
      return;
    }
    await interaction.reply(processing());
    const mode = interaction.options.getString('mode') ?? 'auto';
    const quality = mode === 'audio' ? undefined : interaction.options.getString('quality') ?? undefined;
    try {
      const result = await cobalt.download(url.href, mode, quality);
      if (result.type === 'file') {
        await showDownload(interaction, result.item);
      } else {
        if (pickers.size >= 500) pickers.delete(pickers.keys().next().value!);
        pickers.set(interaction.id, { items: result.items, expires: Date.now() + pickerLifetime });
        await interaction.editReply(pickerView(interaction.id, result.items, 0));
      }
    } catch (error) {
      stats.record(interaction.id, guildId, interaction.user.id, error instanceof DownloadError ? error.code : 'bot.delivery');
      if (!(error instanceof DownloadError)) throw error;
      await interaction.editReply(problem(error.title, error.message));
      return;
    }
    stats.record(interaction.id, guildId, interaction.user.id, null);
  } finally {
    active--;
  }
}

function discordErrorCode(error: unknown) {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return typeof code === 'number' || (typeof code === 'string' && /^[A-Z_0-9]+$/.test(code)) ? ` (${code})` : '';
}

async function showStats(
  interaction: ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction,
  period: Period, scope: StatsScope,
) {
  if (interaction.isChatInputCommand()) await interaction.deferReply();
  else await interaction.deferUpdate();
  const totals = stats.read(period, scope);
  try {
    return await interaction.editReply(statsView(period, totals, scope));
  } catch (error) {
    console.warn(`Discord stats image could not be rendered or sent${discordErrorCode(error)}.`);
    return interaction.editReply(statsView(period, totals, scope, false));
  }
}

async function handleCommand(interaction: ChatInputCommandInteraction) {
  const guildId = interaction.guildId;
  switch (interaction.commandName) {
    case 'download':
      return download(interaction);
    case 'help':
      return interaction.reply(helpView());
    case 'stats': {
      const scope: StatsScope = guildId ? { kind: 'guild', id: guildId } : { kind: 'personal', id: interaction.user.id };
      return showStats(interaction, '7d', scope);
    }
    case 'admin':
      if (interaction.user.id !== admin) return interaction.reply(forbidden());
      if (interaction.options.getSubcommand() === 'stats') {
        const scope = { kind: 'global' } as const;
        return showStats(interaction, '7d', scope);
      }
      await interaction.reply(processing('Checking Cobalt', 'Waiting for the instance to respond.'));
      return interaction.editReply(statusView(await cobalt.status(), process.uptime()));
  }
}

async function handleComponent(interaction: ButtonInteraction | StringSelectMenuInteraction) {
  const [action, id, position, range] = interaction.customId.split(':');
  if (action === 'status' && interaction.isButton() && (id === 'details' || id === 'summary')) {
    if (interaction.user.id !== admin) return interaction.reply(forbidden());
    await interaction.deferUpdate();
    return interaction.editReply(statusView(await cobalt.status(), process.uptime(), id === 'details'));
  }
  if (action === 'stats') {
    let scope: StatsScope;
    if (id === 'global') {
      if (interaction.user.id !== admin) return interaction.reply(forbidden());
      scope = { kind: 'global' };
    } else if (id === 'guild' && interaction.guildId) {
      scope = { kind: 'guild', id: interaction.guildId };
    } else if (id === 'personal') {
      if (position !== interaction.user.id) {
        return interaction.reply(problem('Personal statistics', 'Use `/stats` to view your own download activity.'));
      }
      scope = { kind: 'personal', id: interaction.user.id };
    } else {
      return;
    }
    const value = interaction.isStringSelectMenu() ? interaction.values[0] : id === 'personal' ? range : position;
    if (!value || !Object.hasOwn(periods, value)) return interaction.deferUpdate();
    return showStats(interaction, value as Period, scope);
  }
  if (action !== 'pick' && action !== 'page') return;
  const picker = pickers.get(id);
  if (!picker || picker.expires <= Date.now()) {
    return interaction.update(problem('Selection expired', 'Run `/download` again for a new selection.'));
  }
  if (action === 'page' && interaction.isButton()) {
    const page = Number(position);
    if (!Number.isInteger(page) || page < 0 || page >= Math.ceil(picker.items.length / pickerPageSize)) {
      return interaction.deferUpdate();
    }
    return interaction.update(pickerView(id, picker.items, page));
  }
  if (!interaction.isStringSelectMenu()) return;
  const item = picker.items[Number(interaction.values[0])];
  if (!item) return interaction.reply(problem('File unavailable', 'Select another item.'));
  if (active >= activeLimit) return interaction.reply(busy());
  active++;
  try {
    await interaction.reply(processing('Preparing attachment', 'Getting the selected file.'));
    await showDownload(interaction, item);
  } finally {
    active--;
  }
}

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand() && !interaction.isButton() && !interaction.isStringSelectMenu()) return;
  try {
    if (interaction.isChatInputCommand()) await handleCommand(interaction);
    else await handleComponent(interaction);
  } catch (error) {
    console.error(`Discord interaction failed${discordErrorCode(error)}.`);
    const view = problem('Something went wrong', 'Please try again.');
    await (interaction.replied || interaction.deferred ? interaction.editReply(view) : interaction.reply(view))
      .catch(() => {});
  }
});

client.once('clientReady', async ready => {
  try {
    const payload = commands.map(command => command.toJSON());
    if (guild) {
      const server = await ready.guilds.fetch(guild);
      await server.commands.set(payload.map(({ contexts: _contexts, integration_types: _types, ...command }) => command));
    } else {
      await ready.application.commands.set(payload);
    }
    console.log(`Ready as ${ready.user.tag}. Registered ${payload.length} commands.`);
  } catch {
    console.error('Slash command registration failed. Check that User Install and Guild Install are enabled, or check DISCORD_GUILD_ID for guild-only mode.');
    process.exit(1);
  }
});

client.on('error', () => console.error('Discord gateway connection error.'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(cleanup);
    await client.destroy();
    await closeAttachments();
    stats.close();
    process.exit(0);
  });
}

await client.login(token).catch(() => {
  console.error('Discord login failed. Check DISCORD_TOKEN and network access.');
  process.exit(1);
});
