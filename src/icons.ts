import { createHash } from 'node:crypto';
import { Resvg } from '@resvg/resvg-js';
import type { ClientApplication } from 'discord.js';

const blue = '#5b7cff';
const green = '#2fb37a';
const rose = '#de8194';
const grey = '#8e939c';
const line = (color: string, width = 6) =>
  `fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`;

const glyphs = {
  download: `<path d="M32 9v30M19 27l13 13 13-13M13 53h38" ${line(blue)}/>`,
  upload: `<path d="M32 39V9M19 21l13-13 13 13M13 53h38" ${line(blue)}/>`,
  retry: `<path d="M51 32a19 19 0 1 1-5.6-13.4" ${line(blue)}/><path d="M48 8v11H37" ${line(blue)}/>`,
  previous: `<path d="M38 15 21 32l17 17" ${line(grey)}/>`,
  next: `<path d="m26 15 17 17-17 17" ${line(grey)}/>`,
  details: `<circle cx="32" cy="32" r="22" ${line(grey, 5)}/><path d="M32 30v13" ${line(grey)}/><circle cx="32" cy="20.5" r="3.5" fill="${grey}"/>`,
  sites: `<circle cx="32" cy="32" r="22" ${line(grey, 5)}/><ellipse cx="32" cy="32" rx="9" ry="22" ${line(grey, 5)}/><path d="M11 32h42" ${line(grey, 5)}/>`,
  invite: `<path d="M32 14v36M14 32h36" ${line(grey)}/>`,
  source: `<path d="M23 18 9 32l14 14M41 18l14 14-14 14" ${line(grey)}/>`,
  back: `<path d="M27 16 11 32l16 16M12 32h41" ${line(grey)}/>`,
  done: `<circle cx="32" cy="32" r="25" fill="${green}"/><path d="m20 33 8 8 16-17" ${line('#fff')}/>`,
  active: `<circle cx="32" cy="32" r="22" ${line(blue, 6)}/><circle cx="32" cy="32" r="10" fill="${blue}"/>`,
  pending: `<circle cx="32" cy="32" r="21" ${line(grey, 5)} opacity="0.6"/>`,
  failed: `<circle cx="32" cy="32" r="25" fill="${rose}"/><path d="m23 23 18 18M41 23 23 41" ${line('#fff')}/>`,
  online: `<circle cx="32" cy="32" r="14" fill="${green}"/>`,
  offline: `<circle cx="32" cy="32" r="14" fill="${rose}"/>`,
  barOn: `<rect x="3" y="23" width="58" height="18" rx="6" fill="${blue}"/>`,
  barOff: `<rect x="3" y="23" width="58" height="18" rx="6" fill="${grey}" opacity="0.35"/>`,
};

export type Icon = keyof typeof glyphs;
const fallbacks: Partial<Record<Icon, string>> = {
  done: '✓', active: '●', pending: '○', failed: '✕', online: '🟢', offline: '🔴', barOn: '▰', barOff: '▱',
};

const prefix = 'cd_';
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${body}</svg>`;
const emojiName = (key: string, body: string) =>
  `${prefix}${key.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)}_${createHash('sha1').update(body).digest('hex').slice(0, 6)}`;
const loaded = new Map<Icon, { id: string; name: string }>();

export function render(markup: string, width: number) {
  return new Resvg(markup, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false } }).render().asPng();
}

/** Uploads any missing icons as application emojis and removes outdated versions. */
export async function syncIcons(application: ClientApplication) {
  const existing = await application.emojis.fetch();
  const wanted = new Map(Object.entries(glyphs).map(([key, body]) => [emojiName(key, body), key as Icon]));
  for (const emoji of existing.values()) {
    if (!emoji.name?.startsWith(prefix)) continue;
    const key = wanted.get(emoji.name);
    if (key) loaded.set(key, { id: emoji.id, name: emoji.name });
    else await emoji.delete().catch(() => {});
  }
  for (const [name, key] of wanted) {
    if (loaded.has(key)) continue;
    const emoji = await application.emojis.create({ name, attachment: render(svg(glyphs[key]), 128) });
    loaded.set(key, { id: emoji.id, name });
  }
}

export const icon = (key: Icon) => {
  const emoji = loaded.get(key);
  return emoji ? `<:${emoji.name}:${emoji.id}>` : fallbacks[key] ?? '';
};
export const hasIcons = () => loaded.size > 0;
export const buttonIcon = (key: Icon) => loaded.get(key);

const arrow = (color: string, width: number) =>
  `<path d="M256 120v200M172 244l84 84 84-84M152 392h208" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

export const avatar = () => render(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
  <rect width="512" height="512" fill="#3a5cf0"/>${arrow('#fff', 44)}</svg>`, 512);

export const banner = () => render(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="480">
  <rect width="1200" height="480" fill="#3a5cf0"/>
  <g transform="translate(678 -42) scale(1.1)" opacity="0.14">${arrow('#fff', 40)}</g></svg>`, 1200);
