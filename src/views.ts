import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder, SeparatorSpacingSize,
  SectionBuilder, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder, escapeMarkdown,
} from 'discord.js';
import type { AttachmentFailure } from './attachment.js';
import { statsChart } from './chart.js';
import type { CobaltStatus, Media } from './cobalt.js';
import type { Hosted } from './hosts.js';
import { buttonIcon, hasIcons, icon, type Icon } from './icons.js';
import { periods, type Period, type StatsScope, type openStats } from './stats.js';

const colors = { working: 0x426dff, ready: 0x2fb37a, partial: 0xe0a43a, error: 0xde8194 };
const text = (content: string) => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const gap = () => new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small);
const subtext = (...parts: (string | false | undefined)[]) => `-# ${parts.filter(Boolean).join(' · ')}`;

function button(label: string, iconKey?: Icon, style = ButtonStyle.Secondary) {
  const builder = new ButtonBuilder().setLabel(label).setStyle(style);
  const emoji = iconKey && buttonIcon(iconKey);
  return emoji ? builder.setEmoji(emoji) : builder;
}

const row = (...buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);

function card(title: string, description?: string, accent = colors.working) {
  return new ContainerBuilder().setAccentColor(accent)
    .addTextDisplayComponents(text(description ? `## ${title}\n${description}` : `## ${title}`));
}

function message(container: ContainerBuilder) {
  return {
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] as [] },
    components: [container],
  };
}

/** Shows a reply only to the user who triggered it. */
export const privately = <T extends ReturnType<typeof message>>(view: T) =>
  ({ ...view, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral } as const);

const services: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)instagram\.com$/, 'Instagram'], [/(^|\.)(x\.com|twitter\.com)$/, 'X'],
  [/(^|\.)(reddit\.com|redd\.it)$/, 'Reddit'], [/(^|\.)soundcloud\.com$/, 'SoundCloud'],
  [/(^|\.)twitch\.tv$/, 'Twitch'], [/(^|\.)vimeo\.com$/, 'Vimeo'], [/(^|\.)bsky\.app$/, 'Bluesky'],
  [/(^|\.)(facebook\.com|fb\.watch)$/, 'Facebook'], [/(^|\.)(pinterest\.[a-z.]+|pin\.it)$/, 'Pinterest'],
  [/(^|\.)tumblr\.com$/, 'Tumblr'], [/(^|\.)snapchat\.com$/, 'Snapchat'], [/(^|\.)dailymotion\.com$/, 'Dailymotion'],
  [/(^|\.)(bilibili\.com|b23\.tv)$/, 'Bilibili'], [/(^|\.)streamable\.com$/, 'Streamable'],
  [/(^|\.)loom\.com$/, 'Loom'], [/(^|\.)vk\.(com|ru)$/, 'VK'], [/(^|\.)ok\.ru$/, 'OK'], [/(^|\.)rutube\.ru$/, 'Rutube'],
  [/(^|\.)newgrounds\.com$/, 'Newgrounds'], [/(^|\.)xiaohongshu\.com$/, 'Xiaohongshu'],
];

export function serviceName(url: URL) {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  return services.find(([pattern]) => pattern.test(host))?.[1] ?? host;
}

/** Where a request came from, shown under card titles. */
export type Origin = { service?: string; user: string };
const requestedBy = (origin: Origin) => `requested by <@${origin.user}>`;

const formatBytes = (bytes: number) => bytes >= 1024 ** 2
  ? `${(bytes / 1024 ** 2).toFixed(1)} MiB`
  : `${Math.ceil(bytes / 1024)} KiB`;

export const processing = (title: string, description?: string) => message(card(title, description));

export const notice = (title: string, description: string) => message(card(title, description, colors.ready));

export function problem(title: string, description: string) {
  return message(card(title, description, colors.error));
}

export type Step = 'resolve' | 'download' | 'process' | 'upload';
export type Transfer = { received: number; total?: number; estimated: boolean };
const baseSteps: [Step, string, string, string][] = [
  ['resolve', 'Find the media', 'Finding the media', 'Found the media'],
  ['download', 'Download the file', 'Downloading', 'Downloaded'],
  ['process', 'Process media', 'Merging with ffmpeg', 'Processed media'],
  ['upload', 'Upload to Discord', 'Uploading to Discord', 'Uploaded'],
];

