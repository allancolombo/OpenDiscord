/**
 * Bots que vêm com todo servidor (o Lorito e o Groove). Para cada um, o próprio Concord cria o bot
 * (uma aplicação sem dono, marcada `builtin` e com a chave dele em `builtin_key`), coloca em todo
 * servidor novo (e, na primeira vez, em todos os que já existiam) e roda o programa dele
 * (`bots/<chave>`) num processo à parte, com um token novo a cada partida: o token nunca fica
 * guardado em lugar nenhum. Quem gerencia o servidor pode expulsar o bot; ele só volta se alguém
 * adicionar de novo (menu do servidor › "Adicionar o …").
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { NO_PASSWORD } from './auth.js';
import { ensureBotProfile, type BotProfileSpec } from './botProfile.js';
import { forgetBotTokens, hashToken, makeBotToken, rememberBot } from './bots.js';
import { SERVER_ROOT } from './config.js';
import { newId, q, tx, type Queries } from './db.js';
import * as rt from './realtime.js';
import { isReservedUsername } from './superadmin.js';
import { allowBuiltinBot } from './turbo.js';

export interface BuiltinBotSpec {
  /** `builtin_key` no banco e o nome da pasta em bots/ */
  key: string;
  name: string;
  /** nome de usuário preferido (se for de alguém, ganha um número no fim) */
  username: string;
  description: string;
  color: string;
  /** o cargo do bot em cada servidor */
  permissions: number;
  enabled: boolean;
  /** foto, banner, fundo e estilo do perfil, desenhados em botArt/; aumente a versão para trocar */
  profile: BotProfileSpec;
  /** variáveis do programa, além das do servidor que não são segredo */
  env(token: string): Record<string, string>;
  /** variáveis do servidor que o programa não deve herdar (além dos segredos) */
  hideEnv?: RegExp;
  /** motivo para não ligar o programa (ex.: falta uma dependência); null para ligar */
  cannotStart?(): string | null;
}

/** Variáveis do servidor que nenhum bot precisa ver: banco, segredos, senhas, chaves. */
const PRIVATE_ENV = /DATABASE|^PG|SECRET|PASSWORD|TOKEN|KEY|SMTP|CLIENT_ID|CREDENTIAL|^OPENDISCORD_/i;

export class BuiltinBot {
  readonly spec: BuiltinBotSpec;
  private id: string | null = null;
  private child: ChildProcess | null = null;
  private stopping = false;
  private restartDelay = 2_000;
  private restartTimer: NodeJS.Timeout | null = null;
  private readonly tag: string;
  private readonly root: string;

  constructor(spec: BuiltinBotSpec) {
    this.spec = spec;
    this.tag = `[${spec.key}]`;
    this.root = path.resolve(SERVER_ROOT, '../bots', spec.key);
  }

  /** Id do usuário-bot (null quando desligado ou ainda não criado). */
  get botId(): string | null {
    return this.id;
  }

  private find() {
    return q.one<{ id: string; deleted_at: string | null }>(
      'SELECT a.id, u.deleted_at FROM applications a JOIN users u ON u.id = a.id WHERE a.builtin_key = $1',
      this.spec.key,
    );
  }

  private async create(): Promise<string> {
    const { spec } = this;
    const id = randomUUID();
    for (let attempt = 0; ; attempt++) {
      // O nome pode já ser de alguém: aí ganha um número no fim, como os outros bots.
      const username = attempt === 0 ? spec.username : `${spec.username}_${Math.floor(1000 + Math.random() * 9000)}`;
      if (isReservedUsername(username)) continue;
      try {
        await tx(async (t) => {
          await t.run(
            `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_bot)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)`,
            id,
            username,
            spec.name,
            NO_PASSWORD,
            spec.color,
            Date.now(),
          );
          // O token de verdade é gerado a cada partida (start); este só ocupa o lugar.
          await t.run(
            `INSERT INTO applications (id, owner_id, name, description, token_hash, public, builtin, builtin_key, created_at)
             VALUES ($1, NULL, $2, $3, $4, TRUE, TRUE, $5, $6)`,
            id,
            spec.name,
            spec.description,
            hashToken(makeBotToken(id)),
            spec.key,
            Date.now(),
          );
        });
        console.log(`${this.tag} bot criado: @${username}`);
        return id;
      } catch (err) {
        if ((err as { code?: string }).code !== '23505') throw err;
        // Outra cópia do servidor criou ao mesmo tempo? Usa o dela.
        const other = await this.find();
        if (other) return other.id;
        if (attempt >= 5) throw err;
      }
    }
  }

