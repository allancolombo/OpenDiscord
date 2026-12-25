/**
 * Turbo: o plano pago do Concord (a assinatura ainda não abriu). Por enquanto só a administração
 * (superadmin) dá e tira, pelo painel ou pelo conector do Claude, fora os presentes (natalTurbo.ts). Quem tem Turbo usa os itens de
 * personalização de nível "turbo"; os outros veem esses itens bloqueados. Superadmin usa tudo.
 * Quem tem Turbo também entra na chamada com som: o espirro do turbo, ou um som próprio de até 2 s.
 */
import { q, tx, type Queries } from './db.js';
import { HttpError } from './http.js';
import { deleteMedia, storeAudio } from './media.js';
import * as rt from './realtime.js';
import { mediaUrl } from './repo.js';
import { isSuperadmin } from './superadmin.js';

export const TIERS = ['normal', 'turbo', 'superadmin'] as const;
export type Tier = (typeof TIERS)[number];

/** Quem tem Turbo, desde quando e até quando (em memória: o perfil confere a cada leitura). */
let members = new Map<string, { since: number; until: number | null }>();

const DAY = 86_400_000;
/** Prazo máximo ao dar o Turbo por dias (sem prazo também vale). */
export const MAX_TURBO_DAYS = 3650;

/** Tem Turbo agora (o prazo vencido já não vale, mesmo antes do laço tirar). */
export function hasTurbo(userId: string): boolean {
  const m = members.get(userId);
  return !!m && (m.until === null || m.until > Date.now());
}
/** Desde quando tem (a insígnia Turbo mostra essa data). */
export const turboSince = (userId: string) => members.get(userId)?.since ?? null;
export const turboCount = () => members.size;

/** Som de entrada próprio de cada pessoa (id da mídia); sem entrada = o espirro padrão. */
let sounds = new Map<string, string>();

export async function loadTurbo() {
  const rows = await q.all<{ user_id: string; granted_at: number; expires_at: number | null }>('SELECT user_id, granted_at, expires_at FROM turbo_members');
  members = new Map(rows.map((r) => [r.user_id, { since: Number(r.granted_at), until: r.expires_at === null ? null : Number(r.expires_at) }]));
  const own = await q.all<{ id: string; media: string }>('SELECT id, turbo_sound_media_id AS media FROM users WHERE turbo_sound_media_id IS NOT NULL');
  sounds = new Map(own.map((r) => [r.id, r.media]));
}

/** Endereço do som de entrada próprio da pessoa (null: toca o espirro padrão do app). */
export const turboSound = (userId: string) => mediaUrl(sounds.get(userId) ?? null);

/**
 * Bots que vêm com o Concord (Lorito, Groove): o perfil deles usa os itens do Turbo (foto do tema,
 * efeitos), sem ganhar o selo nem a borda. Marcados ao subir (builtinBots.ts).
 */
const builtinBots = new Set<string>();
export const allowBuiltinBot = (userId: string) => void builtinBots.add(userId);

/** A pessoa pode usar um item deste nível? */
export function canUseTier(tier: Tier, userId: string): boolean {
  if (tier === 'normal') return true;
  if (isSuperadmin(userId)) return true;
  return tier === 'turbo' && (hasTurbo(userId) || builtinBots.has(userId));
}

export interface TurboStatus {
  active: boolean;
  /** superadmin usa os itens de todos os níveis */
  superadmin: boolean;
  since: number | null;
  /** até quando vale (null: sem prazo) */
  until: number | null;
  grantedBy: string | null;
  note: string | null;
  /** som de entrada próprio (null: o espirro padrão); guardado mesmo sem Turbo */
  sound: string | null;
}

export async function turboStatus(userId: string): Promise<TurboStatus> {
  const found = await q.one<{ granted_at: number; expires_at: number | null; note: string | null; by: string | null }>(
    `SELECT t.granted_at, t.expires_at, t.note, u.display_name AS by FROM turbo_members t LEFT JOIN users u ON u.id = t.granted_by WHERE t.user_id = $1`,
    userId,
  );
  // Vencido e ainda não tirado pelo laço: já conta como sem Turbo.
  const row = found && (found.expires_at === null || Number(found.expires_at) > Date.now()) ? found : undefined;
  return {
    active: !!row,
    superadmin: isSuperadmin(userId),
    since: row ? Number(row.granted_at) : null,
    until: row?.expires_at == null ? null : Number(row.expires_at),
    grantedBy: row?.by ?? null,
    note: row?.note ?? null,
    sound: turboSound(userId),
  };
}

export interface TurboMember {
  userId: string;
  username: string;
  displayName: string;
  grantedAt: number;
  /** até quando vale (null: sem prazo) */
  expiresAt: number | null;
  grantedBy: string | null;
  note: string | null;
}