function progressBar(percent: number) {
  const filled = Math.round(percent / 10);
  return hasIcons()
    ? icon('barOn').repeat(filled) + icon('barOff').repeat(10 - filled)
    : `\`${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)}\``;
}

/** `target` names where the file is uploaded, `note` explains a retry, `local` adds the ffmpeg step. */
export function progressView(
  origin: Origin, step: Step, transfer?: Transfer, context: { target?: string; note?: string; local?: boolean } = {},
) {
  const activeSteps = context.local || step === 'process'
    ? baseSteps
    : baseSteps.filter(([key]) => key !== 'process');
  const current = activeSteps.findIndex(([key]) => key === step);
  const named = activeSteps.map(labels => labels.map(label => context.target ? label.replace('Discord', context.target) : label) as typeof labels);
  const lines = named.map(([key, pending, active, done], index) => {
    if (index < current) return `${icon('done')} ${done}`;
    if (index > current) return `${icon('pending')} ${pending}`;
    if (key !== 'download' || !transfer) return `${icon('active')} **${active}…**`;
    const { received, total, estimated } = transfer;
    if (!total || (!estimated && total < received)) {
      return `${icon('active')} **${active}** · ${formatBytes(received)} so far`;
    }
    const percent = Math.min(estimated ? 99 : 100, Math.floor(100 * received / total));
    const approx = estimated ? '≈' : '';
    return `${icon('active')} **${active}** · ${formatBytes(received)} of ${approx}${formatBytes(total)}\n`
      + `${progressBar(percent)}  **${approx}${percent}%**`;
  });
  const box = card('Preparing download', subtext(origin.service, requestedBy(origin)));
  if (context.note) box.addTextDisplayComponents(text(context.note));
  box.addSeparatorComponents(gap())
    .addTextDisplayComponents(text(lines.join('\n')));
  return message(box);
}

const fallbackNotes: Record<AttachmentFailure, string> = {
  size: 'Too large to attach here.',
  format: 'This file type can’t be attached here.',
  timeout: 'The transfer took too long to attach here.',
  source: 'The bot couldn’t fetch the file to attach it.',
  upload: 'Discord didn’t accept the attachment.',
  empty: 'Cobalt sent an empty file.',
  process: 'The bot couldn’t convert the file.',
  host: 'The file host didn’t accept the upload.',
};

const embeddable = /\.(mp4|webm|mov|gif|png|jpe?g|webp)$/i;

export function downloadView(item: Media, origin: Origin, options: {
  attachment?: AttachmentBuilder; size?: number; inline?: boolean; reason?: AttachmentFailure; limit?: number;
  lower?: { id: string; quality: string }; hostUpload?: string; hosted?: Hosted & { host: string };
} = {}) {
  const { attachment, size, inline, reason, limit, lower, hostUpload, hosted } = options;
  const extension = item.filename.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase();
  const heading = text(`### ${escapeMarkdown(item.filename)}\n${subtext(
    origin.service, size !== undefined && formatBytes(size), extension, hosted && `on ${hosted.host}`, requestedBy(origin),
  )}`);
  const embed = hosted?.media && embeddable.test(new URL(hosted.media).pathname) ? hosted.media : undefined;
  const box = new ContainerBuilder().setAccentColor(attachment || hosted ? colors.ready : colors.partial);
  if (item.thumbnail && !attachment && !embed) {
    box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(heading)
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(item.thumbnail).setDescription(item.filename)));
  } else {
    box.addTextDisplayComponents(heading);
  }
  if (attachment) {
    const url = `attachment://${attachment.name}`;
    if (inline) {
      box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(url).setDescription(item.filename),
      ));
    } else {
      box.addFileComponents(new FileBuilder().setURL(url));
    }
  } else if (embed) {
    box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(embed).setDescription(item.filename),
    ));
  } else if (reason) {
    const limitNote = reason === 'size' && limit !== undefined ? ` The limit is ${formatBytes(limit)}.` : '';
    const retryNote = reason === 'size' && lower ? ` Try ${lower.quality}p, or` : '';
    box.addTextDisplayComponents(text(`${fallbackNotes[reason]}${limitNote}${retryNote} ${retryNote ? 'use' : 'Use'} the link below.\n`
      + subtext('Download links expire after a while')));
  }
  const buttons: ButtonBuilder[] = [];
  const link = hosted?.url ?? item.url;
  if (link.length <= 512) {
    buttons.push(button('Download', 'download', ButtonStyle.Link).setURL(link));
  } else {
    box.addTextDisplayComponents(text(`[Download file](<${link.replaceAll('>', '%3E').replaceAll('<', '%3C')}>)`));
  }
  if (reason === 'size' && lower) {
    buttons.push(button(`Try ${lower.quality}p`, 'retry').setCustomId(`retry:${lower.id}:${lower.quality}`));
  }
  if (reason === 'size' && hostUpload) {
    buttons.push(
      button('Litterbox (72h)', 'upload').setCustomId(`host:${hostUpload}:litterbox`),
      button('Catbox', 'upload').setCustomId(`host:${hostUpload}:catbox`),
    );
  }
  if (buttons.length) box.addActionRowComponents(row(...buttons));
  return { ...message(box), files: attachment ? [attachment] : [], attachments: [] };
}

