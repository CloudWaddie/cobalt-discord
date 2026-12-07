import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, FileBuilder,
  MessageFlags, SeparatorBuilder, StringSelectMenuBuilder, TextDisplayBuilder,
  type AttachmentBuilder,
} from 'discord.js';
import type { Media } from './cobalt.js';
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

export function attachmentProgress(received: number, total?: number) {
  const format = (bytes: number) => bytes >= 1024 ** 2
    ? `${(bytes / 1024 ** 2).toFixed(1)} MiB`
    : `${Math.ceil(bytes / 1024)} KiB`;
  const hasTotal = total !== undefined && total >= received;
  const box = card('Downloading attachment', hasTotal
    ? `**${format(received)}** of **${format(total)}**`
    : `**${format(received)}** downloaded`);
  if (hasTotal) {
    const percent = Math.min(100, Math.floor(100 * received / total));
    const filled = Math.floor(percent / 5);
    box.addTextDisplayComponents(text(`\`${'█'.repeat(filled)}${'░'.repeat(20 - filled)}\` **${percent}%**`));
  }
  return message(box);
}

export function problem(title: string, description: string) {
  return message(card(title, description, colors.rose));
}

export function downloadView(item: Media, attachment?: AttachmentBuilder) {
  const filename = item.filename.replaceAll('_', '\\_');
  const box = card('Download ready', `**${filename}**\n${attachment ? 'Attached below' : 'Open the link to get the file'}`, colors.mint)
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
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`pick:${id}`).setPlaceholder('Select a file')
    .addOptions(items.slice(start, start + pageSize).map((item, i) => ({
      label: item.label ?? item.filename, value: String(start + i),
    })));
  const box = card('Choose a file', `${items.length} files available${pages > 1 ? ` · Page ${page + 1} of ${pages}` : ''}\nAnyone in this channel can select a file.`)
    .addSeparatorComponents(divider())
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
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
  return message(box.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)));
}

export function statusView(latency: number | null, uptimeSeconds: number) {
  const hours = Math.floor(uptimeSeconds / 3600);
  const minutes = Math.floor(uptimeSeconds / 60) % 60;
  return message(card('Bot status', `**Cobalt API**  ·  ${latency === null ? 'Unavailable' : `Online (${latency} ms)`}\n**Bot uptime**  ·  ${hours}h ${minutes}m`,
    latency === null ? colors.rose : colors.mint));
}

export function helpView() {
  return message(card('Cobalt downloads', 'Use `/download` with a media link. Add a mode for audio or muted video, or choose a video quality.')
    .addSeparatorComponents(divider())
    .addTextDisplayComponents(text('**Example**\n`/download url:<media link> mode:Audio only`\n\n**/stats** shows server activity in a server or your own activity in DMs.')));
}
