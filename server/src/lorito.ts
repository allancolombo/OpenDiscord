/**
 * Lorito 🦜, o bot que vem com todo servidor. O próprio Concord cria o bot (uma aplicação sem dono,
 * marcada `builtin`), coloca ele em todo servidor novo (e, na primeira vez, em todos os que já
 * existiam) e roda o programa dele (bots/lorito) num processo à parte, com um token novo a cada
 * partida: o token nunca fica guardado em lugar nenhum. Quem gerencia o servidor pode expulsar o
 * Lorito; ele só volta se alguém adicionar de novo (menu do servidor › "Adicionar o Lorito").
 * `LORITO=off` desliga tudo isso.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { NO_PASSWORD } from './auth.js';
import { forgetBotTokens, hashToken, makeBotToken, rememberBot } from './bots.js';
import { LORITO_ENABLED, PORT, PUBLIC_URL, SERVER_ROOT } from './config.js';
import { newId, q, tx, type Queries } from './db.js';
import { ensureLoritoAvatar } from './loritoAvatar.js';
import { Perm } from './perm-flags.js';
import * as rt from './realtime.js';
import { isReservedUsername } from './superadmin.js';

export const LORITO_NAME = 'Lorito';
const DESCRIPTION = 'O papagaio do Concord 🦜: brincadeiras, sementes, níveis, boas-vindas e moderação. Digite l!ajuda.';
const COLOR = '#3ecf8e';
/** Marca de que o Lorito já entrou nos servidores que existiam antes dele. */
const BACKFILL_KEY = 'lorito_backfill';

/** O cargo do Lorito: o que os comandos dele precisam (limpar, expulsar, banir, castigo...). */
export const LORITO_PERMISSIONS =
  Perm.VIEW_CHANNEL |
  Perm.SEND_MESSAGES |
  Perm.ADD_REACTIONS |
  Perm.ATTACH_FILES |
  Perm.MANAGE_MESSAGES |
  Perm.KICK_MEMBERS |
  Perm.BAN_MEMBERS |
  Perm.MODERATE_MEMBERS;

let loritoId: string | null = null;

/** Id do usuário-bot do Lorito (null quando desligado). */
export const loritoBotId = () => loritoId;

const findBuiltin = () =>
  q.one<{ id: string; deleted_at: string | null }>(
    'SELECT a.id, u.deleted_at FROM applications a JOIN users u ON u.id = a.id WHERE a.builtin',
  );