export const pickerPageSize = 4;

export function pickerView(id: string, items: Media[], page: number, origin: Origin) {
  const start = page * pickerPageSize;
  const pages = Math.ceil(items.length / pickerPageSize);
  const pageItems = items.slice(start, start + pickerPageSize).map((item, index) => ({
    thumbnail: item.thumbnail,
    value: String(start + index),
    label: `${start + index + 1}. ${item.label ?? item.filename}`.slice(0, 100),
  }));
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`pick:${id}`).setPlaceholder('Select a file to download')
    .addOptions(pageItems.map(({ label, value }) => ({ label, value })));
  const box = card('Choose a file', subtext(
    origin.service, `${items.length} files`, pages > 1 && `page ${page + 1} of ${pages}`, requestedBy(origin),
  ));
  for (const { label, thumbnail } of pageItems) {
    const caption = text(`**${escapeMarkdown(label)}**`);
    if (thumbnail) {
      box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(caption)
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail).setDescription(label)));
    } else {
      box.addTextDisplayComponents(caption);
    }
  }
  box.addSeparatorComponents(divider());
  box.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  if (pages > 1) {
    box.addActionRowComponents(row(
      button('Previous', 'previous').setCustomId(`page:${id}:${page - 1}`).setDisabled(page === 0),
      button('Next', 'next').setCustomId(`page:${id}:${page + 1}`).setDisabled(page + 1 === pages),
    ));
  }
  return message(box);
}

export function statsView(
  period: Period, totals: ReturnType<ReturnType<typeof openStats>['read']>, scope: StatsScope, includeChart = true,
) {
  const { requests, failures, errors } = totals;
  const number = new Intl.NumberFormat('en');
  const fmt = (value: number) => number.format(value);
  const success = requests - failures;
  const rate = requests ? `${(100 * success / requests).toFixed(1)}%` : '—';
  const titles = { global: 'Bot activity', guild: 'Server activity', personal: 'Your downloads' };
  const box = card(titles[scope.kind], subtext(periods[period].label));
  box.addTextDisplayComponents(text(requests
    ? `**${fmt(requests)}** requests · **${fmt(success)}** successful · **${fmt(failures)}** failed · **${rate}** success rate`
    : 'No downloads in this range.'));
  const files = [];
  if (requests && includeChart) {
    files.push(new AttachmentBuilder(statsChart(totals), { name: 'download-stats.png' }));
    box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL('attachment://download-stats.png')
        .setDescription(`Download requests by date. ${fmt(success)} successful and ${fmt(failures)} failed. ${periods[period].label}.`),
    ));
  }
  if (scope.kind === 'global' && errors.length) {
    box.addSeparatorComponents(divider()).addTextDisplayComponents(text(
      '**Most frequent errors**\n' + errors.map(({ error, count }) => `\`${error}\` · ${fmt(count)}`).join('\n'),
    ));
  }
  const controlId = scope.kind === 'personal' ? `stats:personal:${scope.id}` : `stats:${scope.kind}`;
  const labels = { '7d': '7 days', '30d': '30 days', all: 'All time' };
  box.addActionRowComponents(row(...Object.entries(labels).map(([value, label]) => new ButtonBuilder()
    .setCustomId(`${controlId}:${value}`).setLabel(label)
    .setStyle(value === period ? ButtonStyle.Primary : ButtonStyle.Secondary))));
  return { ...message(box), files, attachments: [] };
}

function duration(seconds: number) {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  return days ? `${days}d ${hours}h` : `${hours}h ${minutes}m`;
}

