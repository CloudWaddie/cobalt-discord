export const qualities = ['720', '480', '360', '240', '144'] as const;
export const ladder = ['4320', '2160', '1440', '1080', '720', '480', '360', '240', '144'] as const;

// Cobalt picks 1080p when no quality is requested.
export function lowerQuality(quality?: string) {
  const current = quality === 'max' ? Infinity : Number(quality ?? '1080');
  return qualities.find(value => Number(value) < current);
}

/** Extracts the vertical resolution from filenames like `clip_1920x1080.mp4` or `clip_720p.mp4`. */
export function filenameHeight(filename: string) {
  const dimensions = [...filename.matchAll(/(?:^|[^a-z0-9])(\d{3,4})x(\d{3,4})(?![a-z0-9])/gi)].at(-1);
  if (dimensions) return Math.min(Number(dimensions[1]), Number(dimensions[2]));
  const label = [...filename.matchAll(/(?:^|[^a-z0-9])(\d{3,4})p(?![a-z0-9])/gi)].at(-1);
  return label ? Number(label[1]) : undefined;
}

export type FitStep = {
  requested: string;
  filename: string;
  size?: number;
  limit: number;
  previousRequested?: string;
  previousSize?: number;
};

/**
 * Picks the next lower quality for Fit mode.
 * Steps down even when Cobalt's filename omits resolution, uses known file size to skip
 * qualities that are still far over the limit, and stops early when a site ignores quality.
 */
export function nextFitQuality({ requested, filename, size, limit, previousRequested, previousSize }: FitStep) {
  const height = filenameHeight(filename);
  if (height === undefined) {
    if (requested === 'max') return '1080';
    // Two explicit quality levels returning the exact same byte size means the site ignores videoQuality.
    if (previousRequested && previousRequested !== 'max'
      && size !== undefined && previousSize !== undefined && size === previousSize) {
      return undefined;
    }
  }
  const current = Math.min(requested === 'max' ? Infinity : Number(requested), height ?? Infinity);
  const candidates = ladder.filter(value => Number(value) < current);
  if (!candidates.length) return undefined;
  if (size !== undefined && size > limit && Number.isFinite(current)) {
    // Bitrate rarely drops faster than pixel area (~height^2), so sqrt(limit/size) is a conservative bound.
    const ceiling = current * Math.sqrt(limit / size);
    return candidates.find(value => Number(value) <= ceiling) ?? candidates.at(-1);
  }
  return candidates[0];
}
