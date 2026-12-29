import {
  ActivityType, AttachmentBuilder, Client, ContainerBuilder, DefaultRestOptions, GatewayIntentBits, MessageFlags, TextDisplayBuilder, type ChatInputCommandInteraction,
  type ButtonInteraction, type MessageComponentInteraction, type MessageContextMenuCommandInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { closeAttachments, exceedsLimit, fetchAttachment, probeSize, setInternalCobalt } from './attachment.js';
import { hosts, isHost, uploadToHost, type Host } from './hosts.js';
import { probeLocalSize, processLocally } from './local.js';
import { createCobalt, DownloadError, extractUrl, httpUrl, type Media } from './cobalt.js';
import { commands } from './commands.js';
import { generateIdaLicense, generateIdaLicenseV2, patchIdaBinary, IDA_MAGNETS } from './ida.js';
import { avatar, banner, syncIcons } from './icons.js';
import { lowerQuality, nextFitQuality, qualities } from './quality.js';
import { isCountedError, openStats, periods, type Period, type StatsScope } from './stats.js';
import {
  downloadView, helpView, notice, pickerPageSize, pickerView, privately, problem, processing, progressView,
  serviceName, sitesView, statsView, statusView, type Origin,
} from './views.js';

const token = process.env.DISCORD_TOKEN?.trim();
const admin = process.env.ADMIN_USER_ID?.trim();
const guild = process.env.DISCORD_GUILD_ID?.trim();
const endpoint = httpUrl(process.env.COBALT_API_URL?.trim());
const internalValue = process.env.COBALT_INTERNAL_URL?.trim();
const internalEndpoint = internalValue ? httpUrl(internalValue) : undefined;
const webValue = process.env.COBALT_WEB_URL?.trim();
const web = webValue ? httpUrl(webValue) : undefined;
const maxMiB = Number(process.env.MAX_ATTACHMENT_MIB ?? '25');
const snowflake = /^\d{17,20}$/;
if (!token || !admin || !snowflake.test(admin) || (guild && !snowflake.test(guild))
  || !endpoint || endpoint.search || endpoint.hash
  || (internalValue && (!internalEndpoint || internalEndpoint.search || internalEndpoint.hash))
  || (webValue && (!web || web.search || web.hash))
  || !Number.isInteger(maxMiB) || maxMiB < 1 || maxMiB > 100) {
  console.error('Check DISCORD_TOKEN, ADMIN_USER_ID, DISCORD_GUILD_ID, COBALT_API_URL, COBALT_INTERNAL_URL, COBALT_WEB_URL, and MAX_ATTACHMENT_MIB in .env.');
  process.exit(1);
}

if (internalEndpoint) setInternalCobalt(endpoint, internalEndpoint);
const cobalt = createCobalt(internalEndpoint ?? endpoint, process.env.COBALT_API_KEY?.trim() ?? '', web);
const stats = openStats();
const requestMultipart = fetch as unknown as typeof DefaultRestOptions.makeRequest;
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
  presence: { activities: [{ type: ActivityType.Custom, name: 'Custom Status', state: 'Send /download with a media link' }] },
  rest: {
    // Send multipart bodies with the same Node implementation that creates the FormData.
    makeRequest: (url, init) => init.body instanceof FormData
      ? requestMultipart(url, init)
      : DefaultRestOptions.makeRequest(url, init),
  },
});
const pickers = new Map<string, { items: Media[]; service: string; host?: Host; expires: number }>();
type Request = { url: string; mode: string; service: string; host?: Host; expires: number };
const requests = new Map<string, Request>();
const pickerLifetime = 10 * 60_000;
const cleanup = setInterval(() => {
  for (const store of [pickers, requests]) {
    for (const [id, entry] of store) {
      if (entry.expires <= Date.now()) store.delete(id);
    }
  }
}, 60_000);
cleanup.unref();

const mimeExtensions: Record<string, string> = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/wav': 'wav',
  'audio/flac': 'flac', 'audio/webm': 'webm',
};
const inlineMimeTypes = new Set([
  'video/mp4', 'video/webm', 'image/gif', 'image/png', 'image/jpeg', 'image/webp', 'application/octet-stream',
]);
const busy = () => privately(problem('Bot is busy', 'Try again in a moment.'));
const forbidden = () => privately(problem('Admin access required', 'Only the configured bot administrator can use this control.'));
let active = 0;
const activeLimit = 3;