export async function listTurbo(): Promise<TurboMember[]> {
  const rows = await q.all<{ user_id: string; username: string; display_name: string; granted_at: number; expires_at: number | null; by: string | null; note: string | null }>(
    `SELECT t.user_id, u.username, u.display_name, t.granted_at, t.expires_at, g.display_name AS by, t.note
       FROM turbo_members t JOIN users u ON u.id = t.user_id LEFT JOIN users g ON g.id = t.granted_by
      ORDER BY t.granted_at DESC`,
  );
  return rows.map((r) => ({
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    grantedAt: Number(r.granted_at),
    expiresAt: r.expires_at === null ? null : Number(r.expires_at),
    grantedBy: r.by,
    note: r.note,
  }));
}

/** Nome de usuário (com ou sem @) ou id → a pessoa. */
export async function findPerson(who: string) {
  const name = who.trim().replace(/^@/, '');
  const user = await q.one<{ id: string; username: string; display_name: string; is_bot: boolean }>(
    'SELECT id, username, display_name, is_bot FROM users WHERE (id = $1 OR lower(username) = lower($1)) AND deleted_at IS NULL',
    name,
  );
  if (!user) throw new HttpError(404, `Pessoa "${who}" não encontrada.`);
  return user;
}

/**
 * Dá o Turbo por `days` dias (null: sem prazo). Para quem já tem, troca o recado e o prazo (contado
 * a partir de agora). Devolve se é novo.
 */
export async function grantTurbo(userId: string, by: string, note: string | null, days: number | null = null): Promise<boolean> {
  const user = await q.one<{ is_bot: boolean }>('SELECT is_bot FROM users WHERE id = $1 AND deleted_at IS NULL', userId);
  if (!user) throw new HttpError(404, 'Pessoa não encontrada.');
  if (user.is_bot) throw new HttpError(400, 'Bots não recebem Turbo.');
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > MAX_TURBO_DAYS)) {
    throw new HttpError(400, `O prazo vai de 1 a ${MAX_TURBO_DAYS} dias.`);
  }
  const isNew = !hasTurbo(userId);
  const now = Date.now();
  const until = days === null ? null : now + days * DAY;
  // Vencido e ainda não tirado pelo laço: conta como novo (o "desde" recomeça).
  const row = await q.one<{ granted_at: number }>(
    `INSERT INTO turbo_members (user_id, granted_by, note, granted_at, expires_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id) DO UPDATE SET note = $3, expires_at = $5,
       granted_at = CASE WHEN turbo_members.expires_at IS NOT NULL AND turbo_members.expires_at <= $4 THEN $4 ELSE turbo_members.granted_at END
     RETURNING granted_at`,
    userId,
    by,
    note,
    now,
    until,
  );
  members.set(userId, { since: Number(row?.granted_at ?? now), until });
  rt.emitToUser(userId, 'turbo:changed', await turboStatus(userId));
  // A insígnia Turbo aparece no perfil enquanto o Turbo durar: avisa como insígnia nova.
  if (isNew) rt.emitToUser(userId, 'badge:unlocked', { badge: 'turbo', tier: 1 });
  return isNew;
}

/**
 * Soma `days` dias ao Turbo da pessoa: quem não tem começa agora, quem tem prazo ganha dias no fim dele e
 * quem não tem prazo fica como está. `claim` roda na mesma transação e devolve false para desistir (já
 * ganhou). Devolve null se desistiu.
 */
export async function addTurboDays(
  userId: string,
  days: number,
  note: string,
  claim: (t: Queries) => Promise<boolean>,
): Promise<{ isNew: boolean; until: number | null } | null> {
  const now = Date.now();
  const isNew = !hasTurbo(userId);
  const row = await tx(async (t) => {
    if (!(await claim(t))) return null;
    return t.one<{ granted_at: number; expires_at: number | null }>(
      `INSERT INTO turbo_members AS m (user_id, granted_by, note, granted_at, expires_at)
       VALUES ($1, NULL, $2, $3::bigint, $3::bigint + $4::bigint)
       ON CONFLICT (user_id) DO UPDATE SET
         expires_at = CASE WHEN m.expires_at IS NULL THEN NULL ELSE GREATEST(m.expires_at, $3::bigint) + $4::bigint END,
         note = CASE WHEN m.expires_at <= $3::bigint THEN $2 ELSE m.note END,
         granted_at = CASE WHEN m.expires_at <= $3::bigint THEN $3::bigint ELSE m.granted_at END
       RETURNING granted_at, expires_at`,
      userId, note, now, days * DAY,
    );
  });
  if (!row) return null;
  const until = row.expires_at === null ? null : Number(row.expires_at);
  members.set(userId, { since: Number(row.granted_at), until });
  // Sem o aviso da insígnia Turbo: quem soma dias já mostra a própria janela, e um taparia o outro.
  rt.emitToUser(userId, 'turbo:changed', await turboStatus(userId));
  return { isNew, until };
}

