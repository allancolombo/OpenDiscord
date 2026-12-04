import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { DATABASE_IS_DEV_DEFAULT, DATABASE_POOL_MAX, DATABASE_URL, describeDatabase } from './config.js';
import { MIGRATIONS } from './migrations.js';

// BIGINT (int8) vem como string por padrão. Aqui são timestamps em ms e ids de
// mensagem, que cabem com folga num number do JavaScript.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

// Sem connectionString o driver usa PGHOST, PGUSER, PGPASSWORD, PGDATABASE, PGPORT.
export const pool = new pg.Pool(
  DATABASE_URL
    ? { connectionString: DATABASE_URL, max: DATABASE_POOL_MAX, connectionTimeoutMillis: 10_000 }
    : { max: DATABASE_POOL_MAX, connectionTimeoutMillis: 10_000 },
);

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

/** Erros que não se resolvem esperando: configuração errada. */
const FATAL_CODES: Record<string, string> = {
  '28P01': 'usuário ou senha do Postgres incorretos',
  '28000': 'o Postgres recusou este usuário (pg_hba.conf / permissões)',
  '3D000': 'o banco de dados informado não existe',
  ERR_INVALID_URL: 'DATABASE_URL não é uma URL válida',
};

/**
 * Espera o Postgres ficar disponível antes de subir o app (ele pode estar
 * iniciando junto). Em vez de cair em loop com stack trace, explica o problema.
 */
