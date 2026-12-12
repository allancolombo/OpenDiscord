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

/**
 * Números que o master e a branch desenv usaram para migrações diferentes (ver migrations.ts). Um
 * banco que rodou a desenv tem essas versões gravadas com outro nome; nessa faixa, nome diferente
 * quer dizer "ainda não rodou", e a migração roda de novo.
 * - 56 a 63: conector do Claude, Turbo e insígnias (todas podem rodar mais de uma vez).
 * - 64 a 69: na desenv, 64 a 66 foram painel do superadmin, push e modo TV (hoje 67 a 69), enquanto
 *   o master usou 64 a 66 para prazo do Turbo, conquistas da Steam e foto do tema. Num banco da
 *   desenv, 65 e 66 rodam pela primeira vez e 64, 67, 68 e 69 rodam de novo (todas essas aguentam).
 */
const RENUMBERED = { from: 56, to: 69 };
// A prévia local de promoções/cofre usou 75/76 antes de integrar com a desenv.
// Reaplica as migrações oficiais nesses slots; 79/80 adotam as tabelas existentes.
const LOCAL_INTEGRATION_PREVIEW = new Map([[75, 'canal de promoções de jogos'], [76, 'cofre de integrações criptografado']]);

/** Aplica as migrações pendentes. O advisory lock evita corrida entre duas instâncias. */
export async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)',
    );
    const done = new Map(
      (await client.query<{ version: number; name: string }>('SELECT version, name FROM schema_migrations')).rows.map(
        (r) => [r.version, r.name],
      ),
    );
    for (const m of MIGRATIONS) {
      const recorded = done.get(m.version);
      const redo =
        recorded !== undefined && recorded !== m.name &&
        ((m.version >= RENUMBERED.from && m.version <= RENUMBERED.to) || LOCAL_INTEGRATION_PREVIEW.get(m.version) === recorded);
      if (recorded !== undefined && !redo) continue;
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3) ' +
            'ON CONFLICT (version) DO UPDATE SET name = EXCLUDED.name, applied_at = EXCLUDED.applied_at',
          [m.version, m.name, Date.now()],
        );
        await client.query('COMMIT');
        console.log(
          redo
            ? `[db] migração ${m.version} aplicada de novo (estava gravada como "${recorded}"): ${m.name}`
            : `[db] migração ${m.version} aplicada: ${m.name}`,
        );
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