type DownloadInteraction = ChatInputCommandInteraction | MessageContextMenuCommandInteraction | MessageComponentInteraction;
type ReplyableCommand = ChatInputCommandInteraction | MessageContextMenuCommandInteraction | ButtonInteraction;
type Target = { limit: number; discord: number; timeout: number; host?: Host };
function targetFor(interaction: DownloadInteraction, host?: Host): Target {
  const discord = Math.min(interaction.attachmentSizeLimit || 10 * 1024 ** 2, maxMiB * 1024 ** 2);
  return host
    ? { limit: hosts[host].limit, discord, timeout: 180_000, host }
    : { limit: discord, discord, timeout: 45_000 };
}

async function fetchMedia(
  interaction: DownloadInteraction, item: Media, origin: Origin, target: Target,
  refresh?: () => Promise<Media | undefined>, note?: string, skipProbe = false,
) {
  const context = { target: target.host && hosts[target.host].name, note, local: Boolean(item.local) };
  await interaction.editReply(progressView(origin, 'download', undefined, context)).catch(() => {});
  let nextUpdate = performance.now() + 1_000;
  let pendingUpdate: Promise<void> | undefined;
  const onProgress = (received: number, total: number | undefined, estimated: boolean) => {
    const now = performance.now();
    if (pendingUpdate || now < nextUpdate) return;
    nextUpdate = now + 2_000;
    pendingUpdate = interaction.editReply(progressView(origin, 'download', { received, total, estimated }, context))
      .then(() => {}, () => {})
      .finally(() => { pendingUpdate = undefined; });
  };
  const onStage = () => {
    const prev = pendingUpdate;
    pendingUpdate = (prev ?? Promise.resolve())
      .then(() => interaction.editReply(progressView(origin, 'process', undefined, context)))
      .then(() => {}, () => {})
      .finally(() => { pendingUpdate = undefined; });
  };
  const localRefresh = refresh ? async () => {
    const fresh = await refresh().catch(() => undefined);
    if (fresh?.local) item = fresh;
    return fresh?.local;
  } : undefined;
  let file = item.local
    ? await processLocally(item.local, item.filename, target.limit, onProgress, target.timeout, onStage, localRefresh, skipProbe)
    : await fetchAttachment(item.url, target.limit, onProgress, false, target.timeout);
  // YouTube streams on Cobalt fail intermittently; fresh tunnels from a new request often work.
  if (!item.local) {
    for (let attempt = 0; attempt < 2 && refresh && 'reason' in file && (file.reason === 'source' || file.reason === 'empty'); attempt++) {
      const fresh = await refresh().catch(() => undefined);
      if (!fresh) break;
      item = fresh;
      file = await fetchAttachment(item.url, target.limit, onProgress, false, target.timeout);
    }
  }
  await pendingUpdate;
  // An empty tunnel would also make the download link useless.
  if ('reason' in file && file.reason === 'empty' && !item.local) {
    console.warn('Attachment transfer failed: Cobalt sent an empty file.');
    throw new DownloadError('cobalt.empty', 'Cobalt sent an empty file. Try again later, or choose another quality or mode.', 'Download came back empty');
  }
  return { item, file };
}

