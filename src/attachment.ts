import { lookup } from 'node:dns';
import { open, rm } from 'node:fs/promises';
import { Agent, fetch } from 'undici';
import { parse as parseDisposition } from 'content-disposition';
import ipaddr from 'ipaddr.js';
import { httpUrl, safeFilename } from './cobalt.js';

function isPublic(address: string) {
  return ipaddr.process(address).range() === 'unicast';
}

let internalCobalt: { publicOrigin: string; internalOrigin: string } | undefined;

/** Routes same-origin Cobalt tunnel fetches over an internal Docker/localhost URL to avoid public egress. */
export function setInternalCobalt(publicEndpoint?: URL, internalEndpoint?: URL) {
  internalCobalt = publicEndpoint && internalEndpoint
    ? { publicOrigin: publicEndpoint.origin, internalOrigin: internalEndpoint.origin }
    : undefined;
}

export function resolveFetchTarget(link: string, allowInternal = true) {
  const url = httpUrl(link);
  if (!url) return undefined;
  if (allowInternal && internalCobalt && url.origin === internalCobalt.publicOrigin) {
    return { url: new URL(`${url.pathname}${url.search}`, internalCobalt.internalOrigin), internal: true };
  }
  return { url, internal: false };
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

export type AttachmentFailure = 'size' | 'format' | 'timeout' | 'source' | 'upload' | 'empty' | 'process' | 'host';
export type TransferError = { reason: AttachmentFailure; diagnostic?: string; size?: number };
export type Progress = (received: number, total: number | undefined, estimated: boolean) => void;

type BufferResult = { buffer: Buffer; type?: string; filename?: string } | TransferError;
type FileResult = { size: number; type?: string; filename?: string } | TransferError;

// Cobalt tunnels sometimes fail on the first request, so retry them like the Cobalt web app does.
export async function fetchAttachment(
  link: string, limit: number, onProgress?: Progress, anyType = false, timeout = 45_000,
): Promise<BufferResult> {
  return withRetries(() => fetchOnce(link, limit, onProgress, anyType, timeout));
}

export async function fetchToFile(
  link: string, dest: string, limit: number, onProgress?: Progress, anyType = false, timeout = 45_000,
): Promise<FileResult> {
  return withRetries(() => fetchOnce(link, limit, onProgress, anyType, timeout, dest));
}

async function withRetries<T extends BufferResult | FileResult>(attempt: () => Promise<T>): Promise<T> {
  let result = await attempt();
  for (let retries = 0; retries < 3 && retryable(result); retries++) {
    result = await attempt();
  }
  return result;
}

function retryable(result: BufferResult | FileResult) {
  if (!('reason' in result)) return false;
  return result.reason === 'empty' || (result.reason === 'source' && /^HTTP 5\d\d$/.test(result.diagnostic ?? ''));
}

/** Cobalt's Estimated-Content-Length includes a ~10% buffer, so only reject pre-download when clearly over limit. */
const estimatedSizeMargin = 1.25;

export function exceedsLimit(size: number, limit: number, estimated: boolean) {
  return estimated ? size > limit * estimatedSizeMargin : size > limit;
}

function parseSizes(headers: { get(name: string): string | null }) {
  const length = Number(headers.get('content-length'));
  const encoding = headers.get('content-encoding');
  const total = Number.isSafeInteger(length) && length > 0 && (!encoding || encoding === 'identity')
    ? length : undefined;
  const estimate = Number(headers.get('estimated-content-length'));
  const approximate = total === undefined && Number.isSafeInteger(estimate) && estimate > 0;
  return { total, estimate, approximate };
}

async function requestWithRedirects(link: string, method: 'GET' | 'HEAD', signal: AbortSignal) {
  let next = link;
  for (let redirects = 0; redirects <= 4; redirects++) {
    const target = resolveFetchTarget(next, redirects === 0);
    if (!target) return undefined;
    const { url, internal } = target;
    if (!internal) {
      if (url.port && !['80', '443'].includes(url.port)) return undefined;
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (ipaddr.isValid(host) && !isPublic(host)) return undefined;
    }

    const response = await fetch(url, { method, ...(internal ? {} : { dispatcher }), redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) return undefined;
      next = new URL(location, url).href;
      continue;
    }
    return response;
  }
  return undefined;
}

export type SizeProbe = { size: number; estimated: boolean };

/** Probes a media or tunnel URL with HEAD to learn its size without downloading the body. */
export async function probeSize(link: string, timeout = 15_000): Promise<SizeProbe | undefined> {
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await requestWithRedirects(link, 'HEAD', signal);
    if (!response) return undefined;
    await response.body?.cancel();
    if (!response.ok) return undefined;
    const { total, estimate, approximate } = parseSizes(response.headers);
    if (total !== undefined) return { size: total, estimated: false };
    if (approximate) return { size: estimate, estimated: true };
  } catch {
    return undefined;
  }
  return undefined;
}

