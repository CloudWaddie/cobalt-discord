import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import { ApplicationCommandType, AttachmentBuilder, ComponentType } from 'discord.js';
import { exceedsLimit, fetchAttachment, probeSize, resolveFetchTarget, setInternalCobalt } from '../dist/attachment.js';
import { extractUrl, httpUrl, safeFilename } from '../dist/cobalt.js';
import { commands } from '../dist/commands.js';
import { probeLocalSize, processLocally } from '../dist/local.js';
import { filenameHeight, lowerQuality, nextFitQuality } from '../dist/quality.js';
import { isCountedError, openStats } from '../dist/stats.js';
import { downloadView, progressView } from '../dist/views.js';

const MiB = 1024 ** 2;

describe('quality stepping (Fit mode)', () => {
  const basicFilename = 'Baby Shark Dance _ _babyshark Most Viewed Video _ Animal Songs _ PINKFONG Songs for Children - Baby Shark - Pinkfong.mp4';

  it('steps down when Cobalt omits resolution from the filename', () => {
    assert.equal(filenameHeight(basicFilename), undefined);
    const step1 = nextFitQuality({ requested: 'max', filename: basicFilename, size: 41 * MiB, limit: 20 * MiB });
    assert.equal(step1, '1080');
    // Same byte size between max and 1080 (on a 1080p source) must still step down to 720.
    const step2 = nextFitQuality({
      requested: '1080', filename: basicFilename, size: 41 * MiB, limit: 20 * MiB,
      previousRequested: 'max', previousSize: 41 * MiB,
    });
    assert.equal(step2, '720');
  });

  it('skips qualities that are still clearly above the limit', () => {
    const next = nextFitQuality({
      requested: '1080', filename: basicFilename, size: 90 * MiB, limit: 20 * MiB,
      previousRequested: 'max', previousSize: 90 * MiB,
    });
    assert.equal(next, '480');
  });

  it('uses filename resolution when present, including portrait videos', () => {
    assert.equal(filenameHeight('youtube_XqZsoesa55w_1920x1080_h264.mp4'), 1080);
    assert.equal(filenameHeight('tiktok_720x1280.mp4'), 720);
    assert.equal(filenameHeight('clip_480p.mp4'), 480);
    assert.equal(
      nextFitQuality({ requested: 'max', filename: 'youtube_XqZsoesa55w_1920x1080_h264.mp4', size: 41 * MiB, limit: 20 * MiB }),
      '720',
    );
    assert.equal(
      nextFitQuality({ requested: 'max', filename: 'tiktok_720x1280.mp4', size: 30 * MiB, limit: 20 * MiB }),
      '480',
    );
  });

  it('stops early when two explicit quality levels return the exact same byte size', () => {
    const next = nextFitQuality({
      requested: '720', filename: 'video.mp4', size: 32 * MiB, limit: 20 * MiB,
      previousRequested: '1080', previousSize: 32 * MiB,
    });
    assert.equal(next, undefined);
  });

  it('returns undefined once already at 144p', () => {
    assert.equal(nextFitQuality({ requested: '144', filename: basicFilename, size: 25 * MiB, limit: 20 * MiB }), undefined);
    assert.equal(lowerQuality('144'), undefined);
    assert.equal(lowerQuality(undefined), '720');
  });
});

describe('URL extraction and filenames', () => {
  it('extracts URLs from share captions, angle brackets, and bare domains', () => {
    assert.equal(extractUrl('https://youtube.com/watch?v=XqZsoesa55w')?.href, 'https://youtube.com/watch?v=XqZsoesa55w');
    assert.equal(extractUrl('<https://youtu.be/XqZsoesa55w>')?.href, 'https://youtu.be/XqZsoesa55w');
    assert.equal(
      extractUrl('Check out this video! https://vm.tiktok.com/ZM123456/, so funny!')?.href,
      'https://vm.tiktok.com/ZM123456/',
    );
    assert.equal(
      extractUrl('See (https://example.com/a_(b))')?.href,
      'https://example.com/a_(b)',
    );
    assert.equal(extractUrl('youtube.com/watch?v=XqZsoesa55w')?.href, 'https://youtube.com/watch?v=XqZsoesa55w');
    assert.equal(extractUrl('not a link at all'), undefined);
    assert.equal(httpUrl('https://user:pass@example.com/v.mp4'), undefined);
  });

  it('preserves file extensions when truncating long filenames', () => {
    const long = `${'a'.repeat(150)}.mp4`;
    const result = safeFilename(long);
    assert.ok(result && result.length <= 120 && result.endsWith('.mp4'));
  });
});

