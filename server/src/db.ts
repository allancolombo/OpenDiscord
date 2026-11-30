import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { DATABASE_POOL_MAX, DATABASE_URL } from './config.js';
import { MIGRATIONS } from './migrations.js';

// BIGINT (int8) vem como string por padrão. Aqui são timestamps em ms e ids de
// mensagem, que cabem com folga num number do JavaScript.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export const pool = new pg.Pool({ connectionString: DATABASE_URL, max: DATABASE_POOL_MAX });

pool.on('error', (err) => {
  console.error('[db] erro numa conexão ociosa do pool', err);
});

export type Param = string | number | boolean | null | Buffer | string[];

interface Executor {
  query(sql: string, params?: unknown[]): Promise<pg.QueryResult>;
}

function helpers(exec: Executor) {
  return {
    async one<T>(sql: string, ...params: Param[]): Promise<T | undefined> {
      return (await exec.query(sql, params)).rows[0] as T | undefined;
    },
    async all<T>(sql: string, ...params: Param[]): Promise<T[]> {
      return (await exec.query(sql, params)).rows as T[];
    },
    /** Retorna quantas linhas foram afetadas. */
    async run(sql: string, ...params: Param[]): Promise<number> {
      return (await exec.query(sql, params)).rowCount ?? 0;
    },
  };
}

export type Queries = ReturnType<typeof helpers>;

/** Consultas avulsas (cada uma pega uma conexão do pool). */
export const q: Queries = helpers(pool);

/** Executa várias consultas numa transação; desfaz tudo se algo falhar. */
export async function tx<T>(fn: (t: Queries) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(helpers(client));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Aplica as migrações pendentes. O advisory lock evita corrida entre duas instâncias. */
export async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)',
    );
    const done = new Set(
      (await client.query<{ version: number }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
    );
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)', [
          m.version,
          m.name,
          Date.now(),
        ]);
        await client.query('COMMIT');
        console.log(`[db] migração ${m.version} aplicada: ${m.name}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}

/** Lê um valor de app_settings ou grava o padrão gerado na primeira vez. */
export async function getOrCreateSetting(key: string, create: () => string): Promise<string> {
  const existing = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', key);
  if (existing) return existing.value;
  await q.run('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', key, create());
  return (await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', key))!.value;
}

export const newId = () => randomBytes(16).toString('hex');
