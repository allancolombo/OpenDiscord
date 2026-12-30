/**
 * Quando mandar push (PWA) e para quem:
 *   - mensagem nova: as mesmas regras das notificações do app (nível por canal/categoria/servidor,
 *     silenciado, só menções, @everyone ignorado, bloqueio, Não perturbe);
 *   - amigo entrou numa call de um servidor em comum: para os amigos que veem o canal.
 * Quem está olhando o Concord agora (isWatching) não recebe push: o próprio app avisa.
 */
import { teamCallText } from './teamCall.js';
import { canView, loadSnapshot, type PermSnapshot } from './channel-perms.js';
import { q } from './db.js';
import { isBot, isOfficial } from './bots.js';
import { sendPush, usersWithPush } from './push.js';
import * as rt from './realtime.js';
import { getChannel } from './repo.js';

interface MessageView {
  id: number;
  channelId: string;
  serverId: string;
  content: string;
  type?: string;
  author: { id: string; displayName: string; avatarUrl: string | null };
  attachments: unknown[];
  replyMention?: boolean;
  replyTo?: { deleted?: boolean; author?: { id: string } } | null;
  mentions?: { users: string[]; roles: string[]; everyone: boolean };
}

type Level = 'all' | 'mentions' | 'none';
interface PrefRow {
  user_id: string;
  target_type: 'server' | 'channel';
  target_id: string;
  level: Level | null;
  muted_until: number | null;
  suppress_everyone: boolean;
}

const isMuted = (p: PrefRow | undefined, now: number) =>
  !!p && p.muted_until !== null && (Number(p.muted_until) === -1 || Number(p.muted_until) > now);

/** Preferências que valem para o canal (canal → categoria → servidor), de cada pessoa. */
async function effectivePrefs(userIds: string[], serverId: string | null, channelId: string, parentId: string | null) {
  const targets = [channelId, parentId, serverId].filter((x): x is string => !!x);
  const rows = await q.all<PrefRow>(
    'SELECT * FROM notification_prefs WHERE user_id = ANY($1) AND target_id = ANY($2)',
    userIds,
    targets,
  );
  const now = Date.now();
  const out = new Map<string, { level: Level; muted: boolean; suppressEveryone: boolean }>();
  for (const userId of userIds) {
    const mine = rows.filter((r) => r.user_id === userId);
    const pick = (type: 'server' | 'channel', id: string | null) => (id ? mine.find((r) => r.target_type === type && r.target_id === id) : undefined);
    const chain = [pick('channel', channelId), pick('channel', parentId), pick('server', serverId)];
    out.set(userId, {
      level: chain.find((p) => p?.level)?.level ?? 'all',
      muted: chain.some((p) => isMuted(p, now)),
      suppressEveryone: !!chain[2]?.suppress_everyone,
    });
  }
  return out;
}

/** Quem está em Não perturbe (status escolhido; vale também com o app fechado). */
async function dndUsers(userIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const unknown: string[] = [];
  for (const id of userIds) {
    const live = rt.chosenStatusOf(id);
    if (live === 'dnd') out.add(id);
    else if (live === undefined) unknown.push(id);
  }
  if (unknown.length) {
    const rows = await q.all<{ id: string }>(`SELECT id FROM users WHERE id = ANY($1) AND status = 'dnd'`, unknown);
    for (const r of rows) out.add(r.id);
  }
  return out;
}

/** Quem bloqueou esta pessoa. */
async function blockersOf(authorId: string, userIds: string[]): Promise<Set<string>> {
  const rows = await q.all<{ user_id: string }>(
    `SELECT user_id FROM relationships WHERE target_id = $1 AND kind = 'blocked' AND user_id = ANY($2)`,
    authorId,
    userIds,
  );
  return new Set(rows.map((r) => r.user_id));
}

function mentionsUser(m: MessageView, userId: string, roles: string[], suppressEveryone: boolean) {
  const mt = m.mentions;
  if (mt?.everyone && !suppressEveryone) return true;
  if (mt?.users.includes(userId)) return true;
  if (mt?.roles.some((r) => roles.includes(r))) return true;
  return !!m.replyMention && m.replyTo?.deleted === false && m.replyTo.author?.id === userId;
}