async function deliver(
  interaction: DownloadInteraction, { item, file }: Awaited<ReturnType<typeof fetchMedia>>,
  origin: Origin, target: Target, lower?: { id: string; quality: string }, hostUpload?: string,
) {
  if ('reason' in file) {
    if (file.reason !== 'size') {
      console.warn(`Attachment transfer failed: ${('diagnostic' in file && file.diagnostic) || file.reason}.`);
    }
    return interaction.editReply(downloadView(item, origin, {
      reason: file.reason, limit: target.limit, lower, hostUpload: target.host ? undefined : hostUpload,
    }));
  }

  const extension = file.type && mimeExtensions[file.type];
  const baseName = file.filename ?? item.filename;
  const filename = extension && !/\.[a-z0-9]{1,8}$/i.test(baseName)
    ? `${baseName}.${extension}` : baseName;
  // Match Discord's attachment URL against a filename without spaces or non-ASCII characters.
  const uploadName = filename.replace(/[^a-z0-9._-]/gi, '_');
  const result = { ...item, filename };
  const size = file.buffer.length;
  const local = Boolean(item.local);
  if (target.host) {
    const host = hosts[target.host].name;
    await interaction.editReply(progressView(origin, 'upload', undefined, { target: host, local })).catch(() => {});
    const hosted = await uploadToHost(target.host, file.buffer, uploadName, file.type);
    for (const media of hosted ? hosted.media ? [hosted.media, undefined] : [undefined] : []) {
      try {
        return await interaction.editReply(downloadView(result, origin, { size, hosted: { ...hosted!, media, host } }));
      } catch (error) {
        console.warn(`Discord ${media ? 'hosted embed' : 'hosted link'} reply failed${discordErrorCode(error)}.`);
      }
    }
    // Fall back to a Discord attachment when the host fails and the file is small enough.
    if (size > target.discord) return interaction.editReply(downloadView(result, origin, { size, reason: 'host' }));
  }
  const attachment = new AttachmentBuilder(file.buffer, { name: uploadName });
  const inline = /\.(mp4|webm|gif|png|jpe?g|webp)$/i.test(uploadName) && (!file.type || inlineMimeTypes.has(file.type));
  const options = { attachment, size };
  await interaction.editReply(progressView(origin, 'upload', undefined, { local })).catch(() => {});
  for (const preview of inline ? [true, false] : [false]) {
    try {
      return await interaction.editReply(downloadView(result, origin, { ...options, inline: preview }));
    } catch (error) {
      console.warn(`Discord ${preview ? 'inline media' : 'attachment'} upload failed${discordErrorCode(error)}.`);
    }
  }
  return interaction.editReply(downloadView(result, origin, { size, reason: 'upload' }));
}

async function showDownload(
  interaction: DownloadInteraction, item: Media, origin: Origin, target: Target,
  lower?: { id: string; quality: string }, refresh?: () => Promise<Media | undefined>, hostUpload?: string,
) {
  return deliver(interaction, await fetchMedia(interaction, item, origin, target, refresh), origin, target, lower, hostUpload);
}

function showPicker(interaction: ReplyableCommand, items: Media[], request: Request, origin: Origin) {
  if (pickers.size >= 500) pickers.delete(pickers.keys().next().value!);
  pickers.set(interaction.id, { items, service: request.service, host: request.host, expires: Date.now() + pickerLifetime });
  return interaction.editReply(pickerView(interaction.id, items, 0, origin));
}

function probeMediaSize(item: Media, timeout: number) {
  const probeTimeout = Math.min(timeout, 15_000);
  return item.local ? probeLocalSize(item.local, probeTimeout) : probeSize(item.url, probeTimeout);
}

// Tries each quality from the best down, probing sizes first and keeping the first file that fits the upload limit.
async function fitDownload(
  interaction: ReplyableCommand, key: string, request: Request, origin: Origin, target: Target,
) {
  let quality = 'max';
  let retried = false;
  let previousRequested: string | undefined;
  let previousSize: number | undefined;
  for (;;) {
    const requested = quality;
    const result = await cobalt.download(request.url, request.mode, requested);
    if (result.type === 'picker') return showPicker(interaction, result.items, request, origin);
    const note = retried ? `Too large for ${target.host ? hosts[target.host].name : 'Discord'}, trying ${requested}p.` : undefined;
    const probed = await probeMediaSize(result.item, target.timeout);
    if (probed && exceedsLimit(probed.size, target.limit, probed.estimated)) {
      const next = nextFitQuality({
        requested, filename: result.item.filename, size: probed.size, limit: target.limit, previousRequested, previousSize,
      });
      if (!next) {
        return deliver(interaction, { item: result.item, file: { reason: 'size', size: probed.size } }, origin, target, undefined, key);
      }
      previousRequested = requested;
      previousSize = probed.size;
      retried = true;
      quality = next;
      await interaction.editReply(progressView(origin, 'resolve', undefined, {
        target: target.host && hosts[target.host].name,
        note: `Too large for ${target.host ? hosts[target.host].name : 'Discord'}, trying ${next}p.`,
        local: Boolean(result.item.local),
      })).catch(() => {});
      continue;
    }
    const refresh = async () => {
      const again = await cobalt.download(request.url, request.mode, requested);
      return again.type === 'file' ? again.item : undefined;
    };
    const fetched = await fetchMedia(interaction, result.item, origin, target, refresh, note, true);
    const size = 'reason' in fetched.file && fetched.file.reason === 'size' ? fetched.file.size : undefined;
    const next = 'reason' in fetched.file && fetched.file.reason === 'size'
      ? nextFitQuality({ requested, filename: fetched.item.filename, size, limit: target.limit, previousRequested, previousSize })
      : undefined;
    if (!next) return deliver(interaction, fetched, origin, target, undefined, key);
    previousRequested = requested;
    previousSize = size;
    retried = true;
    quality = next;
  }
}

