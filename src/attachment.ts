import { lookup } from 'node:dns';
import { Agent, fetch } from 'undici';
import ipaddr from 'ipaddr.js';
import { httpUrl } from './cobalt.js';

function isPublic(address: string) {
  return ipaddr.process(address).range() === 'unicast';
}

const dispatcher = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      lookup(hostname, { all: true, family: options.family }, (error, addresses) => {
        if (error) return callback(error, '', 0);
        const publicAddresses = addresses.filter(({ address }) => isPublic(address));
        if (!publicAddresses.length) return callback(new Error('Media host has no public address'), '', 0);
        if (options.all) return callback(null, publicAddresses);
        const { address, family } = publicAddresses[0];
        callback(null, address, family);
      });
    },
  },
});

export async function fetchAttachment(
  link: string,
  limit: number,
  onProgress?: (received: number, total: number | undefined) => void,
) {
  let next = link;
  const signal = AbortSignal.timeout(12_000);
  try {
    for (let redirects = 0; redirects <= 4; redirects++) {
      const url = httpUrl(next);
      if (!url || (url.port && !['80', '443'].includes(url.port))) return;
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (ipaddr.isValid(host) && !isPublic(host)) return;

      const response = await fetch(url, { dispatcher, redirect: 'manual', signal });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) return;
        next = new URL(location, url).href;
        continue;
      }

      const length = Number(response.headers.get('content-length'));
      const encoding = response.headers.get('content-encoding');
      const total = Number.isSafeInteger(length) && length > 0 && (!encoding || encoding === 'identity')
        ? length : undefined;
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      const mediaType = type && /^(audio|video|image)\//.test(type) && type !== 'image/svg+xml';
      if (!response.ok || !response.body || (!mediaType && type !== 'application/octet-stream')
        || (total !== undefined && total > limit)) {
        await response.body?.cancel();
        return;
      }

      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > limit) {
            await reader.cancel();
            return;
          }
          chunks.push(value);
          onProgress?.(size, total);
        }
      } finally {
        reader.releaseLock();
      }
      if (size) return { buffer: Buffer.concat(chunks, size), type };
    }
  } catch {
    // The public link is still available when the media cannot be attached.
  }
}

export const closeAttachments = () => dispatcher.destroy();
