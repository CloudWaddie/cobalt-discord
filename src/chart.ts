import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';
import type { openStats } from './stats.js';

const require = createRequire(import.meta.url);
const font = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const date = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const count = new Intl.NumberFormat('en', { notation: 'compact' });

export function statsChart({ points, daysPerBar }: ReturnType<ReturnType<typeof openStats>['read']>) {
  const left = 76;
  const right = 848;
  const top = 92;
  const bottom = 310;
  const peak = Math.max(...points.map(point => point.requests), 1);
  const step = Math.ceil(peak / 4);
  const max = 4 * step;
  const slot = (right - left) / points.length;
  const bar = Math.min(54, slot * 0.72);
  const height = (value: number) => value * (bottom - top) / max;
  const labels = new Set(Array.from({ length: Math.min(points.length, 5) }, (_, i) =>
    Math.round(i * (points.length - 1) / Math.max(1, Math.min(points.length, 5) - 1))));
  const grid = Array.from({ length: 5 }, (_, i) => {
    const value = i * step;
    const y = bottom - height(value);
    return `<path d="M${left} ${y}H${right}" stroke="#36415b"/>
      <text x="${left - 12}" y="${y + 5}" text-anchor="end">${count.format(value)}</text>`;
  }).join('');
  const bars = points.map(({ timestamp, requests, failures }, i) => {
    const center = left + slot * (i + 0.5);
    const x = center - bar / 2;
    return `<rect x="${x}" y="${bottom - height(requests)}" width="${bar}" height="${height(requests)}" fill="#6085ff"/>
      <rect x="${x}" y="${bottom - height(requests)}" width="${bar}" height="${height(failures)}" fill="#de8194"/>
      ${labels.has(i) ? `<text x="${center}" y="339" text-anchor="middle">${date.format(timestamp)}</text>` : ''}`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="386">
    <rect width="880" height="386" rx="20" fill="#1b2232"/>
    <g font-family="DejaVu Sans" font-size="20" fill="#c6cfe3">
      <text x="32" y="45" font-size="26" fill="#f3f5fc">Download requests</text>
      <circle cx="570" cy="39" r="6" fill="#6085ff"/><text x="584" y="45">Successful</text>
      <circle cx="742" cy="39" r="6" fill="#de8194"/><text x="756" y="45">Failed</text>
      ${grid}${bars}
      ${points.every(point => !point.requests) ? '<text x="462" y="208" text-anchor="middle" fill="#f3f5fc">No requests in this range</text>' : ''}
      <text x="440" y="370" text-anchor="middle">${daysPerBar === 1 ? 'One day per bar' : `${daysPerBar} days per bar`} · UTC</text>
    </g></svg>`;
  return new Resvg(svg, { font: { fontFiles: [font], loadSystemFonts: false } }).render().asPng();
}