async function resolve(
  interaction: ReplyableCommand, key: string, request: Request, quality?: string,
) {
  const origin = { service: request.service, user: interaction.user.id };
  const guildId = interaction.guildId;
  const target = targetFor(interaction, request.host);
  try {
    if (quality === 'fit' || quality === 'discord') {
      await fitDownload(interaction, key, request, origin, target);
    } else {
      const result = await cobalt.download(request.url, request.mode, quality);
      if (result.type === 'file') {
        const next = request.mode === 'audio' ? undefined : lowerQuality(quality);
        const refresh = async () => {
          const again = await cobalt.download(request.url, request.mode, quality);
          return again.type === 'file' ? again.item : undefined;
        };
        await showDownload(interaction, result.item, origin, target, next ? { id: key, quality: next } : undefined, refresh, key);
      } else {
        await showPicker(interaction, result.items, request, origin);
      }
    }
  } catch (error) {
    const code = error instanceof DownloadError ? error.code : 'bot.delivery';
    if (isCountedError(code)) stats.record(interaction.id, guildId, interaction.user.id, code);
    if (!(error instanceof DownloadError)) throw error;
    await interaction.editReply(problem(error.title, error.message));
    return;
  }
  stats.record(interaction.id, guildId, interaction.user.id, null);
}

async function download(interaction: ChatInputCommandInteraction) {
  if (active >= activeLimit) {
    await interaction.reply(busy());
    return;
  }
  active++;
  try {
    const url = extractUrl(interaction.options.getString('url', true));
    if (!url) {
      await interaction.reply(problem('Invalid link', 'Enter a full http or https media link.'));
      return;
    }
    const mode = interaction.options.getString('mode') ?? 'auto';
    const quality = mode === 'audio' ? undefined : interaction.options.getString('quality') ?? undefined;
    const upload = interaction.options.getString('upload');
    const host = isHost(upload) ? upload : undefined;
    const request = { url: url.href, mode, service: serviceName(url), host, expires: Date.now() + pickerLifetime };
    if (requests.size >= 500) requests.delete(requests.keys().next().value!);
    requests.set(interaction.id, request);
    await interaction.reply(progressView({ service: request.service, user: interaction.user.id }, 'resolve', undefined, { target: host && hosts[host].name }));
    await resolve(interaction, interaction.id, request, quality);
  } finally {
    active--;
  }
}

async function downloadFromMessage(interaction: MessageContextMenuCommandInteraction) {
  if (active >= activeLimit) {
    await interaction.reply(busy());
    return;
  }
  const message = interaction.targetMessage;
  const candidates = [
    message.content,
    ...message.embeds.flatMap(embed => [embed.url, embed.video?.url, embed.description]),
  ];
  const url = candidates.map(value => value ? extractUrl(value) : undefined).find(Boolean);
  if (!url) {
    await interaction.reply(privately(problem('No link found', 'That message does not contain a supported media link.')));
    return;
  }
  active++;
  try {
    const request: Request = { url: url.href, mode: 'auto', service: serviceName(url), expires: Date.now() + pickerLifetime };
    if (requests.size >= 500) requests.delete(requests.keys().next().value!);
    requests.set(interaction.id, request);
    await interaction.reply(progressView({ service: request.service, user: interaction.user.id }, 'resolve'));
    await resolve(interaction, interaction.id, request, 'fit');
  } finally {
    active--;
  }
}