export async function waitForDatabase() {
  const target = describeDatabase();
  console.log(`[db] conectando ao Postgres em ${target}…`);
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query('SELECT 1');
      console.log(`[db] conectado${attempt > 1 ? ` (após ${attempt} tentativas)` : ''}.`);
      return;
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      const reason = FATAL_CODES[code];
      if (reason) {
        console.error(`[db] ERRO: ${reason} (${code}). Destino: ${target}. Corrija a DATABASE_URL e reinicie.`);
        process.exit(1);
      }
      const delay = Math.min(2000 * attempt, 15_000);
      console.error(
        `[db] sem resposta do Postgres em ${target} (${code || (err as Error).message}). ` +
          `Tentativa ${attempt}; nova tentativa em ${delay / 1000}s.`,
      );
      if (attempt === 1 && (code === 'ENOTFOUND' || code === 'EAI_AGAIN')) {
        console.error('[db] o nome do host não foi encontrado: confira o host na DATABASE_URL e se o Postgres está no ar.');
      }
      if (attempt === 1 && DATABASE_IS_DEV_DEFAULT) {
        console.error(
          '[db] DATABASE_URL não foi definida, então estou usando o padrão de desenvolvimento (localhost:5432).\n' +
            "[db] Dentro de um container, 'localhost' é o próprio container, não o banco. Defina DATABASE_URL, por exemplo:\n" +
            '[db]   docker-compose do projeto:  postgres://opendiscord:SENHA@postgres:5432/opendiscord\n' +
            '[db]   Postgres em outro servidor:  postgres://usuario:senha@IP_OU_HOST:5432/banco',
        );
      }
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

/** Chave do advisory lock das migrações: o mesmo em todas as instâncias. */
const MIGRATION_LOCK = 727001;
/** Quanto uma instância espera outra terminar as migrações antes de desistir. */
const MIGRATION_LOCK_WAIT_MS = 60_000;
/** Quanto uma migração espera uma tabela ocupada antes de desistir (lock_timeout). */
const MIGRATION_TABLE_WAIT_S = 15;
/** Depois de quanto tempo esperando o log já diz quem está segurando. */
const MIGRATION_WARN_AFTER_MS = 5_000;

/** Uma conexão do Postgres, como aparece nos avisos de espera. */
interface Session {
  pid: number;
  application_name: string;
  client_addr: string | null;
  state: string | null;
  open_for: string | null;
  query: string | null;
}

const SESSION_COLUMNS = `a.pid, a.application_name, a.client_addr::text AS client_addr, a.state,
  date_trunc('second', now() - a.xact_start)::text AS open_for, a.query`;

function describeSessions(rows: Session[]): string {
  if (!rows.length) return '  (nenhuma conexão encontrada: ela pode ter acabado de sair)';
  return rows
    .map((r) => {
      const query = (r.query ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
      const open = r.open_for ? ` · transação aberta há ${r.open_for}` : '';
      return `  pid ${r.pid} · ${r.application_name || 'sem nome'} · ${r.client_addr ?? 'local'} · ${r.state ?? '?'}${open} · ${query}`;
    })
    .join('\n');
}

/** Quem está com o lock das migrações agora. */
async function migrationLockHolders(): Promise<Session[]> {
  const { rows } = await pool.query<Session>(
    `SELECT ${SESSION_COLUMNS} FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND l.granted AND l.classid = 0 AND l.objid = $1 AND l.objsubid = 1`,
    [MIGRATION_LOCK],
  );
  return rows;
}

/** Conexões que seguram o que a conexão `pid` está esperando. */
async function blockersOf(pid: number): Promise<Session[]> {
  const { rows } = await pool.query<Session>(
    `SELECT ${SESSION_COLUMNS} FROM pg_stat_activity a WHERE a.pid = ANY(pg_blocking_pids($1))`,
    [pid],
  );
  return rows;
}

/** A migração não conseguiu o que precisava a tempo. Nada foi alterado. */
class MigrationBlocked extends Error {
  constructor(
    message: string,
    readonly holders: Session[],
    /** O que fazer, escrito para quem lê o log do deploy. */
    readonly hint: string,
  ) {
    super(message);
  }
}

/**
 * Pega o lock das migrações sem travar: se outra instância está com ele, espera até
 * MIGRATION_LOCK_WAIT_MS dizendo no log quem é. Antes era pg_advisory_lock, que esperava para
 * sempre; um container morto no meio do caminho deixava a conexão presa no banco.
 */
async function acquireMigrationLock(client: pg.PoolClient) {
  const started = Date.now();
  let warnedAt = 0;
  for (;;) {
    const { rows } = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [MIGRATION_LOCK]);
    if (rows[0]?.ok) return;
    const waited = Date.now() - started;
    if (waited >= MIGRATION_LOCK_WAIT_MS) {
      throw new MigrationBlocked(
        `outra conexão está com o lock das migrações há mais de ${MIGRATION_LOCK_WAIT_MS / 1000}s`,
        await migrationLockHolders().catch(() => []),
        'Se nenhuma outra instância está subindo agora, essa conexão ficou presa (ex.: um container que morreu no meio ' +
          'da migração). Derrube-a com SELECT pg_terminate_backend(<pid>); e suba o app de novo.',
      );
    }
    if (waited >= MIGRATION_WARN_AFTER_MS && Date.now() - warnedAt >= 15_000) {
      warnedAt = Date.now();
      const holders = await migrationLockHolders().catch(() => []);
      console.warn(
        `[db] esperando outra instância terminar as migrações (${Math.round(waited / 1000)}s). Com o lock:\n${describeSessions(holders)}`,
      );
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/**
 * Aplica uma migração. Se uma tabela que ela precisa estiver ocupada (ex.: uma transação esquecida
 * aberta num console), desiste depois de MIGRATION_TABLE_WAIT_S em vez de esperar para sempre, e
 * diz no log quem estava segurando.
 */
async function applyMigration(client: pg.PoolClient, pid: number, m: (typeof MIGRATIONS)[number]) {
  let blockers: Session[] = [];
  let warned = false;
  // Enquanto espera a tabela, esta conexão está ocupada: quem segura é consultado por outra.
  const watch = setInterval(() => {
    void blockersOf(pid)
      .then((rows) => {
        if (!rows.length) return;
        blockers = rows;
        if (warned) return;
        warned = true;
        console.warn(
          `[db] migração ${m.version} esperando uma tabela ocupada (desiste em ${MIGRATION_TABLE_WAIT_S}s). Quem segura:\n${describeSessions(rows)}`,
        );
      })
      .catch(() => {});
  }, MIGRATION_WARN_AFTER_MS);
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL lock_timeout = '${MIGRATION_TABLE_WAIT_S}s'`);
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
    // 55P03 = lock_not_available: o lock_timeout venceu.
    if ((err as { code?: string }).code === '55P03') {
      throw new MigrationBlocked(
        `a migração ${m.version} (${m.name}) esperou ${MIGRATION_TABLE_WAIT_S}s por uma tabela ocupada`,
        blockers,
        'Uma transação esquecida aberta ("idle in transaction", por exemplo num console psql) segura as tabelas até ser ' +
          'fechada. Feche-a, ou derrube a conexão com SELECT pg_terminate_backend(<pid>); e suba o app de novo.',
      );
    }
    throw err;
  } finally {
    clearInterval(watch);
  }
}

async function runMigrations() {
  const client = await pool.connect();
  let locked = false;
  try {
    const pid = (await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await acquireMigrationLock(client);
    locked = true;
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)',
    );
    const done = new Set(
      (await client.query<{ version: number }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
    );
    for (const m of MIGRATIONS) {
      if (!done.has(m.version)) await applyMigration(client, pid, m);
    }
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}

/**
 * Aplica as migrações pendentes. O advisory lock evita corrida entre duas instâncias. Se algo no
 * banco impedir (lock preso, tabela ocupada), o app sai com a explicação em vez de travar calado.
 */
export async function migrate() {
  try {
    await runMigrations();
  } catch (err) {
    if (!(err instanceof MigrationBlocked)) throw err;
    console.error(`[db] ERRO: ${err.message}. Nada foi alterado no banco.`);
    console.error(`[db] Quem está segurando:\n${describeSessions(err.holders)}`);
    console.error(`[db] ${err.hint}`);
    process.exit(1);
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
