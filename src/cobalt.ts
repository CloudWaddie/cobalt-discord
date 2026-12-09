import { escapeMarkdown } from 'discord.js';

export type LocalJob = {
  kind: 'merge' | 'mute' | 'remux' | 'audio' | 'gif';
  tunnels: string[];
  type?: string;
  subtitles: boolean;
  cover: boolean;
  cropCover: boolean;
  audio: { copy: boolean; format?: string; bitrate?: string };
  metadata: [string, string][];
};

// The link is a Cobalt tunnel or redirect, or for local jobs a page where the user can get the file.
export type Media = { url: string; filename: string; label?: string; thumbnail?: string; local?: LocalJob };

const metadataTags = new Set(['album', 'composer', 'genre', 'copyright', 'title', 'artist', 'album_artist', 'track', 'date', 'sublanguage']);

function localJob(result: any): LocalJob | undefined {
  if (!['merge', 'mute', 'remux', 'audio', 'gif'].includes(result?.type) || !Array.isArray(result.tunnel)) return;
  const tunnels = result.tunnel.map((value: unknown) => httpUrl(value)?.href);
  if (!tunnels.length || tunnels.length > 4 || tunnels.some((value: string | undefined) => !value || value.length > 1600)) return;
  const metadata = Object.entries(result.output?.metadata ?? {}).flatMap(([key, value]) => {
    const cleaned = shortText(value, 200);
    return metadataTags.has(key) && cleaned ? [[key, cleaned] as [string, string]] : [];
  });
  const type = shortText(result.output?.type, 60);
  const format = shortText(result.audio?.format, 10);
  const bitrate = shortText(result.audio?.bitrate, 10);
  return {
    kind: result.type,
    tunnels,
    type: type && /^[a-z]+\/[a-z0-9.+-]+$/i.test(type) ? type.toLowerCase() : undefined,
    subtitles: result.output?.subtitles === true,
    cover: result.audio?.cover === true,
    cropCover: result.audio?.cropCover === true,
    audio: {
      copy: result.audio?.copy === true,
      format: format && /^[a-z0-9]+$/.test(format) ? format : undefined,
      bitrate: bitrate && /^\d{1,4}$/.test(bitrate) ? bitrate : undefined,
    },
    metadata,
  };
}

export class DownloadError extends Error {
  constructor(readonly code: string, message: string, readonly title = 'Download unavailable') {
    super(message);
  }
}

export function httpUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      return url;
    }
  } catch {
    return;
  }
}

function stripTrailingPunctuation(raw: string) {
  let value = raw;
  while (value.length) {
    const last = value.at(-1)!;
    if ('.,!?;:\'"'.includes(last)) {
      value = value.slice(0, -1);
    } else if (last === ')' && (value.match(/\)/g)?.length ?? 0) > (value.match(/\(/g)?.length ?? 0)) {
      value = value.slice(0, -1);
    } else if (last === ']' && (value.match(/\]/g)?.length ?? 0) > (value.match(/\[/g)?.length ?? 0)) {
      value = value.slice(0, -1);
    } else {
      break;
    }
  }
  return value;
}

/** Extracts the first http(s) URL from free-form text, or accepts a bare domain/path link. */
export function extractUrl(input: string): URL | undefined {
  const trimmed = input.trim();
  if (!trimmed) return;
  for (const match of trimmed.matchAll(/https?:\/\/[^\s<>]+/gi)) {
    const url = httpUrl(stripTrailingPunctuation(match[0]));
    if (url) return url;
  }
  const unwrapped = stripTrailingPunctuation(trimmed.replace(/^<(.+)>$/, '$1').trim());
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/:?#][^\s<>]*)?$/i.test(unwrapped)) {
    return httpUrl(`https://${unwrapped}`);
  }
}

export function safeFilename(filename: unknown) {
  if (typeof filename !== 'string') return;
  const cleaned = filename.split(/[\\/]/).at(-1)?.replace(/[^\p{L}\p{N} ._()-]/gu, '_').trim();
  if (!cleaned || /^\.+$/.test(cleaned)) return;
  if (cleaned.length <= 120) return cleaned;
  const ext = cleaned.match(/(\.[a-z0-9]{1,5})$/i)?.[1] ?? '';
  return `${cleaned.slice(0, 120 - ext.length).trimEnd()}${ext}`;
}

export type CobaltStatus = {
  latency: number;
  version?: string;
  started?: number;
  services: string[];
  branch?: string;
  commit?: string;
};

function shortText(value: unknown, max: number) {
  return typeof value === 'string' ? value.replace(/[\p{C}]/gu, '').trim().slice(0, max) || undefined : undefined;
}

function media(value: unknown, filename: unknown, fallback: string, label?: string): Media | undefined {
  const url = httpUrl(value);
  if (!url || url.href.length > 1600) return;
  return { url: url.href, filename: safeFilename(filename) ?? fallback, label };
}