const field = (label: string, value: string) => `-# ${label}\n${value}`;

export function statusView(status: CobaltStatus | null, uptimeSeconds: number, expanded = false) {
  const box = card('Cobalt status', status
    ? `${icon('online')} **Online** · ${status.latency} ms`
    : `${icon('offline')} **Unreachable** · the instance did not respond`, status ? colors.ready : colors.error);
  const fields = [field('Bot uptime', `**${duration(uptimeSeconds)}**`)];
  if (status?.version) fields.push(field('Cobalt version', `**${escapeMarkdown(status.version)}**`));
  if (status && expanded) {
    if (status.started) fields.push(field('Cobalt started', `<t:${Math.floor(status.started / 1000)}:R>`));
    if (status.branch) fields.push(field('Branch', `**${escapeMarkdown(status.branch)}**`));
    if (status.commit) fields.push(field('Commit', `\`${status.commit}\``));
  }
  box.addSeparatorComponents(divider()).addTextDisplayComponents(text(fields.join('\n')));
  if (status && expanded && status.services.length) {
    box.addSeparatorComponents(divider()).addTextDisplayComponents(text(
      field(`Supported services (${status.services.length})`, status.services.map(service => escapeMarkdown(service)).join(', ')),
    ));
  }
  if (status) {
    box.addActionRowComponents(row(expanded
      ? button('Hide details', 'back').setCustomId('status:summary')
      : button('Details', 'details').setCustomId('status:details')));
  }
  return message(box);
}

const commandHelp = [
  ['/download', '`url` `mode` `quality` `upload`', 'Get a file from a link. Mode picks audio only or muted video, quality picks the resolution or the largest that fits, upload sends it to a file host so larger files still embed.'],
  ['Apps → Download media', '', 'Right-click or long-press any message with a link to download it automatically.'],
  ['/stats', '', 'Download activity for this server, or your own in DMs.'],
  ['/help', '', 'Show this card.'],
];

const repository = 'https://github.com/CloudWaddie/cobalt-discord';

function helpFooter(applicationId: string, sites: boolean) {
  return row(
    sites
      ? button('Back', 'back').setCustomId('help:main')
      : button('Supported sites', 'sites').setCustomId('help:sites'),
    button('Add to Discord', 'invite', ButtonStyle.Link).setURL(`https://discord.com/oauth2/authorize?client_id=${applicationId}`),
    button('Source', 'source', ButtonStyle.Link).setURL(repository),
  );
}

export function helpView(applicationId: string) {
  const box = card('Cobalt downloads', 'Save videos, audio and images from a link, right in Discord.')
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(commandHelp
      .map(([name, options, about]) => `**${name}** ${options}`.trimEnd() + `\n-# ${about}`).join('\n')))
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(subtext('Example: `/download url:<media link> mode:Audio only`')))
    .addActionRowComponents(helpFooter(applicationId, false));
  return message(box);
}

export function sitesView(applicationId: string, status: CobaltStatus | null) {
  const list = status?.services.length
    ? status.services.map(service => escapeMarkdown(service)).join(', ')
    : 'The Cobalt instance did not report its supported sites. Try again later.';
  const box = card('Supported sites', status?.services.length ? subtext(`${status.services.length} services`) : undefined)
    .addTextDisplayComponents(text(list))
    .addActionRowComponents(helpFooter(applicationId, true));
  return message(box);
}

export function idaHelpView(magnets: { label: string; magnet: string }[]) {
  const box = card('IDA 9.5 setup',
    '1. Choose a version below and copy its magnet link.\n'
    + '2. Patch your OS binary with `/ida patch`: Windows `ida.dll`/`ida32.dll`, Linux `libida.so`/`libida32.so`, macOS `libida.dylib`/`libida32.dylib`.\n'
    + '3. Generate a license with `/ida license`.\n'
    + '4. Put the patched binary and `idapro.hexlic` in your IDA directory.')
    .addSeparatorComponents(divider())
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId('ida:magnet').setPlaceholder('Choose an IDA version')
        .addOptions(magnets.map(({ label }, index) => ({ label: label.slice(0, 100), value: String(index) }))),
    ));
  return message(box);
}

export function idaMagnetView(label: string, magnet: string) {
  const box = card(label, 'Copy the magnet link into your torrent client.')
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text('```\n' + magnet + '\n```'));
  return privately(message(box));
}
