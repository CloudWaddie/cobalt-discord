import { httpUrl } from './cobalt.js';

export type Host = 'catbox' | 'litterbox' | 'tmpfiles';

// Files are held in memory, so cap hosted uploads below what the bigger hosts accept.
export const hosts: Record<Host, { name: string; limit: number }> = {
  catbox: { name: 'Catbox', limit: 200 * 1024 ** 2 },
  litterbox: { name: 'Litterbox', limit: 200 * 1024 ** 2 },
  tmpfiles: { name: 'tmpfiles.org', limit: 100 * 1024 ** 2 },
};

export const isHost = (value: unknown): value is Host => typeof value === 'string' && Object.hasOwn(hosts, value);

const mimeTypes: Record<string, string> = {
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
};

/** `url` opens the file; `media` is a direct link Discord can embed. */
export type Hosted = { url: string; media?: string };

export async function uploadToHost(host: Host, buffer: Buffer, filename: string, type?: string): Promise<Hosted | undefined> {
  const extension = filename.match(/\.([a-z0-9]{1,8})$/i)?.[1].toLowerCase() ?? '';
  // tmpfiles.org rejects uploads without a media type it recognises.
  const mime = type && type !== 'application/octet-stream' ? type : mimeTypes[extension] ?? 'application/octet-stream';
  const blob = new Blob([new Uint8Array(buffer)], { type: mime });
  const form = new FormData();
  if (host === 'tmpfiles') {
    form.append('file', blob, filename);
  } else {
    form.append('reqtype', 'fileupload');
    if (host === 'litterbox') form.append('time', '72h');
    form.append('fileToUpload', blob, filename);
  }
  const endpoint = {
    catbox: 'https://catbox.moe/user/api.php',
    litterbox: 'https://litterbox.catbox.moe/resources/internals/api.php',
    tmpfiles: 'https://tmpfiles.org/api/v1/upload',
  }[host];
  try {
    const response = await fetch(endpoint, { method: 'POST', body: form, signal: AbortSignal.timeout(180_000) });
    const body = await response.text();
    if (!response.ok) {
      console.warn(`${hosts[host].name} upload failed: HTTP ${response.status}.`);
      return;
    }
    if (host !== 'tmpfiles') {
      const url = httpUrl(body.trim());
      if (!url) console.warn(`${hosts[host].name} upload failed: ${body.trim().slice(0, 100)}`);
      return url && { url: url.href, media: url.href };
    }
    const result = JSON.parse(body);
    const page = httpUrl(result?.data?.url);
    if (result?.status !== 'success' || !page) {
      console.warn(`tmpfiles.org upload failed: ${String(result?.message ?? 'no link').slice(0, 100)}`);
      return;
    }
    return { url: page.href, media: await tmpfilesDirect(page) };
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    const code = typeof cause === 'object' && cause !== null && 'code' in cause ? String(cause.code) : undefined;
    console.warn(`${hosts[host].name} upload failed: ${code ?? (error instanceof Error ? error.name : 'error')}.`);
  }
}

// tmpfiles.org only serves files from signed links listed on the file's page.
async function tmpfilesDirect(page: URL) {
  try {
    const html = await (await fetch(page, { signal: AbortSignal.timeout(15_000) })).text();
    const path = page.pathname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(1);
    const match = html.match(new RegExp(`href="(https://tmpfiles\\.org/dl/[^"/]+/${path})"`));
    return match ? httpUrl(match[1])?.href : undefined;
  } catch {
    return;
  }
}