describe('views and commands', () => {
  const origin = { service: 'YouTube', user: '123456789012345678' };
  const item = { url: 'https://cobalt.cloudwaddie.com/#https://youtu.be/XqZsoesa55w', filename: 'video.mp4' };

  it('registers the Download media message context menu command', () => {
    const json = commands.map(command => command.toJSON());
    const context = json.find(command => command.name === 'Download media');
    assert.ok(context);
    assert.equal(context.type, ApplicationCommandType.Message);
  });

  it('shows the ffmpeg processing step only for local jobs', () => {
    const direct = JSON.stringify(progressView(origin, 'download').components[0].toJSON());
    const local = JSON.stringify(progressView(origin, 'process', undefined, { local: true }).components[0].toJSON());
    assert.ok(!direct.includes('Process media'));
    assert.ok(local.includes('Merging with ffmpeg'));
  });

  it('adds one-click Litterbox and Catbox buttons on oversized Discord cards', () => {
    const view = downloadView(item, origin, { reason: 'size', limit: 20 * MiB, hostUpload: 'req123' });
    const json = JSON.stringify(view.components[0].toJSON());
    assert.ok(json.includes('host:req123:litterbox'));
    assert.ok(json.includes('host:req123:catbox'));
  });

  it('renders inline MediaGallery when inline is true', () => {
    const attachment = new AttachmentBuilder(Buffer.from('img'), { name: 'photo.png' });
    const view = downloadView({ ...item, filename: 'photo.png' }, origin, { attachment, size: 3, inline: true });
    const components = view.components[0].toJSON().components;
    assert.ok(components.some(component => component.type === ComponentType.MediaGallery));
  });
});

describe('stats error filtering and clearing', () => {
  it('excludes user-input errors while counting real operational failures', () => {
    assert.equal(isCountedError('bot.invalid_url'), false);
    assert.equal(isCountedError('error.api.link.unsupported'), false);
    assert.equal(isCountedError('error.api.content.post.unsupported'), false);
    assert.equal(isCountedError('error.api.content.private'), false);
    assert.equal(isCountedError('error.api.content.video.unavailable'), false);
    assert.equal(isCountedError('error.api.content.too_long'), false);
    assert.equal(isCountedError('cobalt.connection'), true);
    assert.equal(isCountedError('error.api.youtube.login'), true);
    assert.equal(isCountedError('bot.delivery'), true);
  });

  it('clears specific error codes or all errors while keeping successful downloads', () => {
    const store = openStats(':memory:');
    try {
      store.record('1', 'g1', 'u1', null);
      store.record('2', 'g1', 'u1', 'cobalt.connection');
      store.record('3', 'g1', 'u1', 'cobalt.connection');
      store.record('4', 'g1', 'u1', 'error.api.youtube.login');

      assert.equal(store.clearErrors('cobalt.connection'), 2);
      let summary = store.read('7d', { kind: 'global' });
      assert.equal(summary.requests, 2);
      assert.equal(summary.failures, 1);
      assert.deepEqual(summary.errors.map(row => ({ ...row })), [{ error: 'error.api.youtube.login', count: 1 }]);

      assert.equal(store.clearErrors(), 1);
      summary = store.read('7d', { kind: 'global' });
      assert.equal(summary.requests, 1);
      assert.equal(summary.failures, 0);
      assert.deepEqual(summary.errors, []);
    } finally {
      store.close();
    }
  });

  it('registers /admin clear-errors subcommand', () => {
    const admin = commands.map(command => command.toJSON()).find(command => command.name === 'admin');
    assert.ok(admin?.options?.some(option => option.name === 'clear-errors'));
  });
});