async function retry(interaction: ButtonInteraction, key: string, quality: string) {
  const request = requests.get(key);
  if (!request || request.expires <= Date.now() || !(qualities as readonly string[]).includes(quality)) {
    return interaction.reply(privately(problem('Link expired', 'Run `/download` again to choose another quality.')));
  }
  if (active >= activeLimit) return interaction.reply(busy());
  active++;
  try {
    await interaction.update(progressView({ service: request.service, user: interaction.user.id }, 'resolve', undefined, {
      target: request.host && hosts[request.host].name,
    }));
    await resolve(interaction, key, request, quality);
  } finally {
    active--;
  }
}

async function uploadViaHost(interaction: ButtonInteraction, key: string, value: string) {
  const request = requests.get(key);
  if (!request || request.expires <= Date.now() || !isHost(value)) {
    return interaction.reply(privately(problem('Link expired', 'Run `/download` again to upload this file.')));
  }
  if (active >= activeLimit) return interaction.reply(busy());
  active++;
  try {
    const hostedRequest: Request = { ...request, host: value };
    await interaction.update(progressView({ service: request.service, user: interaction.user.id }, 'resolve', undefined, {
      target: hosts[value].name,
    }));
    await resolve(interaction, key, hostedRequest, 'fit');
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
    case 'ida': {
      const sub = interaction.options.getSubcommand(false);
      if (sub === 'patch') {
        const file = interaction.options.getAttachment('file', true);
        await interaction.deferReply();
        const response = await fetch(file.url);
        if (!response.ok) return interaction.editReply(problem('Download failed', 'Could not fetch the attachment.'));
        const input = Buffer.from(await response.arrayBuffer());
        const { buffer, replacements } = patchIdaBinary(input);
        if (replacements === 0) return interaction.editReply(problem('Pattern not found', 'This file does not match the expected IDA binary.'));
        const out = new AttachmentBuilder(buffer, { name: file.name });
        return interaction.editReply({ content: `Patched ${replacements} occurrence(s).`, files: [out] });
      }
      if (sub === 'help') {
        const container = new ContainerBuilder().setAccentColor(0x426dff);
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
          '## IDA 9.5 setup\n'
          + '1. Download an IDA build from the magnets below.\n'
          + '2. Patch your OS binary with `/ida patch`: Windows `ida.dll`/`ida32.dll`, Linux `libida.so`/`libida32.so`, macOS `libida.dylib`/`libida32.dylib`.\n'
          + '3. Generate a license with `/ida license` (name/email optional).\n'
          + '4. Put the patched binary and `idapro.hexlic` in your IDA directory.\n\n'
          + '## IDA magnet links',
        ));
        const lines = IDA_MAGNETS.map(({ label, magnet }) => {
          const hash = magnet.match(/urn:btih:([^&]+)/)?.[1] ?? '';
          const rawName = magnet.match(/dn=([^&]+)/)?.[1] ?? label;
          const name = encodeURIComponent(rawName);
          const minimal = `magnet:?xt=urn:btih:${hash}&dn=${name}`;
          return `- [${label}](${minimal})`;
        });
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
        return interaction.reply({
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { parse: [] },
          components: [container],
        });
      }
      const variant = interaction.options.getString('variant') ?? '9.5';
      const name = interaction.options.getString('name') ?? undefined;
      const email = interaction.options.getString('email') ?? undefined;
      const license = variant === '9.2'
        ? generateIdaLicenseV2({ name, email })
        : generateIdaLicense({ name, email });
      const attachment = new AttachmentBuilder(Buffer.from(license), { name: 'idapro.hexlic' });
      return interaction.reply({ content: `IDA license generated (${variant}).`, files: [attachment] });
    }
    case 'ida2': {
      const license = generateIdaLicenseV2();
      const attachment = new AttachmentBuilder(Buffer.from(license), { name: 'idapro.hexlic' });
      return interaction.reply({ content: 'IDA license generated (9.2).', files: [attachment] });
    }
    case 'help':
      return interaction.reply(helpView(interaction.applicationId));
    case 'stats': {
      const scope: StatsScope = guildId ? { kind: 'guild', id: guildId } : { kind: 'personal', id: interaction.user.id };
      return showStats(interaction, '7d', scope);
    }
    case 'admin': {
      if (interaction.user.id !== admin) return interaction.reply(forbidden());
      const subcommand = interaction.options.getSubcommand();
      if (subcommand === 'stats') {
        const scope = { kind: 'global' } as const;
        return showStats(interaction, '7d', scope);
      }
      if (subcommand === 'clear-errors') {
        const code = interaction.options.getString('code')?.trim() || undefined;
        const removed = stats.clearErrors(code);
        const target = code ? ` for \`${code.replaceAll('`', '')}\`` : '';
        return interaction.reply(notice(
          'Errors cleared',
          removed
            ? `Removed **${removed}** error ${removed === 1 ? 'record' : 'records'}${target}.`
            : `No matching error records found${target}.`,
        ));
      }
      await interaction.reply(processing('Checking Cobalt', 'Waiting for the instance to respond.'));
      return interaction.editReply(statusView(await cobalt.status(), process.uptime()));
    }
  }
}