async function createLorito(): Promise<string> {
  const id = randomUUID();
  for (let attempt = 0; ; attempt++) {
    // "lorito" pode já ser de alguém: aí ganha um número no fim, como os outros bots.
    const username = attempt === 0 ? 'lorito' : `lorito_${Math.floor(1000 + Math.random() * 9000)}`;
    if (isReservedUsername(username)) continue;
    try {
      await tx(async (t) => {
        await t.run(
          `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_bot)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
          id,
          username,
          LORITO_NAME,
          NO_PASSWORD,
          COLOR,
          Date.now(),
        );
        // O token de verdade é gerado a cada partida (startLorito); este só ocupa o lugar.
        await t.run(
          `INSERT INTO applications (id, owner_id, name, description, token_hash, public, builtin, created_at)
           VALUES ($1, NULL, $2, $3, $4, TRUE, TRUE, $5)`,
          id,
          LORITO_NAME,
          DESCRIPTION,
          hashToken(makeBotToken(id)),
          Date.now(),
        );
      });
      console.log(`[lorito] bot criado: @${username}`);
      return id;
    } catch (err) {
      if ((err as { code?: string }).code !== '23505') throw err;
      // Outra cópia do servidor criou ao mesmo tempo? Usa o dela.
      const other = await findBuiltin();
      if (other) return other.id;
      if (attempt >= 5) throw err;
    }
  }
}

/**
 * Ao subir o servidor: acha (ou cria) o Lorito e, na primeira vez, coloca ele em todos os servidores
 * que já existiam. Depois disso só os servidores novos ganham o Lorito sozinhos.
 */
export async function ensureLorito() {
  if (!LORITO_ENABLED) return;
  const row = await findBuiltin();
  if (row?.deleted_at) {
    console.warn('[lorito] a conta do Lorito foi apagada: ele fica desligado.');
    return;
  }
  loritoId = row?.id ?? (await createLorito());
  rememberBot(loritoId);
  // Sem a foto o Lorito funciona igual: um erro aqui não impede o servidor de subir.
  await ensureLoritoAvatar(loritoId)
    .then((changed) => changed && console.log('[lorito] foto do Lorito atualizada'))
    .catch((err: Error) => console.error(`[lorito] não consegui colocar a foto: ${err.message}`));

  if (await q.one('SELECT 1 FROM app_settings WHERE key = $1', BACKFILL_KEY)) return;
  const servers = await q.all<{ id: string }>('SELECT id FROM servers ORDER BY created_at');
  let added = 0;
  for (const s of servers) {
    if (await tx((t) => addLoritoTx(t, s.id, Date.now()))) added++;
  }
  await q.run('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', BACKFILL_KEY, String(Date.now()));
  if (added) console.log(`[lorito] entrou em ${added} servidor(es) que já existiam`);
}

/**
 * Coloca o Lorito no servidor, dentro da transação `t`, com o cargo dele logo acima do @everyone.
 * Não faz nada se ele já está lá ou foi banido de lá. Devolve se ele entrou.
 * Depois da transação, chame `loritoJoined` para o programa do Lorito ficar sabendo.
 */
export async function addLoritoTx(t: Queries, serverId: string, now: number): Promise<boolean> {
  const id = loritoId;
  if (!id) return false;
  if (await t.one('SELECT 1 FROM bans WHERE server_id = $1 AND user_id = $2', serverId, id)) return false;
  const joined = await t.one(
    'INSERT INTO members (server_id, user_id, joined_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1',
    serverId,
    id,
    now,
  );
  if (!joined) return false;
  const roles = await t.one<{ n: number }>('SELECT COUNT(*)::int AS n FROM roles WHERE server_id = $1', serverId);
  // Servidor no limite de cargos: entra só com o @everyone.
  if ((roles?.n ?? 0) >= 100) return true;
  const roleId = newId();
  await t.run('UPDATE roles SET position = position + 1 WHERE server_id = $1 AND NOT is_default', serverId);
  await t.run(
    `INSERT INTO roles (id, server_id, name, color, position, permissions, hoist, mentionable, is_default, created_at, bot_id)
     VALUES ($1, $2, $3, NULL, 1, $4, FALSE, FALSE, FALSE, $5, $6)`,
    roleId,
    serverId,
    LORITO_NAME,
    LORITO_PERMISSIONS,
    now,
    id,
  );
  await t.run('INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3)', serverId, id, roleId);
  return true;
}

/** O Lorito entrou num servidor (`addLoritoTx`): o programa dele recebe o servidor e se apresenta. */
export function loritoJoined(server: { id: string }) {
  if (!loritoId) return;
  rt.addUserToServerRoom(loritoId, server.id);
  rt.emitToUser(loritoId, 'server:added', server);
}

// --- O programa do Lorito ------------------------------------------------------------

const LORITO_ROOT = path.resolve(SERVER_ROOT, '../bots/lorito');

/** O compilado (produção, Dockerfile) ou o TypeScript (npm run dev). */
function entry(): string[] | null {
  const dist = path.join(LORITO_ROOT, 'dist/index.js');
  const src = path.join(LORITO_ROOT, 'src/index.ts');
  const fromSource = import.meta.url.endsWith('.ts');
  if (!fromSource && existsSync(dist)) return [dist];
  if (existsSync(src)) return ['--import', 'tsx', src];
  if (existsSync(dist)) return [dist];
  return null;
}

/** Variáveis do servidor que o Lorito não precisa ver: banco, segredos, senhas, chaves. */
const PRIVATE_ENV = /DATABASE|^PG|SECRET|PASSWORD|TOKEN|KEY|SMTP|CLIENT_ID|CREDENTIAL|^LORITO_|^OPENDISCORD_/i;

function childEnv(token: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) if (!PRIVATE_ENV.test(key)) env[key] = value;
  return {
    ...env,
    LORITO_EMBUTIDO: '1',
    LORITO_TOKEN: token,
    LORITO_STORAGE: 'servidor',
    // Fala com o servidor por dentro; os links que ele manda usam o endereço público.
    OPENDISCORD_URL: `http://127.0.0.1:${PORT}`,
    OPENDISCORD_PUBLIC_URL: PUBLIC_URL,
    ...(process.env.LORITO_PREFIX?.trim() ? { LORITO_PREFIX: process.env.LORITO_PREFIX.trim() } : {}),
  };
}

let child: ChildProcess | null = null;
let stopping = false;
let restartDelay = 2_000;
let restartTimer: NodeJS.Timeout | null = null;

/** Liga o programa do Lorito (depois de o servidor estar ouvindo). Se ele cair, liga de novo. */
export function startLorito() {
  if (!loritoId || stopping || child) return;
  launch().catch((err: Error) => {
    console.error('[lorito] não consegui ligar o Lorito:', err.message);
    scheduleRestart();
  });
}

async function launch() {
  const id = loritoId!;
  const args = entry();
  if (!args) {
    console.warn('[lorito] programa do Lorito não encontrado (bots/lorito): ele fica nos servidores, mas sem responder.');
    return;
  }
  // Token novo a cada partida: um Lorito que tenha ficado para trás perde o acesso.
  const token = makeBotToken(id);
  await q.run('UPDATE applications SET token_hash = $2 WHERE id = $1', id, hashToken(token));
  forgetBotTokens(id);
  rt.disconnectUser(id);
  if (stopping) return;

  const startedAt = Date.now();
  // stdin fica aberto: quando ele fecha (o servidor parou ou caiu), o Lorito grava os dados e sai.
  const proc = spawn(process.execPath, args, { cwd: LORITO_ROOT, env: childEnv(token), stdio: ['pipe', 'inherit', 'inherit'] });
  child = proc;
  proc.stdin?.on('error', () => {});
  proc.on('error', (err) => console.error('[lorito]', err.message));
  proc.on('exit', (code, signal) => {
    if (child === proc) child = null;
    if (stopping) return;
    // Ficou de pé um bom tempo: volta para a espera curta.
    if (Date.now() - startedAt > 60_000) restartDelay = 2_000;
    console.warn(`[lorito] o processo parou (${signal ?? `código ${code}`}); ligo de novo em ${restartDelay / 1000} s`);
    scheduleRestart();
  });
}

function scheduleRestart() {
  if (stopping || restartTimer) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startLorito();
  }, restartDelay);
  restartTimer.unref();
  restartDelay = Math.min(restartDelay * 2, 60_000);
}

/** O servidor vai parar: o Lorito grava os dados e sai (espera até `ms`). */
export function stopLorito(ms = 2_000): Promise<void> {
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  const proc = child;
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve();
    }, ms);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    proc.stdin?.end();
  });
}
