import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const periods = {
  '7d': { label: 'Last 7 days', days: 7 },
  '30d': { label: 'Last 30 days', days: 30 },
  all: { label: 'All time', days: 0 },
} as const;

export type Period = keyof typeof periods;

export function openStats() {
  mkdirSync('data', { recursive: true });
  const db = new DatabaseSync('data/stats.sqlite');
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS downloads (
      interaction_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS downloads_guild_time ON downloads(guild_id, created_at);
    CREATE INDEX IF NOT EXISTS downloads_time ON downloads(created_at);
  `);
  const insert = db.prepare('INSERT OR IGNORE INTO downloads VALUES (?, ?, ?, ?)');
  const scope = 'created_at >= ? AND (? IS NULL OR guild_id = ?)';
  const totals = db.prepare(`
    SELECT count(*) AS requests, count(error) AS failures
    FROM downloads WHERE ${scope}
  `);
  const errors = db.prepare(`
    SELECT error, count(*) AS count FROM downloads
    WHERE ${scope} AND error IS NOT NULL
    GROUP BY error ORDER BY count DESC, error LIMIT 5
  `);

  return {
    record(id: string, guildId: string | null, error: string | null) {
      insert.run(id, guildId ?? '', Date.now(), error);
    },
    read(period: Period, guildId: string | null) {
      const { days } = periods[period];
      const since = days ? Date.now() - days * 86_400_000 : 0;
      const { requests, failures } = totals.get(since, guildId, guildId) as {
        requests: number; failures: number;
      };
      return {
        requests, failures,
        errors: errors.all(since, guildId, guildId) as { error: string; count: number }[],
      };
    },
    close: () => db.close(),
  };
}
