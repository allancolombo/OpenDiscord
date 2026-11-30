/**
 * MD6: filtro automático. Regras por servidor que olham cada mensagem antes de publicar:
 * palavras proibidas (com curinga *), excesso de menções, links e a mesma mensagem
 * repetida em pouco tempo. Ações: bloquear, avisar num canal da moderação e pôr de castigo.
 * Exceções por cargo e por canal (ou categoria). Dono, administradores e quem gerencia
 * o servidor nunca são filtrados.
 */
import { Router } from 'express';
import { z } from 'zod';
import { newId, q } from '../db.js';
import { currentUserId, HttpError, param, parse } from '../http.js';
import { has, Perm, requirePerm, type Access } from '../permissions.js';
import * as rt from '../realtime.js';
import { audit, diff, memberTarget } from '../audit.js';
import { getMessage, insertSystemMessage, memberRoleIds, type ChannelRow } from '../repo.js';

export const automodRouter = Router();

export const MAX_RULES = 10;
export type RuleKind = 'keyword' | 'mentions' | 'links' | 'spam';

interface RuleRow {
  id: string;
  server_id: string;
  name: string;
  kind: RuleKind;
  enabled: boolean;
  config: RuleConfig;
  block: boolean;
  alert_channel_id: string | null;
  timeout_seconds: number;
  exempt_roles: string[];
  exempt_channels: string[];
  created_at: string;
}

interface RuleConfig {
  words?: string[];
  allow?: string[];
  limit?: number;
  allowDomains?: string[];
  count?: number;
  seconds?: number;
}

const toRule = (r: RuleRow) => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  enabled: r.enabled,
  config: r.config,
  block: r.block,
  alertChannelId: r.alert_channel_id,
  timeoutSeconds: r.timeout_seconds,
  exemptRoles: r.exempt_roles,
  exemptChannels: r.exempt_channels,
  createdAt: Number(r.created_at),
});

const word = z.string().trim().min(1).max(60);
const configSchema = z.object({
  words: z.array(word).max(200, 'Até 200 palavras por regra.').optional(),
  allow: z.array(word).max(100, 'Até 100 exceções por regra.').optional(),
  limit: z.number().int().min(1).max(50).optional(),
  allowDomains: z
    .array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Domínio inválido').max(100))
    .max(50)
    .optional(),
  count: z.number().int().min(2).max(20).optional(),
  seconds: z.number().int().min(5).max(3600).optional(),
});

const ruleSchema = z.object({
  name: z.string().trim().min(1, 'Dê um nome à regra.').max(60, 'Nome longo demais (máx. 60).'),
  kind: z.enum(['keyword', 'mentions', 'links', 'spam']),
  enabled: z.boolean().default(true),
  config: configSchema.default({}),
  block: z.boolean().default(true),
  alertChannelId: z.string().max(64).nullable().default(null),
  timeoutSeconds: z.number().int().min(0).max(7 * 24 * 3600).default(0),
  exemptRoles: z.array(z.string().max(64)).max(50).default([]),
  exemptChannels: z.array(z.string().max(64)).max(100).default([]),
});
type RuleInput = z.output<typeof ruleSchema>;

async function validate(serverId: string, body: RuleInput) {
  const c = body.config;
  if (body.kind === 'keyword' && !c.words?.length) throw new HttpError(400, 'Informe ao menos uma palavra.');
  if (body.kind === 'mentions' && !c.limit) throw new HttpError(400, 'Informe o limite de menções.');
  if (body.kind === 'spam' && (!c.count || !c.seconds)) throw new HttpError(400, 'Informe quantas repetições e em quanto tempo.');
  if (!body.block && !body.alertChannelId && !body.timeoutSeconds) {
    throw new HttpError(400, 'Escolha ao menos uma ação: bloquear, avisar num canal ou castigo.');
  }
  if (body.alertChannelId) {
    const ch = await q.one("SELECT 1 FROM channels WHERE id = $1 AND server_id = $2 AND type = 'text'", body.alertChannelId, serverId);
    if (!ch) throw new HttpError(400, 'Canal de aviso inválido.');
  }
  // Só guarda o que vale para o tipo da regra.
  const keep: Record<RuleKind, (keyof RuleConfig)[]> = {
    keyword: ['words', 'allow'],
    mentions: ['limit'],
    links: ['allowDomains'],
    spam: ['count', 'seconds'],
  };
  return Object.fromEntries(keep[body.kind].filter((k) => c[k] !== undefined).map((k) => [k, c[k]])) as RuleConfig;
}

