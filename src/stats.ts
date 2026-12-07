import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const periods = {
  '7d': { label: 'Last 7 days', days: 7 },
  '30d': { label: 'Last 30 days', days: 30 },
  all: { label: 'All time', days: 0 },
} as const;

export type Period = keyof typeof periods;
export type StatsScope = { kind: 'global' } | { kind: 'guild' | 'personal'; id: string };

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
    SELECT count(*) AS requests, count(error) AS failures
    FROM downloads WHERE ${scope}
  `);
  const errors = db.prepare(`
    SELECT error, count(*) AS count FROM downloads
    WHERE ${scope} AND error IS NOT NULL
    GROUP BY error ORDER BY count DESC, error LIMIT 5
  `);

  return {
    record(id: string, guildId: string | null, userId: string, error: string | null) {
      insert.run(id, guildId ?? '', Date.now(), error, userId);
    },
    read(period: Period, scope: StatsScope) {
      const { days } = periods[period];
      const since = days ? Date.now() - days * 86_400_000 : 0;
      const bindings = {
        $since: since,
        $guild: scope.kind === 'guild' ? scope.id : null,
        $user: scope.kind === 'personal' ? scope.id : null,
      };
      const { requests, failures } = totals.get(bindings) as {
        requests: number; failures: number;
      };
      return {
        requests, failures,
        errors: errors.all(bindings) as { error: string; count: number }[],
      };
    },
    close: () => db.close(),
  };
}
