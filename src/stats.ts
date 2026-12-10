import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const periods = {
  '7d': { label: 'Last 7 days', days: 7 },
  '30d': { label: 'Last 30 days', days: 30 },
  all: { label: 'All time', days: 0 },
} as const;

const day = 86_400_000;

export type Period = keyof typeof periods;
export type StatsScope = { kind: 'global' } | { kind: 'guild' | 'personal'; id: string };

/** Excludes user-input rejections (bad/unsupported links, private media, duration limits) from failure stats. */
export function isCountedError(code: string) {
  if (code === 'bot.invalid_url') return false;
  if (code.includes('unsupported') || code.includes('private') || code.includes('unavailable')) return false;
  if (code.includes('duration') || code.includes('length') || code.endsWith('.too_long')) return false;
  return true;
}

export function openStats(path = 'data/stats.sqlite') {
  if (path !== ':memory:') mkdirSync('data', { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS downloads (
      interaction_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      error TEXT,
      user_id TEXT
    );
    CREATE INDEX IF NOT EXISTS downloads_guild_time ON downloads(guild_id, created_at);
    CREATE INDEX IF NOT EXISTS downloads_time ON downloads(created_at);
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(downloads)').all().some(column => column.name === 'user_id')) {
      db.exec('ALTER TABLE downloads ADD COLUMN user_id TEXT');
    }
    db.exec('CREATE INDEX IF NOT EXISTS downloads_user_time ON downloads(user_id, created_at); COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const insert = db.prepare(`
    INSERT OR IGNORE INTO downloads (interaction_id, guild_id, created_at, error, user_id)
    VALUES (?, ?, ?, ?, ?)
  `);
  const scope = 'created_at >= $since AND ($guild IS NULL OR guild_id = $guild) AND ($user IS NULL OR user_id = $user)';
  const totals = db.prepare(`
    SELECT count(*) AS requests, count(error) AS failures, min(created_at) AS first
    FROM downloads WHERE ${scope}
  `);
  const timeline = db.prepare(`
    SELECT CAST((created_at - $start) / $width AS INTEGER) AS bucket,
      count(*) AS requests, count(error) AS failures
    FROM downloads WHERE ${scope}
    GROUP BY bucket
  `);
  const errors = db.prepare(`
    SELECT error, count(*) AS count FROM downloads
    WHERE ${scope} AND error IS NOT NULL
    GROUP BY error ORDER BY count DESC, error LIMIT 5
  `);
  const deleteAllErrors = db.prepare('DELETE FROM downloads WHERE error IS NOT NULL');
  const deleteErrorByCode = db.prepare('DELETE FROM downloads WHERE error = ?');

  return {
    record(id: string, guildId: string | null, userId: string, error: string | null) {
      insert.run(id, guildId ?? '', Date.now(), error, userId);
    },
    clearErrors(code?: string) {
      const result = code ? deleteErrorByCode.run(code) : deleteAllErrors.run();
      return Number(result.changes);
    },
    read(period: Period, scope: StatsScope) {
      const { days } = periods[period];
      const now = Date.now();
      const since = days ? now - days * day : 0;
      const bindings = {
        $since: since,
        $guild: scope.kind === 'guild' ? scope.id : null,
        $user: scope.kind === 'personal' ? scope.id : null,
      };
      const { requests, failures, first } = totals.get(bindings) as {
        requests: number; failures: number; first: number | null;
      };
      const start = Math.floor((days ? since : first ?? now) / day) * day;
      const width = days ? day : Math.max(day, Math.ceil((now - start + 1) / (30 * day)) * day);
      const count = Math.floor((now - start) / width) + 1;
      const points = Array.from({ length: count }, (_, i) => ({
        timestamp: start + i * width, requests: 0, failures: 0,
      }));
      const rows = timeline.all({ ...bindings, $start: start, $width: width }) as {
        bucket: number; requests: number; failures: number;
      }[];
      for (const { bucket, requests, failures } of rows) {
        // A request recorded exactly at the end of the range belongs to the final bucket.
        const point = points[Math.min(bucket, count - 1)];
        point.requests += requests;
        point.failures += failures;
      }
      return {
        requests, failures, points, daysPerBar: width / day,
        errors: errors.all(bindings) as { error: string; count: number }[],
      };
    },
    close: () => db.close(),
  };
}
