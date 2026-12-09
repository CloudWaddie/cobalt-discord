import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchToFile, type Progress } from './attachment.js';
import type { LocalJob } from './cobalt.js';

// Mirrors the processing the Cobalt server and web app apply to local-processing responses.
function ffmpegArgs(job: LocalJob, inputs: string[], output: string, extension: string) {
  const media = inputs.length - Number(job.subtitles) - Number(job.cover);
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...inputs.flatMap(input => ['-i', input])];
  if (job.kind === 'audio') {
    if (job.cover && job.audio.format === 'mp3') {
      args.push('-map', '0:a', '-map', `${inputs.length - 1}:v`, '-c:v', 'mjpeg', '-disposition:v', 'attached_pic');
      if (job.cropCover) args.push('-vf', 'scale=-1:720,crop=720:720');
    } else {
      args.push('-vn');
    }
    if (job.audio.copy || !job.audio.bitrate) args.push('-c:a', 'copy');
    else args.push('-b:a', `${job.audio.bitrate}k`);
    if (job.audio.format === 'mp3' && job.audio.bitrate === '8') args.push('-ar', '12000');
    if (job.audio.format === 'opus') args.push('-vbr', 'off');
  } else if (job.kind === 'gif') {
    args.push('-vf', 'scale=-1:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse', '-loop', '0');
  } else {
    args.push(...media === 2 ? ['-map', '0:v', '-map', '1:a'] : ['-map', '0:v:0', '-map', '0:a:0?']);
    args.push('-c:v', 'copy', ...job.kind === 'mute' ? ['-an'] : ['-c:a', 'copy']);
    if (job.subtitles) args.push('-map', `${media}:s`, '-c:s', extension === 'mp4' ? 'mov_text' : 'webvtt');
  }
  for (const [key, value] of job.metadata) {
    if (key === 'sublanguage') args.push('-metadata:s:s:0', `language=${value}`);
    else args.push('-metadata', `${key}=${value}`);
  }
  if (['mp4', 'm4a', 'mov'].includes(extension)) args.push('-movflags', '+faststart');
  args.push(output);
  return args;
}

function run(args: string[]) {
  return new Promise<boolean>(resolve => {
    const ffmpeg = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let errors = '';
    ffmpeg.stderr.on('data', chunk => { errors = (errors + chunk).slice(-500); });
    const timer = setTimeout(() => ffmpeg.kill('SIGKILL'), 120_000);
    ffmpeg.on('error', error => {
      clearTimeout(timer);
      console.warn(`ffmpeg could not start: ${error.message}`);
      resolve(false);
    });
    ffmpeg.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) console.warn(`ffmpeg exited with ${code}: ${errors.trim().split('\n').at(-1) ?? ''}`);
      resolve(code === 0);
    });
  });
}

export async function processLocally(
  job: LocalJob, filename: string, limit: number, onProgress?: Progress, timeout?: number, onStage?: () => void,
) {
  const extension = filename.match(/\.([a-z0-9]{1,5})$/i)?.[1].toLowerCase();
  if (!extension) return { reason: 'process' } as const;
  const dir = await mkdtemp(join(tmpdir(), 'cobalt-'));
  try {
    const inputs: string[] = [];
    let received = 0;
    for (const [index, tunnel] of job.tunnels.entries()) {
      const offset = received;
      const input = join(dir, `input${index}`);
      const file = await fetchToFile(tunnel, input, limit - offset, (bytes, total, estimated) =>
        onProgress?.(offset + bytes, total === undefined ? undefined : offset + total, estimated), true, timeout);
      if ('reason' in file) {
        return file.reason === 'size' && file.size !== undefined
          ? { ...file, size: offset + file.size } : file;
      }
      received += file.size;
      inputs.push(input);
    }
    onStage?.();
    const output = join(dir, `output.${extension}`);
    if (!await run(ffmpegArgs(job, inputs, output, extension))) return { reason: 'process' } as const;
    const { size } = await stat(output);
    if (!size) return { reason: 'empty' } as const;
    if (size > limit) return { reason: 'size', size } as const;
    return { buffer: await readFile(output), type: job.type, filename };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