async function fetchOnce(
  link: string, limit: number, onProgress: Progress | undefined, anyType: boolean, timeout: number,
): Promise<BufferResult>;
async function fetchOnce(
  link: string, limit: number, onProgress: Progress | undefined, anyType: boolean, timeout: number, dest: string,
): Promise<FileResult>;
async function fetchOnce(
  link: string, limit: number, onProgress: Progress | undefined, anyType: boolean, timeout: number, dest?: string,
): Promise<BufferResult | FileResult> {
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await requestWithRedirects(link, 'GET', signal);
    if (!response) return { reason: 'source' };

    const { total, estimate, approximate } = parseSizes(response.headers);
    const disposition = response.headers.get('content-disposition');
    let filename: string | undefined;
    if (disposition) {
      try {
        const parsed = parseDisposition(disposition);
        if (parsed.type === 'attachment') filename = safeFilename(parsed.parameters.filename);
      } catch {
        // A malformed header should not prevent an otherwise valid download.
      }
    }
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const mediaType = type && /^(audio|video|image)\//.test(type) && type !== 'image/svg+xml';
    const namedMedia = !type && filename && /\.(mp4|webm|mov|mkv|m4a|mp3|ogg|opus|wav|flac|aac|jpe?g|png|webp|gif|avif|heic)$/i.test(filename);
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return { reason: 'source', diagnostic: `HTTP ${response.status}` };
    }
    if (total !== undefined && exceedsLimit(total, limit, false)) {
      await response.body.cancel();
      return { reason: 'size', size: total };
    }
    if (approximate && exceedsLimit(estimate, limit, true)) {
      await response.body.cancel();
      return { reason: 'size', size: estimate };
    }
    if (!anyType && !mediaType && type !== 'application/octet-stream' && !namedMedia) {
      await response.body.cancel();
      return { reason: 'format' };
    }

    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    const handle = dest ? await open(dest, 'w') : undefined;
    let keepFile = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) {
          await reader.cancel();
          const knownSize = total ?? (approximate && estimate >= size ? estimate : undefined);
          return { reason: 'size', size: knownSize };
        }
        if (handle) await handle.write(value);
        else chunks.push(value);
        onProgress?.(size, approximate ? estimate : total, approximate);
      }
      keepFile = size > 0;
    } finally {
      reader.releaseLock();
      await handle?.close();
      if (dest && !keepFile) await rm(dest, { force: true }).catch(() => {});
    }
    if (!size) return { reason: 'empty' };
    return dest ? { size, type, filename } : { buffer: Buffer.concat(chunks, size), type, filename };
  } catch (error) {
    if (signal.aborted) return { reason: 'timeout' };
    const cause = error instanceof Error ? error.cause : undefined;
    const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
    if (typeof code === 'string' && /^[A-Z_0-9]+$/.test(code)) {
      return { reason: 'source', diagnostic: code };
    }
  }
  return { reason: 'source' };
}

export const closeAttachments = () => dispatcher.destroy();