describe('internal Cobalt routing', () => {
  it('rewrites same-origin tunnel URLs to COBALT_INTERNAL_URL while keeping external URLs public', () => {
    setInternalCobalt(new URL('https://download.cloudwaddie.com/'), new URL('http://cobalt:9000/'));
    try {
      const tunnel = resolveFetchTarget('https://download.cloudwaddie.com/tunnel?id=abc&exp=123');
      assert.equal(tunnel?.internal, true);
      assert.equal(tunnel?.url.href, 'http://cobalt:9000/tunnel?id=abc&exp=123');

      const external = resolveFetchTarget('https://cdn.bsky.app/img/feed_fullsize/test.jpg');
      assert.equal(external?.internal, false);
      assert.equal(external?.url.href, 'https://cdn.bsky.app/img/feed_fullsize/test.jpg');

      const redirect = resolveFetchTarget('https://download.cloudwaddie.com/tunnel?id=abc', false);
      assert.equal(redirect?.internal, false);

      const directPrivate = resolveFetchTarget('http://127.0.0.1:9000/secret');
      assert.equal(directPrivate?.internal, false);
    } finally {
      setInternalCobalt();
    }
  });
});

describe('pre-download size checks and HEAD probing', () => {
  it('applies exact limit to Content-Length and 1.25x margin to Estimated-Content-Length', () => {
    assert.equal(exceedsLimit(1001, 1000, false), true);
    assert.equal(exceedsLimit(1000, 1000, false), false);
    assert.equal(exceedsLimit(1200, 1000, true), false);
    assert.equal(exceedsLimit(1251, 1000, true), true);
  });

  it('probes size via HEAD, aborts on oversized Estimated-Content-Length, and rejects oversized multi-tunnel jobs without GETs', async () => {
    const methods = [];
    const server = createServer((req, res) => {
      methods.push(`${req.method} ${req.url}`);
      if (req.url === '/estimated') {
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Estimated-Content-Length': '50000' });
        if (req.method === 'HEAD') return res.end();
        res.end(Buffer.alloc(50000));
        return;
      }
      if (req.url === '/video') {
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '900' });
        return res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(900));
      }
      if (req.url === '/audio') {
        res.writeHead(200, { 'Content-Type': 'audio/mp4', 'Content-Length': '300' });
        return res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(300));
      }
      res.writeHead(404).end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const pub = new URL('https://cobalt.test/');
    setInternalCobalt(pub, new URL(`http://127.0.0.1:${port}/`));
    try {
      const estProbe = await probeSize('https://cobalt.test/estimated');
      assert.deepEqual(estProbe, { size: 50000, estimated: true });

      const estFetch = await fetchAttachment('https://cobalt.test/estimated', 1000);
      assert.deepEqual(estFetch, { reason: 'size', size: 50000 });

      methods.length = 0;
      const job = {
        kind: 'merge',
        tunnels: ['https://cobalt.test/video', 'https://cobalt.test/audio'],
        subtitles: false,
        cover: false,
        cropCover: false,
        audio: { copy: true },
        metadata: [],
      };
      const localProbe = await probeLocalSize(job);
      assert.deepEqual(localProbe, { size: 1200, estimated: false });

      methods.length = 0;
      const localResult = await processLocally(job, 'clip.mp4', 1000);
      assert.deepEqual(localResult, { reason: 'size', size: 1200 });
      assert.ok(methods.every(entry => entry.startsWith('HEAD ')), `expected only HEAD requests, got: ${methods.join(', ')}`);
    } finally {
      setInternalCobalt();
      await new Promise(resolve => server.close(resolve));
    }
  });
});
