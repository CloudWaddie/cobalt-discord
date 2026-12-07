import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorBuilder,
  StringSelectMenuBuilder, TextDisplayBuilder, escapeMarkdown,
} from 'discord.js';
import { statsChart } from './chart.js';
import type { CobaltStatus, Media } from './cobalt.js';
import { periods, type Period, type StatsScope, type openStats } from './stats.js';

const colors = { lavender: 0x9b87f5, mint: 0x58c9a0, rose: 0xe0788a };
const text = (content: string) => new TextDisplayBuilder().setContent(content);
const divider = () => new SeparatorBuilder().setDivider(true);

function card(title: string, description: string, accent = colors.lavender) {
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

export const processing = (title = 'Preparing your download') =>
  message(card(title, 'Working on your request…'));

const formatBytes = (bytes: number) => bytes >= 1024 ** 2
  ? `${(bytes / 1024 ** 2).toFixed(1)} MiB`
  : `${Math.ceil(bytes / 1024)} KiB`;

export function attachmentProgress(received: number, total?: number, estimated = false) {
  const hasTotal = total !== undefined && total > 0 && (estimated || total >= received);
  const box = card('Downloading attachment', hasTotal
    ? `**${formatBytes(received)}** of ${estimated ? 'about ' : ''}**${formatBytes(total)}**`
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

export function downloadView(item: Media, attachment?: AttachmentBuilder, size?: number) {
  const filename = item.filename.replaceAll('_', '\\_');
  const box = card('Download ready', `**${filename}**\n${attachment ? `Attached below${size === undefined ? '' : ` · ${formatBytes(size)}`}` : 'Open the link to get the file'}`, colors.mint)
    .addSeparatorComponents(divider());
  if (attachment) {
    box.addFileComponents(new FileBuilder().setURL(`attachment://${attachment.name}`));
  }
  if (item.url.length <= 512) {
    box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(item.url).setLabel('Download file'),
    ));
  } else {
    box.addTextDisplayComponents(text(`[Download file](<${item.url.replaceAll('>', '%3E').replaceAll('<', '%3C')}>)`));
  }
  return { ...message(box), files: attachment ? [attachment] : [] };
}

const pageSize = 25;

export function pickerView(id: string, items: Media[], page: number) {
  const start = page * pageSize;
  const pages = Math.ceil(items.length / pageSize);
  const pageItems = items.slice(start, start + pageSize);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`pick:${id}`).setPlaceholder('Select a file')
    .addOptions(pageItems.map((item, i) => ({
      label: item.label ?? item.filename, value: String(start + i),
    })));
  const box = card('Choose a file', `${items.length} files available${pages > 1 ? ` · Page ${page + 1} of ${pages}` : ''}\nAnyone in this channel can select a file.`)
    .addSeparatorComponents(divider());
  const previews = pageItems.filter(item => item.thumbnail).slice(0, 4);
  if (previews.length) {
    box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(previews.map(item =>
      new MediaGalleryItemBuilder().setURL(item.thumbnail!).setDescription(item.label ?? item.filename),
    )));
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

export function statsView(period: Period, totals: ReturnType<ReturnType<typeof openStats>['read']>, scope: StatsScope) {
  const { requests, failures, errors } = totals;
  const number = new Intl.NumberFormat('en');
  const fmt = (value: number) => number.format(value);
  const success = requests - failures;
  const rate = requests ? `${(100 * success / requests).toFixed(1)}%` : '—';
  const titles = { global: 'Bot statistics', guild: 'Server statistics', personal: 'Your download statistics' };
  const box = card(titles[scope.kind], periods[period].label)
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text(`**${fmt(requests)}** requests  ·  **${fmt(success)}** successful  ·  **${fmt(failures)}** failed\n**${rate}** success rate`));
  const graph = new AttachmentBuilder(statsChart(totals), { name: 'download-stats.png' });
  box.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder().setURL('attachment://download-stats.png')
      .setDescription(`Download requests by date. ${fmt(success)} successful and ${fmt(failures)} failed. ${periods[period].label}.`),
  ));
  if (scope.kind === 'global' && errors.length) {
    box.addSeparatorComponents(divider()).addTextDisplayComponents(text(
      '### Most frequent errors\n' + errors.map(({ error, count }) => `\`${error}\`  ·  ${fmt(count)}`).join('\n'),
    ));
  }
  const controlId = scope.kind === 'personal' ? `stats:personal:${scope.id}` : `stats:${scope.kind}`;
  const menu = new StringSelectMenuBuilder().setCustomId(controlId)
    .setPlaceholder('Change date range')
    .addOptions(Object.entries(periods).map(([value, item]) => ({
      value, label: item.label, default: value === period,
    })));
  box.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  return { ...message(box), files: [graph], attachments: [] };
}

export function statusView(status: CobaltStatus | null, uptimeSeconds: number) {
  const hours = Math.floor(uptimeSeconds / 3600);
  const minutes = Math.floor(uptimeSeconds / 60) % 60;
  const api = status ? `Online (${status.latency} ms)` : 'Unavailable';
  const box = card('Bot status', `**Cobalt API**  ·  ${api}\n**Bot uptime**  ·  ${hours}h ${minutes}m`,
    status ? colors.mint : colors.rose);
  if (status) {
    const details = [
      status.version && `**Cobalt version**  ·  ${escapeMarkdown(status.version)}`,
      status.started && `**Cobalt started**  ·  <t:${Math.floor(status.started / 1000)}:R>`,
      status.branch && `**Branch**  ·  ${escapeMarkdown(status.branch)}`,
      status.commit && `**Commit**  ·  \`${status.commit}\``,
      status.services.length && `**Supported services**  ·  ${status.services.map(service => escapeMarkdown(service)).join(', ')}`,
    ].filter(Boolean);
    if (details.length) box.addSeparatorComponents(divider()).addTextDisplayComponents(text(details.join('\n')));
  }
  return message(box);
}

export function helpView() {
  return message(card('Cobalt downloads', 'Use `/download` with a media link. Add a mode for audio or muted video, or choose a video quality.')
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text('**Example**\n`/download url:<media link> mode:Audio only`\n\n**/stats** shows server activity in a server or your own activity in DMs.')));
}