async function listRules(serverId: string) {
  return q.all<RuleRow>('SELECT * FROM automod_rules WHERE server_id = $1 ORDER BY created_at', serverId);
}

automodRouter.get('/servers/:id/automod', async (req, res) => {
  const serverId = param(req, 'id');
  await requirePerm(serverId, currentUserId(req), Perm.MANAGE_SERVER, 'ver o filtro automático');
  res.json((await listRules(serverId)).map(toRule));
});

automodRouter.post('/servers/:id/automod', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'mudar o filtro automático');
  const body = parse(ruleSchema, req.body);
  const config = await validate(serverId, body);
  const count = await q.one<{ n: string }>('SELECT count(*) AS n FROM automod_rules WHERE server_id = $1', serverId);
  if (Number(count?.n ?? 0) >= MAX_RULES) throw new HttpError(400, `Cada servidor pode ter até ${MAX_RULES} regras.`);
  const id = newId();
  await q.run(
    `INSERT INTO automod_rules (id, server_id, name, kind, enabled, config, block, alert_channel_id, timeout_seconds,
                                exempt_roles, exempt_channels, created_by, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    id,
    serverId,
    body.name,
    body.kind,
    body.enabled,
    JSON.stringify(config),
    body.block,
    body.alertChannelId,
    body.timeoutSeconds,
    body.exemptRoles,
    body.exemptChannels,
    me,
    Date.now(),
  );
  invalidate(serverId);
  await audit(serverId, me, 'automod.create', { type: 'rule', id, name: body.name }, [{ key: 'kind', new: body.kind }]);
  const row = (await q.one<RuleRow>('SELECT * FROM automod_rules WHERE id = $1', id))!;
  res.status(201).json(toRule(row));
});

async function requireRule(serverId: string, ruleId: string) {
  const row = await q.one<RuleRow>('SELECT * FROM automod_rules WHERE id = $1 AND server_id = $2', ruleId, serverId);
  if (!row) throw new HttpError(404, 'Regra não encontrada');
  return row;
}

automodRouter.put('/servers/:id/automod/:ruleId', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'mudar o filtro automático');
  const old = await requireRule(serverId, param(req, 'ruleId'));
  const body = parse(ruleSchema, req.body);
  const config = await validate(serverId, body);
  await q.run(
    `UPDATE automod_rules SET name = $2, kind = $3, enabled = $4, config = $5, block = $6, alert_channel_id = $7,
            timeout_seconds = $8, exempt_roles = $9, exempt_channels = $10 WHERE id = $1`,
    old.id,
    body.name,
    body.kind,
    body.enabled,
    JSON.stringify(config),
    body.block,
    body.alertChannelId,
    body.timeoutSeconds,
    body.exemptRoles,
    body.exemptChannels,
  );
  invalidate(serverId);
  const row = (await q.one<RuleRow>('SELECT * FROM automod_rules WHERE id = $1', old.id))!;
  const changes = diff(
    { name: old.name, enabled: old.enabled, block: old.block, timeoutSeconds: old.timeout_seconds },
    { name: row.name, enabled: row.enabled, block: row.block, timeoutSeconds: row.timeout_seconds },
  );
  if (JSON.stringify(old.config) !== JSON.stringify(row.config)) changes.push({ key: 'config' });
  await audit(serverId, me, 'automod.update', { type: 'rule', id: row.id, name: row.name }, changes);
  res.json(toRule(row));
});

automodRouter.delete('/servers/:id/automod/:ruleId', async (req, res) => {
  const serverId = param(req, 'id');
  const me = currentUserId(req);
  await requirePerm(serverId, me, Perm.MANAGE_SERVER, 'mudar o filtro automático');
  const old = await requireRule(serverId, param(req, 'ruleId'));
  await q.run('DELETE FROM automod_rules WHERE id = $1', old.id);
  invalidate(serverId);
  await audit(serverId, me, 'automod.delete', { type: 'rule', id: old.id, name: old.name });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Verificação das mensagens
// ---------------------------------------------------------------------------

/** Regras ativas por servidor, guardadas por pouco tempo (cada mensagem consulta). */
const cache = new Map<string, { at: number; rules: RuleRow[] }>();
function invalidate(serverId: string) {
  cache.delete(serverId);
}
async function activeRules(serverId: string) {
  const hit = cache.get(serverId);
  if (hit && Date.now() - hit.at < 30_000) return hit.rules;
  const rules = (await listRules(serverId)).filter((r) => r.enabled);
  cache.set(serverId, { at: Date.now(), rules });
  return rules;
}

/** Minúsculas e sem acentos, para "Pálavra" bater com "palavra". */
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Palavra com curinga: "spam" (palavra inteira), "spam*" (começa), "*spam" (termina), "*spam*" (contém). */
function wordPattern(w: string): string {
  const f = fold(w.trim());
  const start = f.startsWith('*');
  const end = f.endsWith('*');
  const core = escape(f.replace(/^\*+|\*+$/g, ''));
  if (!core) return '(?!)';
  return `${start ? '' : '(?<![\\p{L}\\p{N}])'}${core}${end ? '' : '(?![\\p{L}\\p{N}])'}`;
}

function matchKeyword(content: string, c: RuleConfig): string | null {
  let text = fold(content);
  for (const a of c.allow ?? []) text = text.replace(new RegExp(wordPattern(a), 'gu'), ' ');
  for (const w of c.words ?? []) {
    const m = new RegExp(wordPattern(w), 'u').exec(text);
    if (m) return `palavra proibida "${w}"`;
  }
  return null;
}

function countMentions(content: string): number {
  const users = new Set([...content.matchAll(/<@!?([0-9a-zA-Z-]{1,64})>/g)].map((m) => m[1]));
  const roles = new Set([...content.matchAll(/<@&([0-9a-zA-Z-]{1,64})>/g)].map((m) => m[1]));
  const everyone = /(^|\s)@(everyone|here)\b/.test(content) ? 1 : 0;
  return users.size + roles.size + everyone;
}

const URL_RE = /\b(?:https?:\/\/|www\.)([^\s/?#<>]+)/gi;
function matchLinks(content: string, c: RuleConfig): string | null {
  for (const m of content.matchAll(URL_RE)) {
    const host = (m[1] ?? '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
    const allowed = (c.allowDomains ?? []).some((d) => host === d || host.endsWith('.' + d));
    if (!allowed) return `link para ${host}`;
  }
  return null;
}

/** Mensagens recentes de cada pessoa por servidor (para spam repetido). */
const recent = new Map<string, { text: string; at: number }[]>();
function matchSpam(serverId: string, userId: string, content: string, c: RuleConfig, record: boolean): string | null {
  const text = fold(content).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const key = `${serverId}:${userId}`;
  const windowMs = (c.seconds ?? 30) * 1000;
  const now = Date.now();
  const list = (recent.get(key) ?? []).filter((x) => now - x.at < Math.max(windowMs, 3600_000));
  const same = list.filter((x) => x.text === text && now - x.at < windowMs).length + 1;
  if (record) {
    list.push({ text, at: now });
    recent.set(key, list.slice(-50));
  }
  return same >= (c.count ?? 3) ? `a mesma mensagem ${same} vezes em ${c.seconds} s` : null;
}

export interface AutomodHit {
  rule: RuleRow;
  reason: string;
}

/**
 * Confere a mensagem contra as regras do servidor. Bloqueio: lança 400 (depois de avisar
 * e aplicar o castigo). Sem bloqueio: avisa e deixa publicar.
 * `edit` = edição de mensagem (não conta para spam repetido).
 */
export async function checkAutomod(channel: ChannelRow, access: Access, userId: string, content: string, edit = false) {
  const serverId = channel.server_id;
  if (!serverId || !content) return;
  if (access.isOwner || has(access, Perm.ADMINISTRATOR) || has(access, Perm.MANAGE_SERVER)) return;
  const rules = await activeRules(serverId);
  if (!rules.length) return;
  let roles: string[] | null = null;
  const hits: AutomodHit[] = [];
  for (const rule of rules) {
    if (rule.exempt_channels.includes(channel.id) || (channel.parent_id && rule.exempt_channels.includes(channel.parent_id))) continue;
    if (rule.exempt_roles.length) {
      roles ??= await memberRoleIds(serverId, userId);
      if (rule.exempt_roles.some((r) => roles!.includes(r))) continue;
    }
    let reason: string | null = null;
    if (rule.kind === 'keyword') reason = matchKeyword(content, rule.config);
    else if (rule.kind === 'mentions') {
      const n = countMentions(content);
      if (n > (rule.config.limit ?? 5)) reason = `${n} menções (limite ${rule.config.limit})`;
    } else if (rule.kind === 'links') reason = matchLinks(content, rule.config);
    else if (rule.kind === 'spam' && !edit) reason = matchSpam(serverId, userId, content, rule.config, false);
    if (reason) hits.push({ rule, reason });
  }
  // Guarda a mensagem para o spam repetido só depois de conferir todas as regras.
  if (!edit) for (const rule of rules.filter((r) => r.kind === 'spam')) matchSpam(serverId, userId, content, rule.config, true);
  if (!hits.length) return;

  const blocked = hits.some((h) => h.rule.block);
  for (const hit of hits) await act(channel, userId, content, hit, blocked);
  if (blocked) {
    throw new HttpError(400, `Sua mensagem foi bloqueada pelo filtro automático deste servidor (regra "${hits.find((h) => h.rule.block)!.rule.name}").`, {
      automod: true,
    });
  }
}

async function act(channel: ChannelRow, userId: string, content: string, hit: AutomodHit, blocked: boolean) {
  const serverId = channel.server_id!;
  const { rule, reason } = hit;
  let timeoutUntil: number | null = null;
  if (rule.timeout_seconds > 0) {
    timeoutUntil = Date.now() + rule.timeout_seconds * 1000;
    await q.run(
      'UPDATE members SET timeout_until = GREATEST(COALESCE(timeout_until, 0), $3) WHERE server_id = $1 AND user_id = $2',
      serverId,
      userId,
      timeoutUntil,
    );
    rt.emitToServer(serverId, 'member:timeout', { serverId, userId, timeoutUntil });
    await rt.enforceVoicePermissions(serverId);
  }
  if (rule.alert_channel_id) {
    const data = {
      ruleId: rule.id,
      ruleName: rule.name,
      reason,
      channelId: channel.id,
      channelName: channel.name,
      content: content.slice(0, 1000),
      blocked,
      timeoutUntil,
    };
    const id = await insertSystemMessage(rule.alert_channel_id, userId, 'automod', JSON.stringify(data));
    const message = await getMessage(id);
    if (message) await rt.emitToChannel(serverId, rule.alert_channel_id, 'message:new', message);
  }
  await audit(serverId, userId, 'automod.trigger', { type: 'rule', id: rule.id, name: rule.name }, [
    { key: 'channel', new: { id: channel.id, name: channel.name } },
    { key: 'reason', new: reason },
    { key: 'blocked', new: blocked },
    ...(timeoutUntil ? [{ key: 'timeoutUntil', new: timeoutUntil }] : []),
    { key: 'member', new: (await memberTarget(serverId, userId)).name ?? null },
  ]);
}
