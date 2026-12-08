import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';
import type { openStats } from './stats.js';

const require = createRequire(import.meta.url);
const font = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const date = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const count = new Intl.NumberFormat('en', { notation: 'compact' });
const success = '#5b7cff';
const failure = '#de8194';
// Mid-tone ink stays readable on both Discord's light and dark themes because the background is transparent.
const ink = '#8e939c';

export function statsChart({ points, daysPerBar }: ReturnType<ReturnType<typeof openStats>['read']>) {
  const width = 880;
  const left = 56;
  const right = width - 8;
  const top = 56;
  const bottom = 300;
  const peak = Math.max(...points.map(point => point.requests), 1);
  const step = Math.ceil(peak / 4);
  const max = 4 * step;
  const slot = (right - left) / points.length;
  const bar = Math.min(44, slot * 0.64);
  const radius = Math.min(6, bar / 2);
  const height = (value: number) => value * (bottom - top) / max;
  const labelCount = points.length <= 8 ? points.length : 5;
  const labels = new Set(Array.from({ length: labelCount }, (_, i) =>
    Math.round(i * (points.length - 1) / Math.max(1, labelCount - 1))));
  const grid = Array.from({ length: 5 }, (_, i) => {
    const value = i * step;
    const y = bottom - height(value);
    return `<path d="M${left} ${y}H${right}" stroke="${ink}" stroke-opacity="${i ? 0.22 : 0.45}"/>
      <text x="${left - 12}" y="${y + 6}" text-anchor="end">${count.format(value)}</text>`;
  }).join('');
  const bars = points.map(({ timestamp, requests, failures }, i) => {
    const center = left + slot * (i + 0.5);
    const x = center - bar / 2;
    const total = height(requests);
    const failed = height(failures);
    const r = Math.min(radius, total);
    const shape = `M${x} ${bottom}V${bottom - total + r}Q${x} ${bottom - total} ${x + r} ${bottom - total}`
      + `H${x + bar - r}Q${x + bar} ${bottom - total} ${x + bar} ${bottom - total + r}V${bottom}Z`;
    return `${requests ? `<clipPath id="bar${i}"><path d="${shape}"/></clipPath>
      <g clip-path="url(#bar${i})">
        <rect x="${x}" y="${bottom - total}" width="${bar}" height="${total}" fill="${success}"/>
        <rect x="${x}" y="${bottom - total}" width="${bar}" height="${failed}" fill="${failure}"/>
      </g>` : ''}
      ${labels.has(i) ? `<text x="${center}" y="${bottom + 32}" text-anchor="middle">${date.format(timestamp)}</text>` : ''}`;
  }).join('');
  const scale = daysPerBar === 1 ? 'One day per bar' : `${daysPerBar} days per bar`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="360">
    <g font-family="DejaVu Sans" font-size="19" fill="${ink}">
      <rect x="${left}" y="14" width="14" height="14" rx="4" fill="${success}"/><text x="${left + 22}" y="27">Successful</text>
      <rect x="${left + 150}" y="14" width="14" height="14" rx="4" fill="${failure}"/><text x="${left + 172}" y="27">Failed</text>
      <text x="${right}" y="27" text-anchor="end">${scale} · UTC</text>
      ${grid}${bars}
    </g></svg>`;
  return new Resvg(svg, { fitTo: { mode: 'width', value: width * 2 }, font: { fontFiles: [font], loadSystemFonts: false } })
    .render().asPng();
}
