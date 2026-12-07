import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder,
  SectionBuilder, StringSelectMenuBuilder, TextDisplayBuilder, ThumbnailBuilder, escapeMarkdown,
} from 'discord.js';
import type { AttachmentFailure } from './attachment.js';
import { statsChart } from './chart.js';
import type { CobaltStatus, Media } from './cobalt.js';
import { periods, type Period, type StatsScope, type openStats } from './stats.js';

const colors = { cobalt: 0x426dff, rose: 0xde8194 };
const text = (content: string) => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true);

function card(title: string, description: string, accent = colors.cobalt) {
  return new ContainerBuilder().setAccentColor(accent)
    .addTextDisplayComponents(text(`## ${title}\n${description}`));
}

function message(container: ContainerBuilder) {
  return {
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] as [] },
    components: [container],
  };
}

export const processing = (title = 'Preparing link', description = 'Waiting for Cobalt to prepare the media.') =>
  message(card(title, description));

const formatBytes = (bytes: number) => bytes >= 1024 ** 2
  ? `${(bytes / 1024 ** 2).toFixed(1)} MiB`
  : `${Math.ceil(bytes / 1024)} KiB`;

export function attachmentProgress(received: number, total?: number, estimated = false) {
  const hasTotal = total !== undefined && total > 0 && (estimated || total >= received);
  const box = card('Downloading attachment', hasTotal
    ? `**${formatBytes(received)}** / ${estimated ? '≈' : ''}**${formatBytes(total)}**`
    : `**${formatBytes(received)}** downloaded`);
  if (hasTotal) {
    const percent = Math.min(estimated ? 99 : 100, Math.floor(100 * received / total));
    const filled = Math.floor(percent / 5);
    box.addTextDisplayComponents(text(`\`${'█'.repeat(filled)}${'░'.repeat(20 - filled)}\` **${estimated ? '≈' : ''}${percent}%**`));
  }
  return message(box);
}

export function problem(title: string, description: string) {
  return message(card(title, description, colors.rose));
}

const attachmentNotes: Record<AttachmentFailure, string> = {
  size: 'File exceeds the attachment limit.',
  format: 'The source did not return a supported media type.',
  timeout: 'The attachment transfer timed out.',
  source: 'The bot could not fetch the attachment.',
  upload: 'Discord could not accept the attachment.',
};

export function downloadView(item: Media, options: {
  attachment?: AttachmentBuilder; size?: number; inline?: boolean; reason?: AttachmentFailure; limit?: number;
} = {}) {
  const { attachment, size, inline, reason, limit } = options;
  const extension = item.filename.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase();
  const note = reason === 'size' && limit !== undefined
    ? `File exceeds the ${formatBytes(limit)} attachment limit. Try a lower video quality.`
    : reason && attachmentNotes[reason];
  const details = [size === undefined ? undefined : formatBytes(size), extension, note]
    .filter(Boolean).join(' · ');
  const box = card(attachment ? 'Download ready' : 'Download link', [
    `**${escapeMarkdown(item.filename)}**`, details,
  ].filter(Boolean).join('\n'));
  if (attachment) {
    const url = `attachment://${attachment.name}`;
    box.addSeparatorComponents(divider());
    if (inline) {
      box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(url).setDescription(item.filename),
      ));
    } else {
      box.addFileComponents(new FileBuilder().setURL(url));
    }
  }
  if (item.url.length <= 512) {
    box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(item.url).setLabel('Download file'),
    ));
  } else {
    box.addTextDisplayComponents(text(`[Download file](<${item.url.replaceAll('>', '%3E').replaceAll('<', '%3C')}>)`));
  }
  return { ...message(box), files: attachment ? [attachment] : [], attachments: [] };
}

export const pickerPageSize = 4;