  /**
   * Ao subir o servidor: acha (ou cria) o bot, põe a foto e, na primeira vez, coloca ele em todos
   * os servidores que já existiam. Depois disso só os servidores novos ganham o bot sozinhos.
   */
  async ensure() {
    if (!this.spec.enabled) return;
    const row = await this.find();
    if (row?.deleted_at) {
      console.warn(`${this.tag} a conta do ${this.spec.name} foi apagada: ele fica desligado.`);
      return;
    }
    const id = row?.id ?? (await this.create());
    this.id = id;
    rememberBot(id);
    allowBuiltinBot(id);
    // Sem o perfil o bot funciona igual: um erro aqui não impede o servidor de subir.
    await ensureBotProfile(id, this.spec.key, this.spec.profile, this.spec.color)
      .then((changed) => changed && console.log(`${this.tag} perfil do ${this.spec.name} atualizado (foto, banner e fundo)`))
      .catch((err: Error) => console.error(`${this.tag} não consegui colocar o perfil: ${err.message}`));

    const backfillKey = `${this.spec.key}_backfill`;
    if (await q.one('SELECT 1 FROM app_settings WHERE key = $1', backfillKey)) return;
    const servers = await q.all<{ id: string }>('SELECT id FROM servers ORDER BY created_at');
    let added = 0;
    for (const s of servers) {
      if (await tx((t) => this.addTx(t, s.id, Date.now()))) added++;
    }
    await q.run('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', backfillKey, String(Date.now()));
    if (added) console.log(`${this.tag} entrou em ${added} servidor(es) que já existiam`);
  }

  /**
   * Coloca o bot no servidor, dentro da transação `t`, com o cargo dele logo acima do @everyone.
   * Não faz nada se ele já está lá ou foi banido de lá. Devolve se ele entrou.
   * Depois da transação, chame `joined` para o programa do bot ficar sabendo.
   */
  async addTx(t: Queries, serverId: string, now: number): Promise<boolean> {
    const id = this.id;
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
      this.spec.name,
      this.spec.permissions,
      now,
      id,
    );
    await t.run('INSERT INTO member_roles (server_id, user_id, role_id) VALUES ($1, $2, $3)', serverId, id, roleId);
    return true;
  }

  /** O bot entrou num servidor (`addTx`): o programa dele recebe o servidor. */
  joined(server: { id: string }) {
    if (!this.id) return;
    rt.addUserToServerRoom(this.id, server.id);
    rt.emitToUser(this.id, 'server:added', server);
  }

  // --- O programa do bot --------------------------------------------------------------

  /** O compilado (produção, Dockerfile) ou o TypeScript (npm run dev). */
  private entry(): string[] | null {
    const dist = path.join(this.root, 'dist/index.js');
    const src = path.join(this.root, 'src/index.ts');
    const fromSource = import.meta.url.endsWith('.ts');
    if (!fromSource && existsSync(dist)) return [dist];
    if (existsSync(src)) return ['--import', 'tsx', src];
    if (existsSync(dist)) return [dist];
    return null;
  }

  private childEnv(token: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (PRIVATE_ENV.test(key) || this.spec.hideEnv?.test(key)) continue;
      env[key] = value;
    }
    return { ...env, ...this.spec.env(token) };
  }

  /** Liga o programa do bot (depois de o servidor estar ouvindo). Se ele cair, liga de novo. */
  start() {
    if (!this.id || this.stopping || this.child) return;
    this.launch().catch((err: Error) => {
      console.error(`${this.tag} não consegui ligar o ${this.spec.name}:`, err.message);
      this.scheduleRestart();
    });
  }

  private async launch() {
    const id = this.id!;
    const args = this.entry();
    if (!args) {
      console.warn(`${this.tag} programa não encontrado (bots/${this.spec.key}): o ${this.spec.name} fica nos servidores, mas sem responder.`);
      return;
    }
    const why = this.spec.cannotStart?.() ?? null;
    if (why) {
      console.warn(`${this.tag} ${why}: o ${this.spec.name} fica nos servidores, mas sem responder.`);
      return;
    }
    // Token novo a cada partida: um programa que tenha ficado para trás perde o acesso.
    const token = makeBotToken(id);
    await q.run('UPDATE applications SET token_hash = $2 WHERE id = $1', id, hashToken(token));
    forgetBotTokens(id);
    rt.disconnectUser(id);
    if (this.stopping) return;

    const startedAt = Date.now();
    // stdin fica aberto: quando ele fecha (o servidor parou ou caiu), o bot grava os dados e sai.
    const proc = spawn(process.execPath, args, { cwd: this.root, env: this.childEnv(token), stdio: ['pipe', 'inherit', 'inherit'] });
    this.child = proc;
    proc.stdin?.on('error', () => {});
    proc.on('error', (err) => console.error(this.tag, err.message));
    proc.on('exit', (code, signal) => {
      if (this.child === proc) this.child = null;
      if (this.stopping) return;
      // Ficou de pé um bom tempo: volta para a espera curta.
      if (Date.now() - startedAt > 60_000) this.restartDelay = 2_000;
      console.warn(`${this.tag} o processo parou (${signal ?? `código ${code}`}); ligo de novo em ${this.restartDelay / 1000} s`);
      this.scheduleRestart();
    });
  }

  private scheduleRestart() {
    if (this.stopping || this.restartTimer) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start();
    }, this.restartDelay);
    this.restartTimer.unref();
    this.restartDelay = Math.min(this.restartDelay * 2, 60_000);
  }

  /** O servidor vai parar: o bot grava os dados e sai (espera até `ms`). */
  stop(ms = 2_000): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    const proc = this.child;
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
}