async function handleComponent(interaction: ButtonInteraction | StringSelectMenuInteraction) {
  const [action, id, position, range] = interaction.customId.split(':');
  if (action === 'status' && interaction.isButton() && (id === 'details' || id === 'summary')) {
    if (interaction.user.id !== admin) return interaction.reply(forbidden());
    await interaction.deferUpdate();
    return interaction.editReply(statusView(await cobalt.status(), process.uptime(), id === 'details'));
  }
  if (action === 'help' && interaction.isButton()) {
    if (id === 'main') return interaction.update(helpView(interaction.applicationId));
    await interaction.deferUpdate();
    return interaction.editReply(sitesView(interaction.applicationId, await cobalt.status()));
  }
  if (action === 'retry' && interaction.isButton()) return retry(interaction, id, position);
  if (action === 'host' && interaction.isButton()) return uploadViaHost(interaction, id, position);
  if (action === 'stats') {
    let scope: StatsScope;
    if (id === 'global') {
      if (interaction.user.id !== admin) return interaction.reply(forbidden());
      scope = { kind: 'global' };
    } else if (id === 'guild' && interaction.guildId) {
      scope = { kind: 'guild', id: interaction.guildId };
    } else if (id === 'personal') {
      if (position !== interaction.user.id) {
        return interaction.reply(privately(problem('Personal statistics', 'Use `/stats` to view your own download activity.')));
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
    return interaction.update(pickerView(id, picker.items, page, { service: picker.service, user: interaction.user.id }));
  }
  if (!interaction.isStringSelectMenu()) return;
  const item = picker.items[Number(interaction.values[0])];
  if (!item) return interaction.reply(privately(problem('File unavailable', 'Select another item.')));
  if (active >= activeLimit) return interaction.reply(busy());
  active++;
  try {
    const origin = { service: picker.service, user: interaction.user.id };
    await interaction.reply(progressView(origin, 'download'));
    try {
      await showDownload(interaction, item, origin, targetFor(interaction, picker.host));
    } catch (error) {
      if (!(error instanceof DownloadError)) throw error;
      await interaction.editReply(problem(error.title, error.message));
    }
  } finally {
    active--;
  }
}

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand() && !interaction.isMessageContextMenuCommand()
    && !interaction.isButton() && !interaction.isStringSelectMenu()) return;
  try {
    if (interaction.isChatInputCommand()) await handleCommand(interaction);
    else if (interaction.isMessageContextMenuCommand()) await downloadFromMessage(interaction);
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
    syncIcons(ready.application).catch(error =>
      console.warn(`Icon emojis could not be uploaded${discordErrorCode(error)}. Using text symbols.`));
    setUpProfile(ready).catch(error => console.warn(`Bot profile could not be updated${discordErrorCode(error)}.`));
  } catch {
    console.error('Slash command registration failed. Check that User Install and Guild Install are enabled, or check DISCORD_GUILD_ID for guild-only mode.');
    process.exit(1);
  }
});

const description = 'Save videos, audio and images from a link with /download. Powered by Cobalt.';

// Fill in profile details only where the operator has not set their own.
async function setUpProfile(ready: Client<true>) {
  const [application, user] = await Promise.all([ready.application.fetch(), ready.user.fetch(true)]);
  if (!application.description) await application.edit({ description });
  if (!user.avatar) await ready.user.setAvatar(avatar());
  if (!user.banner) await ready.user.setBanner(banner());
}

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