/** Tira o Turbo. O que ela usava de nível turbo sai do perfil (volta ao padrão). */
export async function revokeTurbo(userId: string, clearStyle: (userId: string) => Promise<void>): Promise<boolean> {
  const removed = (await q.run('DELETE FROM turbo_members WHERE user_id = $1', userId)) > 0;
  members.delete(userId);
  if (removed) {
    await clearStyle(userId);
    rt.emitToUser(userId, 'turbo:changed', await turboStatus(userId));
  }
  return removed;
}

/** Tira o Turbo de quem passou do prazo (o banco manda: vale também para prazo mudado à mão). */
export async function expireTurbo(clearStyle: (userId: string) => Promise<void>) {
  const rows = await q.all<{ user_id: string }>('SELECT user_id FROM turbo_members WHERE expires_at IS NOT NULL AND expires_at <= $1', Date.now());
  for (const r of rows) {
    await revokeTurbo(r.user_id, clearStyle);
    console.log(`[turbo] prazo vencido: ${r.user_id}`);
  }
}

/** Confere os prazos agora e a cada minuto. */
export function startTurbo(clearStyle: (userId: string) => Promise<void>) {
  const tick = () => void expireTurbo(clearStyle).catch((err) => console.error('[turbo] prazo', err));
  tick();
  setInterval(tick, 60_000).unref();
}

// --- Som de entrada na chamada ---------------------------------------------------------

export const MAX_TURBO_SOUND_MS = 2000;
/** WAV de 2 s: mono 24 kHz (o recorte do app) dá ~96 KB; estéreo 48 kHz, ~384 KB. */
export const MAX_TURBO_SOUND_BYTES = 512 * 1024;

/**
 * Duração (ms) de um WAV PCM, lida do cabeçalho (o app recorta e manda sempre WAV, então aqui o
 * limite de 2 s é conferido de verdade). null = não é um WAV PCM que dê para medir.
 */
export function wavDurationMs(buf: Buffer): number | null {
  if (buf.length < 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return null;
  let byteRate = 0;
  let pcm = false;
  for (let at = 12; at + 8 <= buf.length; ) {
    const id = buf.toString('latin1', at, at + 4);
    const size = buf.readUInt32LE(at + 4);
    if (id === 'fmt ' && size >= 16 && at + 24 <= buf.length) {
      const format = buf.readUInt16LE(at + 8);
      const channels = buf.readUInt16LE(at + 10);
      const rate = buf.readUInt32LE(at + 12);
      const bits = buf.readUInt16LE(at + 22);
      pcm = (format === 1 || format === 0xfffe) && channels >= 1 && channels <= 2 && rate >= 8000 && rate <= 48000 && (bits === 8 || bits === 16);
      byteRate = rate * channels * (bits / 8);
    } else if (id === 'data') {
      if (!pcm || !byteRate) return null;
      // Tamanho de dados maior que o arquivo (cabeçalho mentindo ou "tamanho desconhecido"): conta o que veio.
      return (Math.min(size, buf.length - at - 8) / byteRate) * 1000;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** Troca o som de entrada da pessoa (precisa ter Turbo). Devolve o status novo. */
export async function setTurboSound(userId: string, body: unknown): Promise<TurboStatus> {
  if (!hasTurbo(userId)) throw new HttpError(403, 'O som de entrada na chamada é do Turbo.');
  if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'Envie o som.');
  const ms = wavDurationMs(body);
  if (ms === null) throw new HttpError(400, 'Envie o som em WAV (o app converte sozinho).');
  if (ms < 100) throw new HttpError(400, 'Som curto demais.');
  // Folga de 50 ms para o arredondamento do recorte.
  if (ms > MAX_TURBO_SOUND_MS + 50) throw new HttpError(400, `O som de entrada pode ter até ${MAX_TURBO_SOUND_MS / 1000} segundos.`);
  const old = sounds.get(userId) ?? null;
  const id = await tx(async (t) => {
    const media = await storeAudio(t, body, userId);
    await t.run('UPDATE users SET turbo_sound_media_id = $2 WHERE id = $1', userId, media);
    await deleteMedia(t, old);
    return media;
  });
  sounds.set(userId, id);
  const status = await turboStatus(userId);
  rt.emitToUser(userId, 'turbo:changed', status);
  return status;
}

/** Volta ao espirro padrão (apaga o som próprio). Vale com ou sem Turbo. */
export async function clearTurboSound(userId: string): Promise<TurboStatus> {
  const old = sounds.get(userId) ?? null;
  if (old) {
    await tx(async (t) => {
      await t.run('UPDATE users SET turbo_sound_media_id = NULL WHERE id = $1', userId);
      await deleteMedia(t, old);
    });
    sounds.delete(userId);
  }
  const status = await turboStatus(userId);
  if (old) rt.emitToUser(userId, 'turbo:changed', status);
  return status;
}