export function pickerView(id: string, items: Media[], page: number) {
  const start = page * pickerPageSize;
  const pages = Math.ceil(items.length / pickerPageSize);
  const pageItems = items.slice(start, start + pickerPageSize).map((item, index) => ({
    thumbnail: item.thumbnail,
    value: String(start + index),
    label: `${start + index + 1}. ${item.label ?? item.filename}`.slice(0, 100),
  }));
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`pick:${id}`).setPlaceholder('Select a file')
    .addOptions(pageItems.map(({ label, value }) => ({ label, value })));
  const box = card('Choose a file', `${items.length} files${pages > 1 ? ` · Page ${page + 1} of ${pages}` : ''}`);
  for (const { label, thumbnail } of pageItems) {
    const caption = text(`**${escapeMarkdown(label)}**`);
    if (thumbnail) {
      box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(caption)
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail).setDescription(label)));
    } else {
      box.addTextDisplayComponents(caption);
    }
  }
  box.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  if (pages > 1) {
    box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`page:${id}:${page - 1}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId(`page:${id}:${page + 1}`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(page + 1 === pages),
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
  const titles = { global: 'Bot activity', guild: 'Server activity', personal: 'Your download activity' };
  const summary = requests
    ? `**${fmt(requests)}** requests · **${rate}** successful`
    : 'No downloads in this range.';
  const box = card(`${titles[scope.kind]} · ${periods[period].label}`, summary);
  const files = [];
  if (requests && includeChart) {
    files.push(new AttachmentBuilder(statsChart(totals), { name: 'download-stats.png' }));
    box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL('attachment://download-stats.png')
        .setDescription(`Download requests by date. ${fmt(success)} successful and ${fmt(failures)} failed. ${periods[period].label}.`),
    ));
  } else if (requests) {
    box.addTextDisplayComponents(text(`**${fmt(success)}** successful · **${fmt(failures)}** failed`));
  }
  if (scope.kind === 'global' && errors.length) {
    box.addSeparatorComponents(divider()).addTextDisplayComponents(text(
      '### Most frequent errors\n' + errors.map(({ error, count }) => `\`${error}\` · ${fmt(count)}`).join('\n'),
    ));
  }
  const controlId = scope.kind === 'personal' ? `stats:personal:${scope.id}` : `stats:${scope.kind}`;
  const labels = { '7d': '7 days', '30d': '30 days', all: 'All time' };
  box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
    Object.entries(labels).map(([value, label]) => new ButtonBuilder()
      .setCustomId(`${controlId}:${value}`).setLabel(label)
      .setStyle(value === period ? ButtonStyle.Primary : ButtonStyle.Secondary)),
  ));
  return { ...message(box), files, attachments: [] };
}

export function statusView(status: CobaltStatus | null, uptimeSeconds: number, expanded = false) {
  const hours = Math.floor(uptimeSeconds / 3600);
  const minutes = Math.floor(uptimeSeconds / 60) % 60;
  const details = [`**Bot uptime** · ${hours}h ${minutes}m`];
  if (status?.version) details.push(`**Cobalt version** · ${escapeMarkdown(status.version)}`);
  const box = card(status ? `Cobalt online · ${status.latency} ms` : 'Cobalt unavailable',
    details.join('\n'), status ? colors.cobalt : colors.rose);
  if (status && expanded) {
    const extra = [
      status.started && `**Cobalt started** · <t:${Math.floor(status.started / 1000)}:R>`,
      status.branch && `**Branch** · ${escapeMarkdown(status.branch)}`,
      status.commit && `**Commit** · \`${status.commit}\``,
      status.services.length && `**Supported services**\n${status.services.map(service => escapeMarkdown(service)).join(', ')}`,
    ].filter(Boolean);
    box.addSeparatorComponents(divider()).addTextDisplayComponents(text(extra.join('\n') || 'No instance details available.'));
  }
  if (status) {
    box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(expanded ? 'status:summary' : 'status:details')
        .setLabel(expanded ? 'Hide details' : 'Details').setStyle(ButtonStyle.Secondary),
    ));
  }
  return message(box);
}

export function helpView() {
  return message(card('Cobalt downloads', 'Use `/download` with a media link. Add a mode for audio or muted video, or choose a video quality.')
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text('**Example**\n`/download url:<media link> mode:Audio only`\n\n**/stats** shows server activity in a server or your own activity in DMs.')));
}