// --- Texto da notificação -------------------------------------------------------------

/** Pode notificar esta pessoa sobre esta conversa privada (sem Não perturbe nem conversa silenciada). */
export async function canPushDm(userId: string, channelId: string): Promise<boolean> {
  const [prefs, dnd] = await Promise.all([effectivePrefs([userId], null, channelId, null), dndUsers([userId])]);
  const p = prefs.get(userId)!;
  return !dnd.has(userId) && !p.muted && p.level !== 'none';
}

const MAX_BODY = 180;

/** Marcadores viram nomes, spoilers ficam escondidos e a formatação some. */
async function plainText(content: string, serverId: string | null): Promise<string> {
  const userIds = [...new Set([...content.matchAll(/<@!?([0-9a-zA-Z-]{1,64})>/g)].map((x) => x[1]!))].slice(0, 20);
  const roleIds = [...new Set([...content.matchAll(/<@&([0-9a-zA-Z-]{1,64})>/g)].map((x) => x[1]!))].slice(0, 20);
  const channelIds = [...new Set([...content.matchAll(/<#([0-9a-zA-Z-]{1,64})>/g)].map((x) => x[1]!))].slice(0, 20);
  const [users, roles, channels] = await Promise.all([
    userIds.length
      ? q.all<{ id: string; name: string }>(
          `SELECT u.id, COALESCE(m.nickname, u.display_name, u.username) AS name FROM users u
             LEFT JOIN members m ON m.user_id = u.id AND m.server_id = $2
            WHERE u.id = ANY($1)`,
          userIds,
          serverId,
        )
      : [],
    roleIds.length && serverId ? q.all<{ id: string; name: string }>('SELECT id, name FROM roles WHERE id = ANY($1) AND server_id = $2', roleIds, serverId) : [],
    channelIds.length ? q.all<{ id: string; name: string }>('SELECT id, name FROM channels WHERE id = ANY($1)', channelIds) : [],
  ]);
  const name = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name;
  return content
    .replace(/\|\|[\s\S]+?\|\|/g, '▒▒▒▒')
    .replace(/<@!?([0-9a-zA-Z-]{1,64})>/g, (_, id: string) => `@${name(users, id) ?? 'usuário'}`)
    .replace(/<@&([0-9a-zA-Z-]{1,64})>/g, (_, id: string) => `@${name(roles, id) ?? 'cargo'}`)
    .replace(/<#([0-9a-zA-Z-]{1,64})>/g, (_, id: string) => `#${name(channels, id) ?? 'canal'}`)
    .replace(/<a?:([A-Za-z0-9_]{2,32}):[a-f0-9]{32}>/g, ':$1:')
    .replace(/<t:(-?\d{1,13})(?::[tTdDfFR])?>/g, (_, s: string) =>
      new Date(Number(s) * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }),
    )
    .replace(/```[a-z0-9+#-]*\n?/gi, '')
    .replace(/(\*\*|__|~~|\*|`)/g, '')
    .replace(/^\s*(#{1,3}|>|-#)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const clip = (s: string) => (s.length > MAX_BODY ? `${s.slice(0, MAX_BODY - 1)}…` : s);

/** Texto do convite "Chamar pra jogar" (o conteúdo é um JSON). */
function inviteText(content: string): string | null {
  try {
    const d = JSON.parse(content) as { game?: { name?: string }; place?: { serverName?: string } | null };
    if (!d?.game?.name) return null;
    return `🎮 Te chamou pra jogar ${d.game.name}${d.place?.serverName ? ` no servidor ${d.place.serverName}` : ''}`;
  } catch {
    return null;
  }
}

/** Texto do convite direto para um servidor (routes/serverInvites.ts). */
function serverInviteText(content: string): string | null {
  try {
    const d = JSON.parse(content) as { server?: { name?: string } };
    return d?.server?.name ? `📨 Te convidou para o servidor ${d.server.name}` : null;
  } catch {
    return null;
  }
}

// --- Mensagens ---------------------------------------------------------------------------

async function onMessage(serverId: string | null, channelId: string, raw: unknown) {
  const m = raw as MessageView;
  // Avisos automáticos não viram push, menos os convites ("Chamar pra jogar", "Chamar pro time" e para um servidor).
  const invite = m?.type === 'game_invite' ? inviteText(m.content) : m?.type === 'team_call' ? teamCallText(m.content) : m?.type === 'server_invite' ? serverInviteText(m.content) : null;
  if (!m || typeof m !== 'object' || ((m.type ?? 'default') !== 'default' && !invite)) return;
  const channel = await getChannel(channelId);
  if (!channel) return;
  const authorId = m.author.id;

  // Candidatos: quem tem algum aparelho com push de mensagens e participa da conversa / servidor.
  let candidates: string[];
  let snap: PermSnapshot | null = null;
  if (serverId === null) {
    const rows = await q.all<{ user_id: string }>(
      // Solicitação de mensagem (desconhecido, ainda não aceita) não vira push.
      `SELECT DISTINCT d.user_id FROM dm_participants d JOIN push_subscriptions p ON p.user_id = d.user_id AND p.messages
        WHERE d.channel_id = $1 AND d.user_id <> $2 AND d.request IS NOT TRUE`,
      channelId,
      authorId,
    );
    candidates = rows.map((r) => r.user_id);
  } else {
    const rows = await q.all<{ user_id: string }>(
      `SELECT DISTINCT mb.user_id FROM members mb JOIN push_subscriptions p ON p.user_id = mb.user_id AND p.messages
        WHERE mb.server_id = $1 AND mb.user_id <> $2`,
      serverId,
      authorId,
    );
    candidates = rows.map((r) => r.user_id);
    if (candidates.length) {
      snap = await loadSnapshot(serverId, candidates);
      if (!snap) return;
      const s = snap;
      candidates = candidates.filter((id) => canView(s, id, channelId));
    }
  }
  candidates = candidates.filter((id) => !rt.isWatching(id) && !isBot(id));
  if (!candidates.length) return;

  const [prefs, dnd, blockers] = await Promise.all([
    effectivePrefs(candidates, serverId, channelId, channel.parent_id),
    dndUsers(candidates),
    blockersOf(authorId, candidates),
  ]);
  const everyMessage: string[] = [];
  const mentioned: string[] = [];
  for (const id of candidates) {
    const p = prefs.get(id)!;
    if (dnd.has(id) || blockers.has(id) || p.muted || p.level === 'none') continue;
    const roles = snap?.memberRoles.get(id) ?? [];
    const isMention = mentionsUser(m, id, roles, p.suppressEveryone);
    if (p.level === 'mentions' && !isMention) continue;
    // Conversa privada e menção chegam na hora; o resto pode esperar o aparelho acordar.
    (serverId === null || isMention ? mentioned : everyMessage).push(id);
  }
  if (!mentioned.length && !everyMessage.length) return;

  const [text, server, author] = await Promise.all([
    invite ?? plainText(m.content ?? '', serverId),
    serverId ? q.one<{ name: string }>('SELECT name FROM servers WHERE id = $1', serverId) : undefined,
    serverId
      ? q.one<{ nickname: string | null }>('SELECT nickname FROM members WHERE server_id = $1 AND user_id = $2', serverId, authorId)
      : undefined,
  ]);
  const who = author?.nickname || m.author.displayName;
  const n = m.attachments?.length ?? 0;
  const body = clip(text || (n ? `📎 ${n === 1 ? '1 anexo' : `${n} anexos`}` : ''));
  let title: string;
  if (serverId === null) title = channel.dm_group ? `${who} (${channel.name || 'grupo'})` : who;
  else title = `${who} (#${channel.name}${server ? `, ${server.name}` : ''})`;
  const official = serverId === null && isOfficial(authorId);
  const payload = {
    title: official ? '📣 O Concord mandou uma mensagem para você' : title,
    ...(official ? { special: true } : {}),
    body,
    icon: m.author.avatarUrl,
    tag: `channel-${channelId}`,
    open: { serverId: serverId ?? rt.DM_VOICE, channelId, messageId: m.id },
  };
  // Tópico: se o aparelho estiver sem rede, o serviço de push guarda só a última do canal.
  const topic = channelId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined;
  if (mentioned.length) await sendPush(mentioned, 'messages', payload, { ttl: 24 * 3600, urgency: 'high', topic });
  if (everyMessage.length) await sendPush(everyMessage, 'messages', payload, { ttl: 6 * 3600, urgency: 'normal', topic });
}

// --- Amigo entrou na call ----------------------------------------------------------------

/** Um aviso por amigo (quem entrou → quem recebe) a cada 10 min, para entra-e-sai não virar spam. */
const VOICE_COOLDOWN_MS = 10 * 60_000;
const voiceNotified = new Map<string, number>();

async function onVoiceJoin(userId: string, serverId: string, channelId: string) {
  if (isBot(userId)) return;
  // Invisível: ninguém fica sabendo.
  if (rt.chosenStatusOf(userId) === 'invisible') return;
  const friends = await q.all<{ user_id: string }>(
    `SELECT r.user_id FROM relationships r
       JOIN members mb ON mb.user_id = r.user_id AND mb.server_id = $2
      WHERE r.target_id = $1 AND r.kind = 'friend'`,
    userId,
    serverId,
  );
  if (!friends.length) return;
  const now = Date.now();
  for (const [k, at] of voiceNotified) if (now - at > VOICE_COOLDOWN_MS) voiceNotified.delete(k);

  const inChannel = new Set((rt.voiceStates(serverId)[channelId] ?? []).map((p) => p.userId));
  const [snap, channel] = await Promise.all([
    loadSnapshot(
      serverId,
      friends.map((f) => f.user_id),
    ),
    getChannel(channelId),
  ]);
  if (!snap || !channel) return;
  let recipients = friends
    .map((f) => f.user_id)
    .filter((id) => !inChannel.has(id) && canView(snap, id, channelId) && !voiceNotified.has(`${userId}>${id}`));
  if (!recipients.length) return;
  const [prefs, dnd] = await Promise.all([effectivePrefs(recipients, serverId, channelId, channel.parent_id), dndUsers(recipients)]);
  recipients = recipients.filter((id) => !dnd.has(id) && !prefs.get(id)!.muted && prefs.get(id)!.level !== 'none');
  if (!recipients.length) return;
  for (const id of recipients) voiceNotified.set(`${userId}>${id}`, now);

  const [user, server] = await Promise.all([
    q.one<{ name: string; avatar_id: string | null }>(
      `SELECT COALESCE(m.nickname, u.display_name, u.username) AS name, u.avatar_id FROM users u
         LEFT JOIN members m ON m.user_id = u.id AND m.server_id = $2
        WHERE u.id = $1`,
      userId,
      serverId,
    ),
    q.one<{ name: string }>('SELECT name FROM servers WHERE id = $1', serverId),
  ]);
  if (!user) return;
  const avatarUrl = user.avatar_id ? `/api/media/${user.avatar_id}` : null;
  const event = { userId, serverId, channelId, name: user.name, avatarUrl, channelName: channel.name, serverName: server?.name ?? null };
  // Quem está com o app aberto recebe pelo socket (o app mostra a notificação ou um aviso).
  for (const id of recipients) rt.emitToUser(id, 'voice:friend-joined', event);

  const offline = recipients.filter((id) => !rt.isWatching(id));
  const withPush = await usersWithPush(offline, 'voice');
  if (!withPush.size) return;
  await sendPush(
    [...withPush],
    'voice',
    {
      title: `${user.name} entrou na call`,
      body: `🔊 ${channel.name}${server ? ` · ${server.name}` : ''}`,
      icon: avatarUrl,
      tag: `voice-${userId}`,
      open: { serverId, channelId },
    },
    // Aviso de call velho não serve: se não chegar em 10 min, descarta.
    { ttl: 600, urgency: 'normal' },
  );
}

export function startPushNotifications() {
  rt.onChannelMessage((serverId, channelId, message) => {
    void onMessage(serverId, channelId, message).catch((err) => console.error('[push] mensagem', err));
  });
  rt.onVoiceJoin((userId, serverId, channelId) => {
    void onVoiceJoin(userId, serverId, channelId).catch((err) => console.error('[push] entrou na call', err));
  });
}
