import { escapeMarkdown } from 'discord.js';

export type Media = { url: string; filename: string; label?: string; thumbnail?: string };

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

export function safeFilename(filename: unknown) {
  if (typeof filename !== 'string') return;
  const cleaned = filename.split(/[\\/]/).at(-1)?.replace(/[^\p{L}\p{N} ._()-]/gu, '_').trim().slice(0, 120);
  return cleaned && !/^\.+$/.test(cleaned) ? cleaned : undefined;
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

export function createCobalt(endpoint: URL, key: string) {
  return {
    async download(url: string, downloadMode: string, videoQuality?: string) {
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
          body: JSON.stringify({ url, downloadMode, videoQuality, localProcessing: 'disabled' }),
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
        const title = shortText(result.output?.metadata?.title, 120);
        const artist = shortText(result.output?.metadata?.artist, 80);
        const format = shortText(result.output?.type, 40);
        const details = [title, artist, format].filter((value): value is string => Boolean(value));
        const summary = details.length ? `\n${details.map(value => escapeMarkdown(value)).join(' · ')}` : '';
        throw new DownloadError('cobalt.local_processing', `This media requires local conversion. Try a different download mode.${summary}`);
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