function errorCopy(code: string, status: number) {
  if (code.includes('.auth.') || status === 401 || status === 403) {
    return { title: 'Cobalt authentication failed', message: 'Contact the bot operator.' };
  }
  if (code.includes('rate') || status === 429) {
    return { title: 'Cobalt rate limit reached', message: 'Try again shortly.' };
  }
  if (code.endsWith('.login')) {
    return { title: 'Service is blocking Cobalt', message: 'The site asked the Cobalt server to sign in. Try again later.' };
  }
  if (code.includes('unsupported')) {
    return { title: 'Unsupported link', message: 'Try a link from a supported service or choose another download mode.' };
  }
  if (code.includes('private') || code.includes('unavailable')) {
    return { title: 'Media unavailable', message: 'Check that the source is public and the link still works.' };
  }
  if (code.includes('duration') || code.includes('length') || code.endsWith('.too_long')) {
    return { title: 'Media exceeds the duration limit', message: 'Try a shorter clip.' };
  }
  return { title: 'Download unavailable', message: 'Check the link and try again.' };
}

export function createCobalt(endpoint: URL, key: string, web?: URL) {
  return {
    async download(
      url: string, downloadMode: string, videoQuality?: string, localProcessing = 'preferred',
    ): Promise<{ type: 'file'; item: Media } | { type: 'picker'; items: Media[] }> {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(25_000),
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            ...(key && { Authorization: `Api-Key ${key}` }),
          },
          body: JSON.stringify({ url, downloadMode, videoQuality, localProcessing }),
        });
      } catch {
        throw new DownloadError('cobalt.connection', 'Try again shortly.', 'Cobalt did not respond');
      }

      const result = await response.json().catch(() => null);
      if (!response.ok || result?.status === 'error') {
        const rawCode = result?.error?.code;
        const code = typeof rawCode === 'string' && /^[a-z0-9_.-]{1,100}$/i.test(rawCode)
          ? rawCode : `cobalt.http.${response.status}`;
        const copy = errorCopy(code, response.status);
        let { message } = copy;
        if (response.status === 429) {
          const retry = Number(response.headers.get('retry-after') ?? response.headers.get('ratelimit-reset'));
          if (Number.isInteger(retry) && retry > 0) message = `Try again in ${retry} seconds.`;
        }
        const context = result?.error?.context;
        if (typeof context?.limit === 'number' && Number.isFinite(context.limit) && (code.includes('duration') || code.endsWith('.too_long'))) {
          message += ` Maximum duration: ${context.limit} minutes.`;
        }
        const service = shortText(context?.service, 40);
        if (service) message += `\nService: ${escapeMarkdown(service)}`;
        throw new DownloadError(code, message, copy.title);
      }
      if (result?.status === 'tunnel' || result?.status === 'redirect') {
        const item = media(result.url, result.filename, 'download');
        if (item) return { type: 'file' as const, item };
      }
      if (result?.status === 'picker' && Array.isArray(result.picker)) {
        const items: Media[] = [];
        for (const [index, item] of result.picker.entries()) {
          const type = ['photo', 'video', 'gif'].includes(item?.type) ? item.type as string : 'media';
          const entry = media(item?.url, undefined, `${type}-${index + 1}`, type[0].toUpperCase() + type.slice(1));
          if (entry) {
            entry.thumbnail = httpUrl(item?.thumb)?.href;
            items.push(entry);
          }
        }
        const audio = media(result.audio, result.audioFilename, 'audio', 'Background audio');
        if (audio) items.push(audio);
        if (items.length) return { type: 'picker' as const, items };
      }
      if (result?.status === 'local-processing') {
        const job = localJob(result);
        const filename = safeFilename(result.output?.filename);
        if (job && filename) {
          // Without a web app to link to, ask Cobalt for a server-side tunnel to use as the link.
          const link = web
            ? `${web.href}#${url}`
            : localProcessing !== 'disabled' && await this.download(url, downloadMode, videoQuality, 'disabled')
              .then(fallback => fallback.type === 'file' ? fallback.item.url : undefined, () => undefined);
          if (link) return { type: 'file' as const, item: { url: link, filename, local: job } };
        }
      }
      throw new DownloadError('cobalt.invalid_response', 'Cobalt did not return a usable download.');
    },
    async status(): Promise<CobaltStatus | null> {
      const start = performance.now();
      try {
        const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
        const body = await response.json();
        if (!response.ok || !body?.cobalt || typeof body.cobalt !== 'object') return null;
        const started = Number(body.cobalt.startTime);
        const services = Array.isArray(body.cobalt.services)
          ? body.cobalt.services.slice(0, 60).flatMap((value: unknown) => shortText(value, 40) ?? []) : [];
        return {
          latency: Math.round(performance.now() - start),
          version: shortText(body.cobalt.version, 40),
          started: Number.isSafeInteger(started) && started > 0 && started <= Date.now() ? started : undefined,
          services,
          branch: shortText(body.git?.branch, 50),
          commit: typeof body.git?.commit === 'string' && /^[0-9a-f]{7,64}$/i.test(body.git.commit)
            ? body.git.commit.slice(0, 10) : undefined,
        };
      } catch {
        return null;
      }
    },
  };
}
