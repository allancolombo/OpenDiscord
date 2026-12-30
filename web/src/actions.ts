import { readTeamCall, teamCallText } from './teamCall';
import { clearSignupInvite, readSignupInvite } from './signupInvite';
import { answerServerInvite, dropServerInvite, loadServerInvites, pushServerInvite, readServerInvite as readDirectInvite, useServerInvites } from './serverInvites';
import { captureServerInvite, consumeServerInvite } from './serverInvite';
import { bindSoft } from './softSensor';
import type { Socket } from 'socket.io-client';
import { dropSelected } from './selection';
import { api, ApiError, getToken, onUnauthorized, setToken, uploadFile } from './api';
import { installPushToTalk } from './voice/ptt';
import { attachBotPanelSocket } from './botPanel';
import { consumeBotParam, loadDefaultBots, useBotAccess, type BotAccess } from './botLinks';
import { connectSocket, disconnectSocket, getSocket } from './socket';
import { chatVisible, DM_SERVER, initialAppState, OAUTH_NAMES, openModal, toast, updateDetails, useApp, useOAuth, type AppState, type PendingFile } from './state';
import type {
  AutomodRule,
  ServerFolder,
  Invite,
  AccountEmail,
  AuditPage, ServerInsights,
  ChosenStatus,
  CustomStatus,
  CustomEmoji,
  CustomSound,
  LinkedAccount,
  OAuthProvider,
  Privacy,
  UserProfile,
  FavoriteGame,
  FavoriteGameOptions,
  ProfileMusic,
  BadgeId,
  ProfileStyle,
  Presence,
  DirectMessage,
  Relationship,
  Attachment,
  Ban,
  Channel,
  ChannelType,
  Member,
  Message,
  Reaction,
  Role,
  ServerDetails,
  ServerSummary,
  User,
  VoiceParticipant,
} from './types';
import { coverImage, squareImage } from './image';
import { can, myAccess, Perm } from './permissions';
import { armTurboJoin, playSound } from './sounds';
import { mentionsUser } from './mentions';
import { pushBadgeNotice } from './badges';
import { pushFriendGame, setFriendGameOpener, type FriendGameMsg } from './components/FriendGame';
import { readInvite } from './myGames';
import { receiveNudge, setNudgeFeature } from './components/Nudge';
import { loadProfileItems } from './profileItems';
import { setTurboStatus, type TurboStatus } from './turbo';
import { loadSteam, useSteam } from './steam';
import { toPlainText as plainText } from './markdown';
import { applyNotifPref, loadNotifPrefs, shouldNotify, type NotifPref } from './notifPrefs';
import { loadNag, nagRead, receiveNag, type ConcordNag } from './concordNag';
import { notifyFriendJoinedVoice, notifyMessage, setNotificationOpener, setNotificationRule, startNotifications, stopNotifications, type FriendVoiceJoin, type NotificationTarget } from './notify';
import { errorMessage, readLocal, writeLocal } from './util';
import { attachVoiceSocket, joinVoice, leaveVoice, resumeVoiceAfterReload, setWatching } from './voice/engine';
import { useVoice } from './voice/store';
import { showPane } from './mobile';
import { isDoNotDisturb, stopIdleWatch, watchIdle } from './presence';
import { OFFICE_VIEW, wireOfficeSocket } from './office/store';
import { checkBuild } from './appUpdate';
import { playMessageEffect } from './messageEffects';
import { wireTableHearing } from './table/hearing';
import { TABLE_VIEW, wireTableSocket } from './table/store';
import { startOfficeHearing } from './office/hearing';

const LAST_SERVER_KEY = 'opendiscord.lastServer';
const INVITE_PARAM = 'convite';

onUnauthorized(() => {
  toast('Sua sessão expirou. Entre novamente.');
  logout();
});

// ---------------------------------------------------------------------------
// Sessão
// ---------------------------------------------------------------------------

let bootstrapped = false;

export async function bootstrap() {
  // O StrictMode do React roda efeitos duas vezes em dev: sem isso abriríamos dois sockets.
  if (bootstrapped) return;
  bootstrapped = true;
  captureServerInvite();
  installDesktopOAuth();
  await consumeVerifyParam();
  // A6: volta do Google/GitHub (/?oauth=código ou /?oauth_error=mensagem).
  const oauth = takeOAuthRedirect();
  if (oauth && 'error' in oauth) {
    reportOAuthError(readPendingOAuth()?.intent ?? 'login', oauth.error);
    writePendingOAuth(null);
  }
  const oauthCode = oauth && 'code' in oauth ? oauth.code : null;
  if (oauthCode && readPendingOAuth()?.intent !== 'link') {
    try {
      await finishOAuth(oauthCode);
      useApp.setState({ booting: false });
      return;
    } catch (err) {
      reportOAuthError('login', errorMessage(err));
    }
  }
  const token = getToken();
  if (!token) {
    useApp.setState({ booting: false });
    return;
  }
  // Só um 401 invalida a sessão. Servidor fora do ar/reiniciando: tenta de novo sem deslogar.
  for (let attempt = 1; ; attempt++) {
    try {
      const me = await api<User>('/auth/me');
      await startSession(me, token);
      // A6: voltou de "Conectar" (Conta e segurança): termina com a sessão já aberta.
      if (oauthCode) void finishOAuth(oauthCode).catch((err) => reportOAuthError('link', errorMessage(err)));
      break;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setToken(null);
        useApp.setState({ me: null });
        break;
      }
      useApp.setState({ bootError: 'Não foi possível falar com o servidor. Tentando de novo…' });
      await new Promise((r) => setTimeout(r, Math.min(1500 * attempt, 10_000)));
    }
  }
  useApp.setState({ booting: false, bootError: null });
}

export async function login(username: string, password: string) {
  const res = await api<{ token: string; user: User; reactivated?: boolean }>('/auth/login', {
    method: 'POST',
    body: { username, password },
  });
  setToken(res.token);
  await startSession(res.user, res.token);
  if (res.reactivated) toast('Que bom te ver de volta! Sua conta foi reativada.');
}

export async function register(username: string, password: string, displayName: string, invite?: string) {
  const res = await api<{ token: string; user: User }>('/auth/register', {
    method: 'POST',
    body: { username, password, displayName: displayName || undefined, invite: invite?.trim() || undefined },
  });
  clearSignupInvite();
  setToken(res.token);
  await startSession(res.user, res.token);
}

export function logout(opts: { remote?: boolean } = {}) {
  // Encerra a sessão no servidor (A2); sem esperar, para sair na hora mesmo offline.
  if (opts.remote !== false && getToken()) void api('/auth/logout', { method: 'POST' }).catch(() => {});
  stopNotifications();
  stopIdleWatch();
  leaveVoice();
  disconnectSocket();
  setToken(null);
  useApp.setState(initialAppState());
  useServerInvites.setState({ pending: [] });
  useOAuth.setState({ linked: null, waiting: null });
}

type SelfUser = User & { status?: ChosenStatus } & Partial<AccountEmail>;

async function startSession(full: SelfUser, token: string) {
  const { status, email, emailVerified, emailEnabled, hasPassword, ...me } = full;
  useApp.setState({
    me,
    myStatus: status ?? 'online',
    account: { email: email ?? null, emailVerified: !!emailVerified, emailEnabled: !!emailEnabled, hasPassword: hasPassword !== false },
  });
  const socket = connectSocket(token);
  wireSocket(socket);
  wireOfficeSocket(socket);
  wireTableSocket(socket);
  wireTableHearing(socket);
  startOfficeHearing();
  watchIdle(socket);
  attachVoiceSocket(socket);
  attachBotPanelSocket(socket);
  installPushToTalk();
  startNotifications();
  void loadNag();
  void api<{ admin: boolean }>('/admin/me')
    .then((r) => useApp.setState({ isAdmin: r.admin }))
    .catch(() => {});

  const servers = await api<ServerSummary[]>('/servers');
  useApp.setState({ servers });
  void loadFolders();
  void loadReadStates();
  void loadNotifPrefs();
  void loadRelationships();
  void loadDms();
  void loadServerInvites();
  void resumeVoiceAfterReload();

  // B2: link "/?bot=ID&permissoes=N" abre a tela de adicionar o bot.
  loadDefaultBots();
  const botRequest = consumeBotParam();
  if (botRequest) openModal({ type: 'addBot', ...botRequest });
  // Modo TV: QR da TV ("/?tv=CÓDIGO") abre a confirmação já com o código.
  const tvCode = consumeTvParam();
  if (tvCode) openModal({ type: 'linkTv', code: tvCode });

  const invite = consumeServerInvite();
  if (invite) {
    try {
      await joinServer(invite);
      return;
    } catch (err) {
      toast(errorMessage(err));
    }
  }
  const opened = consumeOpenParam();
  if (opened) {
    await openNotificationTarget(opened);
    return;
  }
  const link = consumeMessageLinkPath();
  if (link) {
    // DMs só chegam depois de loadDms: espera um pouco por elas.
    if (link.serverId === DM_SERVER) await loadDms().catch(() => {});
    await goToMessage(link.serverId, link.channelId, link.messageId);
    return;
  }
  const last = readLocal(LAST_SERVER_KEY);
  if (last === HOME) return;
  const target = servers.find((s) => s.id === last) ?? servers[0];
  if (target) await selectServer(target.id);
}

/** QR code da TV: "/?tv=CÓDIGO". Fica no endereço até a pessoa entrar (se ainda não entrou). */
function consumeTvParam(): string | null {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('tv');
  if (!code) return null;
  url.searchParams.delete('tv');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return code.slice(0, 16);
}

/** Notificação tocada com o app fechado: "/?abrir=servidor[:canal]" (o service worker monta). */
const OPEN_PARAM = 'abrir';
function consumeOpenParam(): NotificationTarget | null {
  const url = new URL(window.location.href);
  const raw = url.searchParams.get(OPEN_PARAM);
  if (!raw) return null;
  url.searchParams.delete(OPEN_PARAM);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  const [serverId, channelId] = raw.split(':');
  return serverId ? { serverId, channelId: channelId || undefined } : null;
}

/** Abre o que a notificação aponta: a mensagem, o canal (inclusive de voz) ou o servidor. */
async function openNotificationTarget(t: NotificationTarget) {
  if (t.channelId && t.messageId) {
    if (t.serverId === DM_SERVER && !useApp.getState().dms.some((d) => d.id === t.channelId)) await loadDms().catch(() => {});
    await goToMessage(t.serverId, t.channelId, t.messageId);
    // No celular a lista de conversas podia estar na frente.
    showPane('main');
    return;
  }
  if (t.serverId === DM_SERVER) {
    if (t.channelId) openDm(t.channelId);
    else goHome();
    return;
  }
  if (!useApp.getState().servers.some((x) => x.id === t.serverId)) return;
  await selectServer(t.serverId);
  const d = useApp.getState().details[t.serverId];
  if (t.channelId && d?.channels.some((c) => c.id === t.channelId)) selectChannel(t.serverId, t.channelId);
  showPane('main');
}

export const inviteLink = (code: string) => `${window.location.origin}/?${INVITE_PARAM}=${code}`;

// ---------------------------------------------------------------------------
// Eventos em tempo real
// ---------------------------------------------------------------------------

function wireSocket(socket: Socket) {
  let firstConnect = true;

  socket.on('connect', () => {
    useApp.setState({ connected: true });
    if (firstConnect) {
      firstConnect = false;
      return;
    }
    void resync();
  });
  socket.on('disconnect', () => useApp.setState({ connected: false }));
  socket.on('session:revoked', () => {
    logout({ remote: false });
    toast('Esta sessão foi encerrada em outro aparelho. Entre novamente.');
  });
  // Pedido para criar bots respondido pela administração (Meus bots libera na hora).
  socket.on('bots:access', (access: BotAccess) => {
    useBotAccess.setState({ access });
    if (access.status === 'approved') toast('Pedido aprovado: você já pode criar bots em "Meus bots".');
    else if (access.status === 'denied') toast('Seu pedido para criar bots foi recusado.');
  });
  // Para a administração: chegou (ou foi decidido) um pedido para criar bots.
  socket.on('admin:botRequests', ({ kind }: { kind?: string }) => {
    useBotAccess.setState((s) => ({ adminTick: s.adminTick + 1 }));
    if (kind === 'new') toast('Novo pedido para criar bots: veja em Configurações > Admin > Bots.');
  });
  socket.on('connect_error', (err) => {
    if (err.message === 'unauthorized') {
      logout({ remote: false });
      toast('Sua sessão expirou. Entre novamente.');
    }
  });

  socket.on('message:new', (raw: Message) => {
    const m = normalizeMessage(raw);
    if (m.serverId === DM_SERVER) bumpDm(m.channelId, m.id, m.createdAt);
    if (isBlocked(m.author.id)) {
      // Mensagem de quem eu bloqueei: entra recolhida, sem som nem notificação.
      applyMessage(m);
      return;
    }
    const s = useApp.getState();
    const activeChannel = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
    // "Chamar pra jogar": o convite avisa como uma mensagem comum (os outros avisos automáticos não).
    const invite = m.type === 'game_invite' && m.author.id !== s.me?.id ? readInvite(m) : null;
    const team = m.author.id !== s.me?.id ? readTeamCall(m) : null;
    // Convite para um servidor: além do cartão na conversa, um pop-up na tela.
    const direct = m.author.id !== s.me?.id ? readDirectInvite(m) : null;
    if (direct) pushServerInvite(m);
    const notifiable = (m.type ?? 'default') === 'default' || !!invite || !!team || !!direct;
    // Som conforme as preferências de notificação; menção toca mesmo no canal aberto.
    if (notifiable && !isDoNotDisturb() && shouldNotify(m) && (mentionsUser(m, s.me, s.details[m.serverId]) || activeChannel !== m.channelId || document.hidden)) {
      playSound('message');
    }
    applyMessage(m);
    if (invite) notifyMessage(m, `🎮 Te chamou pra jogar ${invite.game.name}${invite.place ? ` no servidor ${invite.place.serverName}` : ''}`);
    else if (team) notifyMessage(m, teamCallText(team));
    else if (direct) notifyMessage(m, `📨 Te convidou para o servidor ${direct.server.name}`);
    else if (notifiable) notifyMessage(m, plainText(m.content, useApp.getState().details[m.serverId]));
    const st = useApp.getState();
    const active = st.activeServerId ? st.activeChannelByServer[st.activeServerId] : undefined;
    if (active === m.channelId && m.author.id !== st.me?.id) markRead(m.channelId);
  });
  socket.on('message:update', (m: Message) => {
    // Respondido em outra aba ou cancelado: o pop-up sai.
    if (m.type === 'server_invite' && readDirectInvite(m)?.status !== 'pending') dropServerInvite(m.id);
    applyMessageUpdate(normalizeMessage(m));
  });
  // Resposta a um convite para servidor que eu mandei.
  socket.on('server-invite:answer', (e: { status: string; server: string; user: User }) => {
    if (e.status === 'accepted' && !isDoNotDisturb()) playSound('message');
    toast(e.status === 'accepted' ? `${e.user.displayName} aceitou o convite e entrou em ${e.server}! 🎉` : `${e.user.displayName} recusou o convite para ${e.server}.`);
  });
  // Resposta a um convite "Chamar pra jogar" que eu mandei.
  socket.on('game-invite:answer', (e: { channelId: string; status: string; game: string; user: User }) => {
    if (e.status !== 'accepted' && e.status !== 'declined') return;
    if (e.status === 'accepted' && !isDoNotDisturb()) playSound('message');
    toast(e.status === 'accepted' ? `${e.user.displayName} aceitou jogar ${e.game}! 🎮` : `${e.user.displayName} recusou o convite pra jogar ${e.game}.`);
  });
  // Alguém entrou no time que eu chamei.
  socket.on('team-call:join', (e: { serverId: string; game: string; user: User; left: number | null }) => {
    const name = useApp.getState().details[e.serverId]?.members.find((x) => x.id === e.user.id)?.displayName ?? e.user.displayName;
    if (!isDoNotDisturb()) playSound('message');
    toast(`${name} entrou no time de ${e.game}! ${e.left === 0 ? 'Time completo 🎉' : '🎮'}`);
  });
  socket.on('dm:open', (dm: DirectMessage) => upsertDm(dm));
  socket.on('concord:nag', (nag: ConcordNag) => receiveNag(nag));
  // Amigo entrou numa call de um servidor em comum.
  socket.on('voice:friend-joined', (e: FriendVoiceJoin) => {
    if (useVoice.getState().channelId === e.channelId) return;
    notifyFriendJoinedVoice(e);
  });
  socket.on('call:ring', ({ channelId, callerId }: { channelId: string; callerId: string }) => {
    const v = useVoice.getState();
    if (v.status !== 'idle' && v.channelId === channelId) return;
    if (!useApp.getState().dms.some((d) => d.id === channelId)) void loadDms();
    useApp.setState({ incomingCall: { channelId, callerId } });
    startRinging();
  });
  socket.on('call:answered', ({ channelId }: { channelId: string }) => stopIncomingCall(channelId));
  socket.on('call:ended', ({ channelId }: { channelId: string }) => stopIncomingCall(channelId));
  socket.on('call:declined', ({ userId }: { channelId: string; userId: string }) => {
    const who = useApp.getState().dms.find((d) => d.recipient.id === userId)?.recipient.displayName ?? 'A pessoa';
    toast(`${who} recusou a chamada.`);
  });
  socket.on('dm:close', ({ id }: { id: string }) => removeDmLocal(id));
  socket.on('notif:settings', (p: NotifPref) => applyNotifPref(p));
  socket.on(
    'read:unread',
    ({ channelId, serverId, lastReadId, mentions }: { channelId: string; serverId: string | null; lastReadId: number; mentions: number }) => {
      // Marcado como não lido (nesta ou em outra aba): volta o aviso e segura até sair e voltar.
      acked.set(channelId, lastReadId);
      const sid = serverId ?? DM_SERVER;
      useApp.setState((s) => {
        const mentionsMap = { ...s.mentions };
        if (mentions > 0) mentionsMap[channelId] = { serverId: sid, count: mentions };
        else delete mentionsMap[channelId];
        return {
          unread: { ...s.unread, [channelId]: sid },
          mentions: mentionsMap,
          heldUnread: { ...s.heldUnread, [channelId]: true },
          newMarker: { ...s.newMarker, [channelId]: lastReadId },
        };
      });
    },
  );
  socket.on('read:ack', ({ channelId, lastReadId }: { channelId: string; lastReadId: number }) => {
    // Lido em outra aba ou dispositivo.
    acked.set(channelId, Math.max(acked.get(channelId) ?? 0, lastReadId));
    if (lastReadId >= (latestMessage.get(channelId) ?? 0)) {
      clearChannelBadges(channelId);
      nagRead(channelId);
    }
  });
  socket.on('message:reactions', ({ id, channelId, reactions }: { id: number; channelId: string; reactions: Reaction[] }) =>
    applyReactions(channelId, id, reactions),
  );
  socket.on('message:delete', ({ id, channelId }: { id: number; channelId: string }) => {
    dropServerInvite(id);
    applyMessageDelete(id, channelId);
  });
  // MD5: várias de uma vez (lote ou limpeza ao banir).
  socket.on('message:bulk-delete', ({ ids, channelId }: { ids: number[]; channelId: string }) =>
    applyBulkDelete(ids, channelId),
  );

  socket.on('typing', ({ channelId, userId }: { channelId: string; userId: string }) => {
    useApp.setState((s) => ({
      typing: { ...s.typing, [channelId]: { ...s.typing[channelId], [userId]: Date.now() + 4000 } },
    }));
  });

  socket.on('nudge', receiveNudge);
  socket.on('features', (f: { nudge?: boolean; build?: string | null }) => {
    setNudgeFeature(f.nudge !== false);
    checkBuild(f.build);
  });

  socket.on('user:email', (e: { email: string | null; emailVerified: boolean }) =>
    useApp.setState((s) => ({ account: { ...s.account, ...e } })),
  );
  socket.on('channel:pins', ({ channelId }: { channelId: string }) =>
    useApp.setState((s) => ({ pinsRev: { ...s.pinsRev, [channelId]: (s.pinsRev[channelId] ?? 0) + 1 } })),
  );
  socket.on('status:self', ({ status }: { status: ChosenStatus }) => useApp.setState({ myStatus: status }));
  // Turbo dado ou tirado pela administração: o editor de perfil libera ou bloqueia na hora.
  socket.on('turbo:changed', (status: TurboStatus) => {
    setTurboStatus(status);
    void loadProfileItems(true);
  });
  // Quem tem Turbo entrou na chamada (eu ou outra pessoa): a entrada que vem logo depois espirra.
  socket.on('voice:turbo-join', ({ socketId, sound }: { socketId: string; sound: string | null }) => armTurboJoin(socketId === socket.id, sound));
  // Estou transmitindo e alguém começou a assistir (o servidor avisa só quem transmite).
  socket.on('voice:viewer-joined', () => playSound('viewerJoin'));
  // U8: ganhei uma insígnia (ou subi de nível): aviso na tela e o meu perfil é lido de novo.
  socket.on('badge:unlocked', ({ badge, tier }: { badge: BadgeId; tier: number }) => {
    const me = useApp.getState().me;
    if (me) profileCache.delete(me.id);
    pushBadgeNotice(badge, tier);
  });
  // Um amigo numa chamada abriu um jogo: "Fulano iniciou X" (o servidor já filtrou status e chamada).
  socket.on('friend:game', (msg: FriendGameMsg) => pushFriendGame(msg));
  // Jogando agora (app desktop + jogo aprovado pelo admin).
  type ActivityMsg = { userId: string; game: string | null; icon?: string | null; color?: string | null; since?: number | null; pausedAt?: number | null; detail?: string | null; valorant?: import('./components/GameActivity').ValorantInfo | null; lol?: import('./components/GameActivity').LolInfo | null; deadlock?: import('./deadlock').DeadlockInfo | null; cs2?: import('./cs2').Cs2Info | null };
  const toActivity = (a: ActivityMsg) => ({ name: a.game!, icon: a.icon ?? null, color: a.color ?? null, since: a.since ?? Date.now(), pausedAt: a.pausedAt ?? null, detail: a.detail ?? null, valorant: a.valorant ?? null, lol: a.lol ?? null, deadlock: a.deadlock ?? null, cs2: a.cs2 ?? null });
  bindSoft(socket);
  socket.on('activity:all', (list: ActivityMsg[]) =>
    useApp.setState({ activities: Object.fromEntries(list.map((a) => [a.userId, toActivity(a)])) }),
  );
  socket.on('activity', (a: ActivityMsg) =>
    useApp.setState((s) => {
      const { userId, game } = a;
      const activities = { ...s.activities };
      if (game) activities[userId] = toActivity(a);
      else delete activities[userId];
      return { activities };
    }),
  );
  socket.on('presence', ({ userId, online, status: st }: { userId: string; online: boolean; status?: Presence }) => {
    const status: Presence = st ?? (online ? 'online' : 'offline');
    useApp.setState((s) => {
      let changed = false;
      const details = { ...s.details };
      for (const [id, d] of Object.entries(details)) {
        if (d.members.some((m) => m.id === userId && (m.online !== online || m.status !== status))) {
          details[id] = { ...d, members: d.members.map((m) => (m.id === userId ? { ...m, online, status } : m)) };
          changed = true;
        }
      }
      const dms = s.dms.some(
        (d) =>
          (d.recipient.id === userId && (d.recipient.online !== online || d.recipient.status !== status)) ||
          d.group?.recipients.some((u) => u.id === userId),
      )
        ? s.dms.map((d) => {
            const set = <T extends { id: string }>(u: T) => (u.id === userId ? { ...u, online, status } : u);
            return { ...d, recipient: set(d.recipient), group: d.group ? { ...d.group, recipients: d.group.recipients.map(set) } : d.group };
          })
        : s.dms;
      if (dms !== s.dms) {
        changed = true;
        details[DM_SERVER] = buildDmDetails(dms, s.me, s.details[DM_SERVER]?.voice);
      }
      const rel = s.relationships[userId];
      const relationships = rel && (rel.user.online !== online || rel.user.status !== status)
        ? { ...s.relationships, [userId]: { ...rel, user: { ...rel.user, online, status } } }
        : s.relationships;
      return changed || relationships !== s.relationships ? { details, relationships, dms } : s;
    });
  });

  socket.on(
    'voice:states',
    ({ serverId, channels }: { serverId: string; channels: Record<string, VoiceParticipant[]> }) => {
      updateDetails(serverId, (d) => ({ ...d, voice: channels }));
    },
  );

  socket.on('channel:create', (c: Channel) => applyChannelCreate(c));
  socket.on('channels:order', ({ serverId, channels }: { serverId: string; channels: Channel[] }) =>
    updateDetails(serverId, (d) => ({ ...d, channels: sortChannels(channels) })),
  );
  socket.on('channels:sync', ({ serverId, channels }: { serverId: string; channels: Channel[] }) =>
    applyChannelsSync(serverId, channels),
  );
  socket.on('servers:order', ({ serverIds }: { serverIds: string[] }) => applyServerOrder(serverIds));
  socket.on('servers:layout', ({ serverIds, folders }: { serverIds: string[]; folders: ServerFolder[] }) => {
    applyServerOrder(serverIds);
    useApp.setState({ folders });
  });
  socket.on('channel:update', (c: Channel) =>
    updateDetails(c.serverId, (d) => ({ ...d, channels: d.channels.map((x) => (x.id === c.id ? c : x)) })),
  );
  socket.on('channel:delete', ({ id, serverId }: { id: string; serverId: string }) =>
    applyChannelDelete(id, serverId),
  );

  socket.on('member:join', ({ serverId, member }: { serverId: string; member: Member }) =>
    updateDetails(serverId, (d) =>
      d.members.some((m) => m.id === member.id) ? d : { ...d, members: sortMembers([...d.members, member]) },
    ),
  );
  socket.on(
    'member:leave',
    ({ serverId, userId, reason, serverName }: { serverId: string; userId: string; reason?: string; serverName?: string }) => {
      if (userId === useApp.getState().me?.id) {
        removeServerLocal(serverId);
        if (reason === 'kick') toast(`Você foi expulso de "${serverName ?? 'um servidor'}".`);
        if (reason === 'ban') toast(`Você foi banido de "${serverName ?? 'um servidor'}".`);
        if (reason === 'temporary') toast(`Seu acesso temporário a "${serverName ?? 'um servidor'}" terminou.`);
      } else {
        updateDetails(serverId, (d) => ({ ...d, members: d.members.filter((m) => m.id !== userId) }));
      }
    },
  );

  socket.on('member:update', ({ serverId, userId, roleIds }: { serverId: string; userId: string; roleIds: string[] }) =>
    updateDetails(serverId, (d) => ({
      ...d,
      members: d.members.map((m) => (m.id === userId ? { ...m, roleIds } : m)),
    })),
  );

  socket.on('member:nickname', ({ serverId, userId, nickname }: { serverId: string; userId: string; nickname: string | null }) =>
    applyNickname(serverId, userId, nickname),
  );

  socket.on('member:timeout', ({ serverId, userId, timeoutUntil }: { serverId: string; userId: string; timeoutUntil: number | null }) =>
    applyTimeout(serverId, userId, timeoutUntil),
  );

  socket.on('roles:update', ({ serverId, roles }: { serverId: string; roles: Role[] }) =>
    updateDetails(serverId, (d) => ({ ...d, roles })),
  );

  socket.on('user:update', (user: User) => applyUserUpdate(user));

  socket.on('relationship:update', (rel: Relationship) => {
    const before = useApp.getState().relationships[rel.user.id]?.kind;
    setRelationship(rel);
    if (rel.kind === 'incoming' && before !== 'incoming') toast(`${rel.user.displayName} mandou um pedido de amizade.`);
    if (rel.kind === 'friend' && before === 'outgoing') toast(`${rel.user.displayName} aceitou seu pedido de amizade.`);
  });
  socket.on('relationship:remove', ({ userId }: { userId: string }) => dropRelationship(userId));

  socket.on('server:added', (s: ServerSummary) => addServerLocal(s));
  socket.on('server:update', (s: ServerSummary) => applyServerUpdate(s));
  socket.on('sounds:update', ({ serverId, sounds }: { serverId: string; sounds: CustomSound[] }) =>
    updateDetails(serverId, (d) => ({ ...d, sounds })),
  );
  socket.on('emojis:update', ({ serverId, emojis }: { serverId: string; emojis: CustomEmoji[] }) =>
    updateDetails(serverId, (d) => ({ ...d, emojis })),
  );
  socket.on('server:delete', ({ id }: { id: string }) => {
    const name = useApp.getState().servers.find((s) => s.id === id)?.name;
    removeServerLocal(id);
    if (name && useApp.getState().me) toast(`O servidor "${name}" foi excluído.`);
  });
}

/** Depois de uma reconexão, recarrega o que pode ter mudado enquanto estávamos fora. */
async function resync() {
  try {
    const servers = await api<ServerSummary[]>('/servers');
    void loadFolders();
    const ids = new Set(servers.map((s) => s.id));
    const s = useApp.getState();
    const activeChannel = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
    useApp.setState({
      servers,
      details: Object.fromEntries(Object.entries(s.details).filter(([id]) => ids.has(id) || id === DM_SERVER)),
      // Mantém só o canal aberto (sem piscar a tela); os outros recarregam ao abrir.
      messages: activeChannel && s.messages[activeChannel]
        ? { [activeChannel]: { ...s.messages[activeChannel]!, loaded: false } }
        : {},
    });
    // As mensagens diretas não são um servidor: loadDms (logo abaixo) cuida delas.
    await Promise.all(Object.keys(useApp.getState().details).filter((id) => id !== DM_SERVER).map((id) => loadDetails(id)));
    await Promise.all([loadReadStates(), loadNotifPrefs(), loadRelationships(), loadDms(), loadServerInvites()]);
    const { activeServerId, activeChannelByServer } = useApp.getState();
    if (activeServerId === DM_SERVER) {
      const dm = activeChannelByServer[DM_SERVER];
      if (dm && useApp.getState().dms.some((d) => d.id === dm)) openDm(dm);
      else goHome();
    } else if (activeServerId && ids.has(activeServerId)) await selectServer(activeServerId);
    else if (activeServerId && servers[0]) await selectServer(servers[0].id);
    else useApp.setState({ activeServerId: null });
  } catch (err) {
    console.warn('[resync]', err);
  }
}

// ---------------------------------------------------------------------------
// Servidores e canais
// ---------------------------------------------------------------------------

const sortChannels = (list: Channel[]) => [...list].sort((a, b) => a.position - b.position);
const sortMembers = (list: Member[]) =>
  [...list].sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR', { sensitivity: 'base' }));

export async function loadDetails(serverId: string): Promise<ServerDetails | undefined> {
  try {
    const d = await api<ServerDetails>(`/servers/${serverId}`);
    useApp.setState((s) => ({ details: { ...s.details, [serverId]: d } }));
    return d;
  } catch (err) {
    toast(errorMessage(err));
    return undefined;
  }
}

setNotificationRule(shouldNotify);
setNotificationOpener((target) => void openNotificationTarget(target));

/** Do balão do Concord para a mensagem dele. */
export const openConcordNag = (nag: ConcordNag) =>
  openNotificationTarget({ serverId: DM_SERVER, channelId: nag.channelId, messageId: nag.messageId });
setFriendGameOpener((serverId) => void selectServer(serverId));

/** Marca no localStorage que a última tela foi o início (amigos). */
const HOME = '@home';

export function goHome() {
  useApp.setState({ activeServerId: null });
  writeLocal(LAST_SERVER_KEY, HOME);
}

export async function selectServer(serverId: string) {
  useApp.setState({ activeServerId: serverId });
  writeLocal(LAST_SERVER_KEY, serverId);
  const d = useApp.getState().details[serverId] ?? (await loadDetails(serverId));
  if (!d || useApp.getState().activeServerId !== serverId) return;

  const current = useApp.getState().activeChannelByServer[serverId];
  // Escritório virtual: abre no mapa (ou fica nele, se era onde a pessoa estava).
  if (d.server.kind === 'office' && (current === OFFICE_VIEW || !current)) {
    selectChannel(serverId, OFFICE_VIEW);
    return;
  }
  // Mesa de RPG: igual, abre no mapa.
  if (d.server.kind === 'table' && (current === TABLE_VIEW || !current)) {
    selectChannel(serverId, TABLE_VIEW);
    return;
  }
  const channel = d.channels.find((c) => c.id === current);
  if (channel) {
    if (channel.type === 'text') void ensureMessages(channel.id);
    return;
  }
  const firstText = d.channels.find((c) => c.type === 'text');
  if (firstText) selectChannel(serverId, firstText.id);
}

export function selectChannel(serverId: string, channelId: string) {
  const lastRead = acked.get(channelId) ?? 0;
  const hasNew = (latestMessage.get(channelId) ?? 0) > lastRead;
  useApp.setState((s) => {
    // Linha "Novas" (M11): onde a pessoa parou ao entrar no canal; reabrir o canal solta o "não lida".
    const newMarker = { ...s.newMarker };
    if (s.activeChannelByServer[serverId] !== channelId || s.activeServerId !== serverId) {
      if (hasNew && !s.heldUnread[channelId]) newMarker[channelId] = lastRead;
      else if (!s.heldUnread[channelId]) delete newMarker[channelId];
    }
    const heldUnread = { ...s.heldUnread };
    delete heldUnread[channelId];
    return { newMarker, heldUnread };
  });
  useApp.setState((s) => ({
    activeServerId: serverId,
    activeChannelByServer: { ...s.activeChannelByServer, [serverId]: channelId },
  }));
  const channel = useApp.getState().details[serverId]?.channels.find((c) => c.id === channelId);
  if (channel?.type === 'text' || channel?.type === 'dm' || channel?.type === 'voice') {
    if (channel.type !== 'voice' || useApp.getState().voiceChat) void ensureMessages(channelId);
    markRead(channelId);
  }
}

/** V6: abre ou fecha a conversa de texto ao lado da chamada (lembrado no navegador). */
export function setVoiceChat(open: boolean) {
  writeLocal('opendiscord.voiceChat', open ? '1' : '0');
  useApp.setState({ voiceChat: open });
  const s = useApp.getState();
  const active = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
  if (open && active) {
    void ensureMessages(active);
    markRead(active);
  }
}

export async function openVoiceChannel(serverId: string, channelId: string) {
  selectChannel(serverId, channelId);
  if (!can(myAccess(serverId, channelId), Perm.CONNECT)) {
    toast('Você não tem permissão para entrar neste canal de voz.');
    return;
  }
  // Minha conta já está nesta chamada por outro aparelho (o PC): não entra de novo. A tela do
  // canal mostra "Entrar na chamada" e "Usar este aparelho como câmera" (celular como câmera).
  const s = useApp.getState();
  const mine = s.details[serverId]?.voice[channelId]?.some((p) => p.userId === s.me?.id);
  if (mine && useVoice.getState().status === 'idle') return;
  await joinVoice(serverId, channelId);
}

/** Abre o canal (entrando na chamada, se preciso) e começa a assistir a live da pessoa. */
export function watchStream(serverId: string, channelId: string, socketId: string) {
  // joinVoice zera o estado da chamada antes do primeiro await (ou não faz nada se já
  // estou neste canal), então marcar "assistindo" logo depois não se perde.
  void openVoiceChannel(serverId, channelId);
  setWatching(socketId, true);
}

function addServerLocal(server: ServerSummary) {
  useApp.setState((s) => (s.servers.some((x) => x.id === server.id) ? s : { servers: [...s.servers, server] }));
}

function applyServerUpdate(server: ServerSummary) {
  useApp.setState((s) => ({
    servers: s.servers.map((x) => (x.id === server.id ? server : x)),
    details: s.details[server.id] ? { ...s.details, [server.id]: { ...s.details[server.id]!, server } } : s.details,
  }));
}

function removeServerLocal(serverId: string) {
  if (useVoice.getState().serverId === serverId) leaveVoice();
  const wasActive = useApp.getState().activeServerId === serverId;
  useApp.setState((s) => {
    const details = { ...s.details };
    delete details[serverId];
    const activeChannelByServer = { ...s.activeChannelByServer };
    delete activeChannelByServer[serverId];
    const unread = Object.fromEntries(Object.entries(s.unread).filter(([, sid]) => sid !== serverId));
    const mentions = Object.fromEntries(Object.entries(s.mentions).filter(([, m]) => m.serverId !== serverId));
    return {
      servers: s.servers.filter((x) => x.id !== serverId),
      details,
      activeChannelByServer,
      unread,
      mentions,
      activeServerId: s.activeServerId === serverId ? null : s.activeServerId,
    };
  });
  if (wasActive) {
    const next = useApp.getState().servers[0];
    if (next) void selectServer(next.id);
  }
}

/** Arrastar e soltar canais: aplica na hora e confirma no servidor (desfaz se falhar). */
export async function reorderChannels(serverId: string, items: { id: string; position: number; parentId: string | null }[]) {
  const before = useApp.getState().details[serverId]?.channels;
  if (!before || items.length === 0) return;
  const byId = new Map(items.map((i) => [i.id, i]));
  updateDetails(serverId, (d) => ({
    ...d,
    channels: sortChannels(
      d.channels.map((c) => {
        const i = byId.get(c.id);
        return i ? { ...c, position: i.position, parentId: i.parentId } : c;
      }),
    ),
  }));
  try {
    const channels = await api<Channel[]>(`/servers/${serverId}/channels/order`, { method: 'PUT', body: { channels: items } });
    updateDetails(serverId, (d) => ({ ...d, channels: sortChannels(channels) }));
  } catch (err) {
    updateDetails(serverId, (d) => ({ ...d, channels: before }));
    toast(errorMessage(err));
  }
}

/** Lista de canais que a pessoa vê agora (muda com cargos e exceções de permissão). */
function applyChannelsSync(serverId: string, channels: Channel[]) {
  const before = useApp.getState().details[serverId]?.channels ?? [];
  const keep = new Set(channels.map((c) => c.id));
  updateDetails(serverId, (d) => ({ ...d, channels: sortChannels(channels) }));
  for (const c of channels) if (c.gameDeals) clearChannelBadges(c.id);
  for (const c of before) if (!keep.has(c.id)) applyChannelDelete(c.id, serverId);
}

export async function setChannelOverwrite(
  channel: Channel,
  target: { type: 'role' | 'member'; id: string },
  allow: number,
  deny: number,
) {
  const updated = await api<Channel>(`/channels/${channel.id}/permissions/${target.type}/${target.id}`, {
    method: 'PUT',
    body: { allow, deny },
  });
  updateDetails(channel.serverId, (d) => ({ ...d, channels: d.channels.map((c) => (c.id === updated.id ? updated : c)) }));
}

export async function removeChannelOverwrite(channel: Channel, target: { type: 'role' | 'member'; id: string }) {
  const updated = await api<Channel>(`/channels/${channel.id}/permissions/${target.type}/${target.id}`, { method: 'DELETE' });
  updateDetails(channel.serverId, (d) => ({ ...d, channels: d.channels.map((c) => (c.id === updated.id ? updated : c)) }));
}

function applyServerOrder(serverIds: string[]) {
  const rank = new Map(serverIds.map((id, i) => [id, i]));
  useApp.setState((s) => ({
    servers: [...s.servers].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)),
  }));
}

/** S7: pastas da barra de servidores. */
export async function loadFolders() {
  try {
    useApp.setState({ folders: await api<ServerFolder[]>('/me/folders') });
  } catch {
    /* sem pastas: a barra mostra os servidores soltos */
  }
}

/** S7: salva a barra inteira (ordem e pastas). Aplica na hora e desfaz se o servidor recusar. */
export async function saveServerLayout(serverIds: string[], folders: ServerFolder[]) {
  const before = { servers: useApp.getState().servers, folders: useApp.getState().folders };
  applyServerOrder(serverIds);
  useApp.setState({ folders });
  try {
    const res = await api<{ serverIds: string[]; folders: ServerFolder[] }>('/me/server-layout', {
      method: 'PUT',
      body: { serverIds, folders: folders.map((f) => ({ ...f, id: f.id.startsWith('new-') ? undefined : f.id })) },
    });
    useApp.setState({ folders: res.folders });
  } catch (err) {
    useApp.setState(before);
    toast(errorMessage(err));
  }
}

/** A ordem dos servidores é de cada pessoa. */
export async function reorderServers(serverIds: string[]) {
  const before = useApp.getState().servers;
  applyServerOrder(serverIds);
  try {
    await api('/me/server-order', { method: 'PUT', body: { serverIds } });
  } catch (err) {
    useApp.setState({ servers: before });
    toast(errorMessage(err));
  }
}

function applyChannelCreate(channel: Channel) {
  updateDetails(channel.serverId, (d) =>
    d.channels.some((c) => c.id === channel.id) ? d : { ...d, channels: sortChannels([...d.channels, channel]) },
  );
}

function applyChannelDelete(channelId: string, serverId: string) {
  // Canais de uma categoria excluída ficam sem categoria.
  updateDetails(serverId, (d) => ({
    ...d,
    channels: d.channels
      .filter((c) => c.id !== channelId)
      .map((c) => (c.parentId === channelId ? { ...c, parentId: null } : c)),
  }));
  useApp.setState((s) => {
    const messages = { ...s.messages };
    delete messages[channelId];
    const unread = { ...s.unread };
    delete unread[channelId];
    const mentions = { ...s.mentions };
    delete mentions[channelId];
    return { messages, unread, mentions };
  });
  const s = useApp.getState();
  if (s.activeChannelByServer[serverId] === channelId) {
    const fallback = s.details[serverId]?.channels.find((c) => c.type === 'text');
    useApp.setState((st) => {
      const map = { ...st.activeChannelByServer };
      if (fallback) map[serverId] = fallback.id;
      else delete map[serverId];
      return { activeChannelByServer: map };
    });
    if (fallback && s.activeServerId === serverId) void ensureMessages(fallback.id);
  }
}

/**
 * `office`: escritório virtual, com o modelo e o tamanho do mapa (por enquanto só superadmin) e a
 * logo, que vira o ícone do servidor e vai para a parede do mapa.
 * `table`: mesa de RPG, com o cenário do começo.
 */
export async function createServer(name: string, office?: { template: string; size: string; logo?: Blob | null }, table?: { preset: string }) {
  const body = office ? { name, kind: 'office', template: office.template, size: office.size } : table ? { name, kind: 'table', preset: table.preset } : { name };
  const server = await api<ServerSummary>('/servers', { method: 'POST', body });
  addServerLocal(server);
  if (office?.logo) {
    // O escritório já existe: se a logo falhar, avisa e segue (dá para enviar de novo nas configurações).
    try {
      await uploadServerIcon(server.id, office.logo);
    } catch (err) {
      toast(`O escritório foi criado, mas a logo não subiu: ${errorMessage(err)}`);
    }
  }
  await selectServer(server.id);
}

export async function joinServer(inviteCode: string) {
  const server = await api<ServerSummary>('/servers/join', { method: 'POST', body: { inviteCode } });
  addServerLocal(server);
  await selectServer(server.id);
}

/** Responde (ou cancela) um convite direto para um servidor; ao aceitar, abre o servidor. */
export async function replyServerInvite(messageId: number, answer: 'accepted' | 'declined' | 'canceled') {
  try {
    const { message, server } = await answerServerInvite(messageId, answer);
    dropServerInvite(messageId);
    applyMessageUpdate(normalizeMessage(message));
    if (server) {
      addServerLocal(server);
      await selectServer(server.id);
    }
  } catch (err) {
    // Já respondido, cancelado ou sem validade: não adianta manter o pop-up.
    if (err instanceof ApiError && [403, 404, 409, 410].includes(err.status)) dropServerInvite(messageId);
    throw err;
  }
}

export async function renameServer(serverId: string, name: string) {
  applyServerUpdate(await api<ServerSummary>(`/servers/${serverId}`, { method: 'PATCH', body: { name } }));
}

export async function fetchInvite(serverId: string): Promise<string> {
  return (await api<{ code: string }>(`/servers/${serverId}/invite`)).code;
}

export async function regenerateInvite(serverId: string): Promise<string> {
  return (await api<{ code: string }>(`/servers/${serverId}/invite`, { method: 'POST' })).code;
}

/** `image` já vem recortada (ImageCropper). */
export async function uploadServerIcon(serverId: string, image: Blob) {
  applyServerUpdate(await api<ServerSummary>(`/servers/${serverId}/icon`, { method: 'PUT', file: image }));
}

export async function removeServerIcon(serverId: string) {
  applyServerUpdate(await api<ServerSummary>(`/servers/${serverId}/icon`, { method: 'DELETE' }));
}

export async function createChannel(
  serverId: string,
  name: string,
  type: ChannelType,
  parentId: string | null = null,
  isPrivate = false,
) {
  const channel = await api<Channel>(`/servers/${serverId}/channels`, {
    method: 'POST',
    body: { name, type, parentId, private: isPrivate || undefined },
  });
  applyChannelCreate(channel);
  if (type === 'text') selectChannel(serverId, channel.id);
}

/** Duplica um canal de texto ou de voz com as mesmas configurações e permissões. */
export async function duplicateChannel(channel: Channel) {
  const copy = await api<Channel>(`/channels/${channel.id}/duplicate`, { method: 'POST' });
  applyChannelCreate(copy);
  toast(`Canal duplicado: ${copy.name}`);
}

export async function updateChannel(
  channelId: string,
  patch: { name?: string; topic?: string | null; parentId?: string | null; slowmode?: number; userLimit?: number; bitrate?: number },
) {
  const channel = await api<Channel>(`/channels/${channelId}`, { method: 'PATCH', body: patch });
  updateDetails(channel.serverId, (d) => ({ ...d, channels: d.channels.map((x) => (x.id === channel.id ? channel : x)) }));
}

export function confirmDeleteChannel(channel: Channel) {
  const label = channel.type === 'text' ? `#${channel.name}` : channel.name;
  const isCategory = channel.type === 'category';
  openModal({
    type: 'confirm',
    title: isCategory ? 'Excluir categoria' : 'Excluir canal',
    message: isCategory
      ? `Tem certeza que deseja excluir a categoria ${label}? Os canais dela não são apagados: ficam sem categoria.`
      : `Tem certeza que deseja excluir ${label}? ${
          channel.type === 'text' ? 'Todas as mensagens serão apagadas.' : 'Quem estiver na chamada será desconectado.'
        } Isso não pode ser desfeito.`,
    confirmLabel: isCategory ? 'Excluir categoria' : 'Excluir canal',
    danger: true,
    onConfirm: async () => {
      await api(`/channels/${channel.id}`, { method: 'DELETE' });
      applyChannelDelete(channel.id, channel.serverId);
    },
  });
}

export function confirmDeleteServer(server: ServerSummary) {
  openModal({
    type: 'confirm',
    title: `Excluir "${server.name}"`,
    message: 'O servidor, todos os canais e todas as mensagens serão apagados para todos os membros. Isso não pode ser desfeito.',
    confirmLabel: 'Excluir servidor',
    danger: true,
    onConfirm: async () => {
      await api(`/servers/${server.id}`, { method: 'DELETE' });
      removeServerLocal(server.id);
    },
  });
}

export function confirmLeaveServer(server: ServerSummary) {
  openModal({
    type: 'confirm',
    title: `Sair de "${server.name}"`,
    message: 'Você só poderá voltar com um novo convite.',
    confirmLabel: 'Sair do servidor',
    danger: true,
    onConfirm: async () => {
      await api(`/servers/${server.id}/leave`, { method: 'POST' });
      removeServerLocal(server.id);
    },
  });
}

// ---------------------------------------------------------------------------
// Mensagens
// ---------------------------------------------------------------------------

function mergeMessages(base: Message[], incoming: Message[]): Message[] {
  const byId = new Map(base.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

function setChannelMessages(state: AppState, channelId: string, patch: Partial<AppState['messages'][string]>) {
  const cur = state.messages[channelId] ?? { items: [], hasMore: false, loading: false, loaded: false };
  return { messages: { ...state.messages, [channelId]: { ...cur, ...patch } } };
}

async function ensureMessages(channelId: string) {
  const cur = useApp.getState().messages[channelId];
  if (cur?.loaded || cur?.loading) return;
  await loadMessages(channelId, false);
}

export async function loadMessages(channelId: string, older: boolean) {
  const cur = useApp.getState().messages[channelId];
  if (cur?.loading) return;
  const oldest = cur?.items[0];
  if (older && (!cur?.hasMore || !oldest)) return;

  useApp.setState((s) => setChannelMessages(s, channelId, { loading: true }));
  try {
    const query = older ? `?limit=50&before=${oldest!.id}` : '?limit=50';
    const res = await api<{ messages: Message[]; hasMore: boolean }>(`/channels/${channelId}/messages${query}`);
    res.messages = res.messages.map(normalizeMessage);
    useApp.setState((s) => {
      const existing = s.messages[channelId]?.items ?? [];
      let items: Message[];
      if (older) {
        items = mergeMessages(existing, res.messages);
      } else {
        // Recarga: a resposta é a verdade; só preserva o que chegou pelo socket depois dela.
        const newest = res.messages.at(-1)?.id ?? 0;
        items = mergeMessages(res.messages, existing.filter((m) => m.id > newest));
      }
      const hasMore = older || !s.messages[channelId]?.loaded ? res.hasMore : s.messages[channelId]!.hasMore;
      return setChannelMessages(s, channelId, { items, hasMore, loading: false, loaded: true });
    });
  } catch (err) {
    useApp.setState((s) => setChannelMessages(s, channelId, { loading: false }));
    toast(errorMessage(err));
  }
}

// ---------------------------------------------------------------------------
// Não lidas e menções (guardadas no servidor)
// ---------------------------------------------------------------------------

/** id da mensagem mais nova que conhecemos em cada canal */
const latestMessage = new Map<string, number>();
/** até onde já avisamos o servidor que lemos */
const acked = new Map<string, number>();

interface ReadState {
  channelId: string;
  /** null nas conversas privadas */
  serverId: string | null;
  lastMessageId: number;
  lastReadId: number;
  mentions: number;
}

export async function loadReadStates() {
  try {
    const list = await api<ReadState[]>('/me/read-states');
    const unread: Record<string, string> = {};
    const mentions: AppState['mentions'] = {};
    for (const r of list) {
      latestMessage.set(r.channelId, Math.max(latestMessage.get(r.channelId) ?? 0, r.lastMessageId));
      acked.set(r.channelId, r.lastReadId);
      const serverId = r.serverId ?? DM_SERVER;
      if (r.lastMessageId > r.lastReadId) unread[r.channelId] = serverId;
      if (r.mentions > 0) mentions[r.channelId] = { serverId, count: r.mentions };
    }
    useApp.setState({ unread, mentions });
    const s = useApp.getState();
    const active = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
    // O canal aberto ao iniciar também ganha a linha "Novas" (M11).
    if (active && unread[active] && s.newMarker[active] === undefined) {
      useApp.setState((st) => ({ newMarker: { ...st.newMarker, [active]: acked.get(active) ?? 0 } }));
    }
    if (active) markRead(active);
  } catch (err) {
    console.warn('[lidas]', err);
  }
}

function clearChannelBadges(channelId: string) {
  useApp.setState((s) => {
    if (!s.unread[channelId] && !s.mentions[channelId]) return s;
    const unread = { ...s.unread };
    delete unread[channelId];
    const mentions = { ...s.mentions };
    delete mentions[channelId];
    return { unread, mentions };
  });
}

/** Marca o canal como lido até a mensagem mais nova (só avisa o servidor se avançou). */
export function markRead(channelId: string) {
  if (document.hidden || useApp.getState().heldUnread[channelId] || !chatVisible(useApp.getState(), channelId)) return;
  clearChannelBadges(channelId);
  if ((latestMessage.get(channelId) ?? 0) <= (acked.get(channelId) ?? 0)) return;
  // Junta vários avisos seguidos (conversa rápida) num só.
  if (ackTimers.has(channelId)) return;
  ackTimers.set(
    channelId,
    window.setTimeout(() => {
      ackTimers.delete(channelId);
      const latest = latestMessage.get(channelId) ?? 0;
      if (latest <= (acked.get(channelId) ?? 0)) return;
      acked.set(channelId, latest);
      void api(`/channels/${channelId}/ack`, { method: 'POST', body: { messageId: latest } }).catch((err) =>
        console.warn('[lidas] ack', err),
      );
    }, 400),
  );
}
const ackTimers = new Map<string, number>();

// Voltar para a aba marca como lido o canal que está aberto.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const s = useApp.getState();
  const active = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
  if (active) markRead(active);
});

function applyMessage(m: Message) {
  latestMessage.set(m.channelId, Math.max(latestMessage.get(m.channelId) ?? 0, m.id));
  if (m.author.id === useApp.getState().me?.id) acked.set(m.channelId, Math.max(acked.get(m.channelId) ?? 0, m.id));
  useApp.setState((s) => {
    const next: Partial<AppState> = {};
    const cur = s.messages[m.channelId];
    if (cur) next.messages = { ...s.messages, [m.channelId]: { ...cur, items: mergeMessages(cur.items, [m]) } };

    const activeChannel = s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined;
    // Com a aba escondida, a mensagem fica como não lida até a pessoa voltar.
    const seen = activeChannel === m.channelId && !document.hidden && chatVisible(s, m.channelId);
    // O canal de promoções não mostra mensagens (um aviso automático pode cair nele): nada de não lido.
    const deals = !!s.details[m.serverId]?.channels.find((c) => c.id === m.channelId)?.gameDeals;
    if (m.author.id !== s.me?.id && !seen && !deals) {
      next.unread = { ...s.unread, [m.channelId]: m.serverId };
      if (mentionsUser(m, s.me, s.details[m.serverId])) {
        const cur = s.mentions[m.channelId]?.count ?? 0;
        next.mentions = { ...s.mentions, [m.channelId]: { serverId: m.serverId, count: cur + 1 } };
      }
    }
    const typers = s.typing[m.channelId];
    if (typers?.[m.author.id]) {
      const t = { ...typers };
      delete t[m.author.id];
      next.typing = { ...s.typing, [m.channelId]: t };
    }
    return next;
  });
  const s = useApp.getState();
  if (s.activeServerId && s.activeChannelByServer[s.activeServerId] === m.channelId && chatVisible(s, m.channelId) && !isBlocked(m.author.id)) playMessageEffect(m);
}

function applyMessageUpdate(m: Message) {
  useApp.setState((s) => {
    const cur = s.messages[m.channelId];
    if (!cur) return s;
    return setChannelMessages(s, m.channelId, { items: cur.items.map((x) => (x.id === m.id ? m : x)) });
  });
}

function applyMessageDelete(id: number, channelId: string) {
  useApp.setState((s) => {
    const cur = s.messages[channelId];
    const next: Partial<AppState> = {};
    if (cur) Object.assign(next, setChannelMessages(s, channelId, { items: cur.items.filter((x) => x.id !== id) }));
    if (s.replying[channelId]?.message.id === id) {
      const replying = { ...s.replying };
      delete replying[channelId];
      next.replying = replying;
    }
    return next;
  });
}

function applyBulkDelete(ids: number[], channelId: string) {
  const gone = new Set(ids);
  useApp.setState((s) => {
    const cur = s.messages[channelId];
    const next: Partial<AppState> = {};
    if (cur) Object.assign(next, setChannelMessages(s, channelId, { items: cur.items.filter((x) => !gone.has(x.id)) }));
    const replying = s.replying[channelId];
    if (replying && gone.has(replying.message.id)) {
      const r = { ...s.replying };
      delete r[channelId];
      next.replying = r;
    }
    return next;
  });
  dropSelected(ids);
}

/** MD5: apaga as mensagens selecionadas de um canal; devolve quantas sumiram. */
export async function bulkDeleteMessages(channelId: string, ids: number[]): Promise<number> {
  const { deleted } = await api<{ deleted: number }>(`/channels/${channelId}/messages/bulk-delete`, { method: 'POST', body: { ids } });
  applyBulkDelete(ids, channelId);
  return deleted;
}

export async function sendMessage(
  channelId: string,
  content: string,
  reply?: { messageId: number; mention: boolean } | null,
  files: PendingFile[] = [],
  onProgress?: (loaded: number, total: number) => void,
) {
  // Envia os arquivos um por um; se algum falhar, desiste dos já enviados e nada é publicado.
  const total = files.reduce((n, f) => n + f.file.size, 0);
  let done = 0;
  const uploaded: Attachment[] = [];
  try {
    for (const f of files) {
      uploaded.push(
        await uploadFile<Attachment>(`/channels/${channelId}/attachments`, f.file, (loaded) =>
          onProgress?.(done + loaded, total),
        ),
      );
      done += f.file.size;
    }
    const body = {
      content,
      ...(reply ? { replyTo: reply.messageId, replyMention: reply.mention } : {}),
      ...(uploaded.length ? { attachments: uploaded.map((a) => a.id) } : {}),
    };
    applyMessage(normalizeMessage(await api<Message>(`/channels/${channelId}/messages`, { method: 'POST', body })));
  } catch (err) {
    for (const a of uploaded) void api(`/attachments/${a.id}`, { method: 'DELETE' }).catch(() => {});
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Anexos ainda não enviados
// ---------------------------------------------------------------------------

let limits: { maxUploadBytes: number; maxAttachments: number } | null = null;
async function getLimits() {
  limits ??= await api<{ maxUploadBytes: number; maxAttachments: number }>('/limits').catch(() => ({
    maxUploadBytes: 30 * 1024 * 1024,
    maxAttachments: 10,
  }));
  return limits;
}

export async function addPendingFiles(channelId: string, files: File[]) {
  if (!files.length) return;
  const { maxUploadBytes, maxAttachments } = await getLimits();
  const current = useApp.getState().pendingFiles[channelId] ?? [];
  const tooBig = files.filter((f) => f.size > maxUploadBytes);
  const ok = files.filter((f) => f.size <= maxUploadBytes && f.size > 0);
  const room = Math.max(0, maxAttachments - current.length);
  if (tooBig.length) {
    const mb = Math.round(maxUploadBytes / 1024 / 1024);
    toast(
      tooBig.length === 1
        ? `"${tooBig[0]!.name}" passa do limite de ${mb} MB.`
        : `${tooBig.length} arquivos passam do limite de ${mb} MB.`,
    );
  } else if (ok.length > room) {
    toast(`Dá para anexar no máximo ${maxAttachments} arquivos por mensagem.`);
  }
  const added: PendingFile[] = ok.slice(0, room).map((file) => ({
    key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    file,
    preview: /^image\/(png|jpeg|gif|webp|avif)$/.test(file.type) ? URL.createObjectURL(file) : null,
  }));
  if (!added.length) return;
  useApp.setState((s) => ({
    pendingFiles: { ...s.pendingFiles, [channelId]: [...(s.pendingFiles[channelId] ?? []), ...added] },
  }));
}

export function removePendingFile(channelId: string, key: string) {
  useApp.setState((s) => {
    const list = s.pendingFiles[channelId] ?? [];
    for (const f of list) if (f.key === key && f.preview) URL.revokeObjectURL(f.preview);
    return { pendingFiles: { ...s.pendingFiles, [channelId]: list.filter((f) => f.key !== key) } };
  });
}

export function clearPendingFiles(channelId: string) {
  useApp.setState((s) => {
    for (const f of s.pendingFiles[channelId] ?? []) if (f.preview) URL.revokeObjectURL(f.preview);
    const pendingFiles = { ...s.pendingFiles };
    delete pendingFiles[channelId];
    return { pendingFiles };
  });
}

export async function editMessage(id: number, content: string) {
  applyMessageUpdate(normalizeMessage(await api<Message>(`/messages/${id}`, { method: 'PATCH', body: { content } })));
}

function applyReactions(channelId: string, id: number, reactions: Reaction[]) {
  useApp.setState((s) => {
    const cur = s.messages[channelId];
    if (!cur) return s;
    return setChannelMessages(s, channelId, {
      items: cur.items.map((x) => (x.id === id ? { ...x, reactions } : x)),
    });
  });
}

/** Coloca ou tira a minha reação com este emoji. */
export async function toggleReaction(m: Message, emoji: string) {
  const me = useApp.getState().me?.id;
  const mine = !!me && m.reactions.some((r) => r.emoji === emoji && r.userIds.includes(me));
  const path = `/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`;
  try {
    applyReactions(m.channelId, m.id, await api<Reaction[]>(path, { method: mine ? 'DELETE' : 'PUT' }));
  } catch (err) {
    toast(errorMessage(err));
  }
}

export function confirmClearReactions(m: Message) {
  openModal({
    type: 'confirm',
    title: 'Limpar reações',
    message: 'Remover todas as reações desta mensagem?',
    confirmLabel: 'Limpar',
    danger: true,
    onConfirm: async () => {
      applyReactions(m.channelId, m.id, await api<Reaction[]>(`/messages/${m.id}/reactions`, { method: 'DELETE' }));
    },
  });
}

export function confirmDeleteMessage(m: Message) {
  openModal({
    type: 'confirm',
    title: 'Apagar mensagem',
    message: 'Tem certeza que deseja apagar esta mensagem? Isso não pode ser desfeito.',
    confirmLabel: 'Apagar',
    danger: true,
    onConfirm: async () => {
      await api(`/messages/${m.id}`, { method: 'DELETE' });
      applyMessageDelete(m.id, m.channelId);
    },
  });
}

export function emitTyping(channelId: string) {
  getSocket()?.emit('typing', { channelId });
}

// ---------------------------------------------------------------------------
// Perfil
// ---------------------------------------------------------------------------

/** Nome/foto de alguém mudou: atualiza eu mesmo, os membros e os autores das mensagens. */
function applyUserUpdate(user: User) {
  useApp.setState((s) => {
    const details = Object.fromEntries(
      Object.entries(s.details).map(([id, d]) => [
        id,
        d.members.some((m) => m.id === user.id)
          ? {
              ...d,
              members: sortMembers(
                d.members.map((m) =>
                  m.id === user.id
                    ? { ...m, ...user, displayName: m.nickname ?? user.displayName, globalName: user.displayName }
                    : m,
                ),
              ),
            }
          : d,
      ]),
    );
    const rel = s.relationships[user.id];
    const relationships = rel ? { ...s.relationships, [user.id]: { ...rel, user: { ...rel.user, ...user } } } : s.relationships;
    const dms = s.dms.map((d) => {
      const set = <T extends { id: string }>(u: T) => (u.id === user.id ? { ...u, ...user } : u);
      return { ...d, recipient: set(d.recipient), group: d.group ? { ...d.group, recipients: d.group.recipients.map(set) } : d.group };
    });
    const me = s.me?.id === user.id ? { ...s.me, ...user } : s.me;
    if (s.dms.length) details[DM_SERVER] = buildDmDetails(dms, me, s.details[DM_SERVER]?.voice);
    return { me, details, relationships, dms };
  });
}

export async function updateProfile(displayName: string) {
  applyUserUpdate(await api<User>('/me', { method: 'PATCH', body: { displayName } }));
}

/** `image` já vem recortada (ImageCropper), menos o GIF. */
export async function uploadAvatar(image: Blob) {
  // U7: GIF vai como veio para continuar animado (o recorte redondo é feito na exibição).
  if (image.type === 'image/gif' && image.size > 8 * 1024 * 1024) throw new Error('GIF grande demais para foto de perfil (máximo de 8 MB).');
  applyUserUpdate(await api<User>('/me/avatar', { method: 'PUT', file: image }));
}

export async function removeAvatar() {
  applyUserUpdate(await api<User>('/me/avatar', { method: 'DELETE' }));
}

// ---------------------------------------------------------------------------
// Cargos e moderação
// ---------------------------------------------------------------------------

export type RolePatch = Partial<Pick<Role, 'name' | 'color' | 'permissions' | 'hoist' | 'mentionable'>>;

export async function createRole(serverId: string, patch: RolePatch = {}): Promise<Role> {
  return api<Role>(`/servers/${serverId}/roles`, { method: 'POST', body: patch });
}

export async function updateRole(roleId: string, patch: RolePatch): Promise<Role> {
  return api<Role>(`/roles/${roleId}`, { method: 'PATCH', body: patch });
}

export async function deleteRole(roleId: string) {
  await api(`/roles/${roleId}`, { method: 'DELETE' });
}

export async function moveRole(serverId: string, roleId: string, direction: 'up' | 'down') {
  const { roles } = await api<{ roles: Role[] }>(`/roles/${roleId}/move`, { method: 'POST', body: { direction } });
  updateDetails(serverId, (d) => ({ ...d, roles }));
}

function applyNickname(serverId: string, userId: string, nickname: string | null) {
  updateDetails(serverId, (d) => ({
    ...d,
    members: sortMembers(
      d.members.map((m) => (m.id === userId ? { ...m, nickname, displayName: nickname ?? m.globalName } : m)),
    ),
  }));
}

export async function setNickname(serverId: string, userId: string, nickname: string | null) {
  const res = await api<{ nickname: string | null }>(`/servers/${serverId}/members/${userId}/nickname`, {
    method: 'PATCH',
    body: { nickname },
  });
  applyNickname(serverId, userId, res.nickname);
}

export async function setMemberRoles(serverId: string, userId: string, roleIds: string[]) {
  const res = await api<{ roleIds: string[] }>(`/servers/${serverId}/members/${userId}/roles`, {
    method: 'PUT',
    body: { roleIds },
  });
  updateDetails(serverId, (d) => ({
    ...d,
    members: d.members.map((m) => (m.id === userId ? { ...m, roleIds: res.roleIds } : m)),
  }));
}

export async function kickMember(serverId: string, userId: string) {
  await api(`/servers/${serverId}/members/${userId}`, { method: 'DELETE' });
}

export async function banMember(serverId: string, userId: string, reason?: string, deleteHours = 0) {
  await api(`/servers/${serverId}/bans`, {
    method: 'POST',
    body: { userId, reason: reason || undefined, ...(deleteHours ? { deleteHours } : {}) },
  });
}

/** Registro de auditoria: `before` é o id da última entrada já carregada. */
export async function listAuditLog(serverId: string, f: { before?: string; actorId?: string; action?: string } = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v);
  return api<AuditPage>(`/servers/${serverId}/audit-log${qs.size ? `?${qs}` : ''}`);
}

export async function getServerInsights(serverId: string, days: 1 | 7 | 30) {
  return api<ServerInsights>(`/servers/${serverId}/insights?days=${days}`);
}

export async function listBans(serverId: string): Promise<Ban[]> {
  return api<Ban[]>(`/servers/${serverId}/bans`);
}

export async function unbanMember(serverId: string, userId: string) {
  await api(`/servers/${serverId}/bans/${userId}`, { method: 'DELETE' });
}

export async function moderateVoice(
  serverId: string,
  userId: string,
  body: { mute?: boolean; deaf?: boolean; channelId?: string },
) {
  return api<{ serverMuted: boolean; serverDeafened: boolean }>(`/servers/${serverId}/members/${userId}/voice`, {
    method: 'PATCH',
    body,
  });
}

/** Castigo (MD1): `until` em ms, ou null para tirar. */
export async function setMemberTimeout(serverId: string, userId: string, until: number | null) {
  const res = await api<{ timeoutUntil: number | null }>(`/servers/${serverId}/members/${userId}/timeout`, {
    method: 'PATCH',
    body: { until },
  });
  applyTimeout(serverId, userId, res?.timeoutUntil ?? until);
}

export function applyTimeout(serverId: string, userId: string, timeoutUntil: number | null) {
  updateDetails(serverId, (d) => ({
    ...d,
    members: d.members.map((m) => (m.id === userId ? { ...m, timeoutUntil } : m)),
  }));
}

export async function disconnectMember(serverId: string, userId: string) {
  await api(`/servers/${serverId}/members/${userId}/disconnect`, { method: 'POST' });
}

// ---------------------------------------------------------------------------
// Amigos (D2)
// ---------------------------------------------------------------------------

export async function loadRelationships() {
  try {
    const list = await api<Relationship[]>('/me/relationships');
    useApp.setState({ relationships: Object.fromEntries(list.map((r) => [r.user.id, r])) });
  } catch (err) {
    console.warn('[amigos]', err);
  }
}

function setRelationship(rel: Relationship) {
  useApp.setState((s) => ({ relationships: { ...s.relationships, [rel.user.id]: rel } }));
}

function dropRelationship(userId: string) {
  useApp.setState((s) => {
    if (!s.relationships[userId]) return s;
    const relationships = { ...s.relationships };
    delete relationships[userId];
    return { relationships };
  });
}

/** Pedido pelo nome de usuário (com ou sem @). Se a pessoa já tinha pedido, vira amizade. */
export async function sendFriendRequest(username: string) {
  const rel = await api<Relationship>('/me/relationships', { method: 'POST', body: { username } });
  setRelationship(rel);
  return rel;
}

export async function acceptFriend(userId: string) {
  setRelationship(await api<Relationship>(`/me/relationships/${userId}`, { method: 'PUT' }));
}

/** Desfaz amizade, cancela pedido enviado ou recusa pedido recebido. */
export async function removeRelationship(userId: string) {
  await api(`/me/relationships/${userId}`, { method: 'DELETE' });
  dropRelationship(userId);
}

// ---------------------------------------------------------------------------
// Mensagens diretas (D1)
// ---------------------------------------------------------------------------

/** O servidor manda serverId null nas conversas privadas; aqui elas usam o id local. */
function normalizeMessage(m: Message): Message {
  return m.serverId ? m : { ...m, serverId: DM_SERVER };
}

/** Tudo que só a conversa privada pode (espelho de DM_PERMISSIONS do servidor). */
const DM_PERMS = Perm.VIEW_CHANNEL | Perm.SEND_MESSAGES | Perm.ADD_REACTIONS | Perm.ATTACH_FILES | Perm.CONNECT | Perm.SPEAK | Perm.VIDEO;

/** "Servidor" local das conversas: um canal por conversa e as duas pessoas como membros. */
function buildDmDetails(
  dms: DirectMessage[],
  me: User | null,
  voice: Record<string, VoiceParticipant[]> = {},
): ServerDetails {
  const asMember = (u: User & { status?: Presence }, online: boolean): Member => ({
    ...u,
    nickname: null,
    globalName: u.displayName,
    online,
    joinedAt: 0,
    roleIds: [],
  });
  const members = new Map<string, Member>();
  if (me) members.set(me.id, asMember(me, true));
  for (const d of dms) {
    for (const u of d.group?.recipients ?? [d.recipient]) members.set(u.id, asMember(u, u.online));
  }
  return {
    server: { id: DM_SERVER, name: 'Mensagens diretas', ownerId: '', iconUrl: null, createdAt: 0 },
    channels: dms.map((d) => ({
      id: d.id,
      serverId: DM_SERVER,
      name: dmTitle(d),
      type: 'dm' as const,
      position: 0,
      topic: null,
      parentId: null,
      overwrites: [],
    })),
    roles: [
      { id: `${DM_SERVER}:everyone`, serverId: DM_SERVER, name: '@everyone', color: null, position: 0, permissions: DM_PERMS, hoist: false, mentionable: false, isDefault: true },
    ],
    members: [...members.values()],
    voice,
  };
}

function setDms(dms: DirectMessage[]) {
  const sorted = [...dms].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  useApp.setState((s) => ({ dms: sorted, details: { ...s.details, [DM_SERVER]: buildDmDetails(sorted, s.me, s.details[DM_SERVER]?.voice) } }));
}

export async function loadDms() {
  try {
    const [dms, voice] = await Promise.all([
      api<DirectMessage[]>('/me/dms'),
      api<Record<string, VoiceParticipant[]>>('/me/dms/voice'),
    ]);
    setDms(dms);
    updateDetails(DM_SERVER, (d) => ({ ...d, voice }));
  } catch (err) {
    console.warn('[conversas]', err);
  }
}

function upsertDm(dm: DirectMessage) {
  setDms([dm, ...useApp.getState().dms.filter((d) => d.id !== dm.id)]);
}

function removeDmLocal(id: string) {
  const s = useApp.getState();
  setDms(s.dms.filter((d) => d.id !== id));
  if (s.activeServerId === DM_SERVER && s.activeChannelByServer[DM_SERVER] === id) goHome();
}

/** Mensagem nova numa conversa: sobe para o topo da lista. */
function bumpDm(channelId: string, messageId: number, at: number) {
  const dms = useApp.getState().dms;
  const dm = dms.find((d) => d.id === channelId);
  if (!dm) {
    void loadDms();
    return;
  }
  setDms(dms.map((d) => (d.id === channelId ? { ...d, lastMessageId: messageId, lastActivityAt: Math.max(d.lastActivityAt, at) } : d)));
}

export function openDm(channelId: string) {
  writeLocal(LAST_SERVER_KEY, HOME);
  selectChannel(DM_SERVER, channelId);
}

/** Abre (ou cria) a conversa com alguém e vai para ela (`open: false`: só garante que ela existe). */
export async function startDm(userId: string, { open = true }: { open?: boolean } = {}) {
  const dm = await api<DirectMessage>('/me/dms', { method: 'POST', body: { userId } });
  upsertDm(dm);
  if (open) openDm(dm.id);
  return dm;
}

/** Tira a conversa da lista (o histórico continua e ela volta com a próxima mensagem). */
export async function closeDm(channelId: string) {
  await api(`/me/dms/${channelId}`, { method: 'DELETE' });
  removeDmLocal(channelId);
}

/** Bloquear (D3): desfaz amizade e pedidos; a pessoa não manda mais pedido nem mensagem direta. */
export async function blockUser(userId: string) {
  setRelationship(await api<Relationship>(`/me/relationships/${userId}/block`, { method: 'POST' }));
}

/** A pessoa está bloqueada por mim? */
export const isBlocked = (userId: string) => useApp.getState().relationships[userId]?.kind === 'blocked';

// ---------------------------------------------------------------------------
// Chamada privada (D5)
// ---------------------------------------------------------------------------

let ringTimer: number | undefined;
let ringStop: number | undefined;

function startRinging() {
  window.clearInterval(ringTimer);
  window.clearTimeout(ringStop);
  // Não perturbe: aparece o aviso, mas sem som.
  const ring = () => {
    if (!isDoNotDisturb()) playSound('ring');
  };
  ring();
  ringTimer = window.setInterval(ring, 2500);
  // Ninguém atendeu em 45 s: para de tocar (a chamada continua para quem ligou).
  ringStop = window.setTimeout(() => stopIncomingCall(), 45_000);
}

function stopIncomingCall(channelId?: string) {
  const current = useApp.getState().incomingCall;
  if (channelId && current?.channelId !== channelId) return;
  window.clearInterval(ringTimer);
  window.clearTimeout(ringStop);
  useApp.setState({ incomingCall: null });
}

/** Ligar ou atender: entra na chamada da conversa e abre a conversa. */
export async function startDmCall(channelId: string) {
  stopIncomingCall(channelId);
  openDm(channelId);
  await joinVoice(DM_SERVER, channelId);
}

export function declineDmCall(channelId: string) {
  stopIncomingCall(channelId);
  getSocket()?.emit('call:decline', { channelId });
}

// ---------------------------------------------------------------------------
// Conta: senha e sessões (A2)
// ---------------------------------------------------------------------------

export interface SessionInfo {
  id: string;
  current: boolean;
  device: string;
  /** modo TV: uma TV conectada pelo código */
  tv?: boolean;
  ip: string | null;
  createdAt: number;
  lastSeenAt: number;
}

export const listSessions = () => api<SessionInfo[]>('/auth/sessions');

export async function endSession(id: string) {
  await api(`/auth/sessions/${id}`, { method: 'DELETE' });
}

export async function endOtherSessions() {
  return api<{ ended: number }>('/auth/sessions', { method: 'DELETE' });
}

/** A3: troca o nome de usuário (@), confirmando a senha. */
export async function changeUsername(username: string, password: string) {
  applyUserUpdate(await api<User>('/auth/username', { method: 'POST', body: { username, password } }));
}

/** A5: desativa a conta (volta ao entrar de novo) e sai. */
export async function disableAccount(password: string) {
  await api('/auth/account/disable', { method: 'POST', body: { password } });
  logout({ remote: false });
  toast('Conta desativada. Para reativar, é só entrar de novo.');
}

/** A5: exclui a conta para sempre e sai. */
export async function deleteAccount(password: string) {
  await api('/auth/account/delete', { method: 'POST', body: { password } });
  logout({ remote: false });
  toast('Sua conta foi excluída.');
}

/**
 * Troca a senha; devolve quantas outras sessões foram encerradas. Conta sem senha (A6, criada pelo
 * Google/GitHub) define a primeira sem informar a atual.
 */
export async function changePassword(current: string, next: string): Promise<number> {
  const res = await api<{ endedSessions: number; token?: string }>('/auth/password', {
    method: 'POST',
    body: { current: current || undefined, next },
  });
  // Token antigo (de antes das sessões): o servidor manda um novo para este aparelho.
  if (res.token) setToken(res.token);
  useApp.setState((s) => ({ account: { ...s.account, hasPassword: true } }));
  return res.endedSessions;
}

// --- E-mail e recuperação de senha (A1) ---------------------------------------------

const VERIFY_PARAM = 'verify';
export const RESET_PARAM = 'reset';

function takeParam(name: string): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get(name);
  if (!value) return null;
  url.searchParams.delete(name);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return value;
}

/** Link de confirmação do e-mail: funciona logado ou não (pode abrir em outro aparelho). */
async function consumeVerifyParam() {
  const token = takeParam(VERIFY_PARAM);
  if (!token) return;
  try {
    const res = await api<{ email: string }>('/auth/email/verify', { method: 'POST', body: { token } });
    toast(`E-mail ${res.email} confirmado.`);
  } catch (err) {
    toast(errorMessage(err));
  }
}

/** Token do link "redefinir senha", se a página abriu por ele. */
export const readResetParam = () => new URLSearchParams(window.location.search).get(RESET_PARAM);
export const clearResetParam = () => void takeParam(RESET_PARAM);

/** Passo 1 (A1): pede um código de confirmação para o e-mail informado (serve também de reenvio). */
export async function requestEmailCode(email: string) {
  await api('/auth/email/code', { method: 'POST', body: { email } });
}

/** Passo 2 (A1): confirma o código e vincula o e-mail à conta. */
export async function confirmEmailCode(code: string) {
  const res = await api<AccountEmail>('/auth/email/confirm', { method: 'POST', body: { code } });
  useApp.setState({ account: { email: res.email, emailVerified: res.emailVerified, emailEnabled: res.emailEnabled, hasPassword: res.hasPassword } });
}

export async function forgotPassword(login: string) {
  await api('/auth/forgot', { method: 'POST', body: { login } });
}

/** Define a nova senha pelo link; todas as sessões caem e esta entra com a conta. */
export async function resetPassword(token: string, password: string) {
  const res = await api<{ token: string; user: SelfUser }>('/auth/reset', { method: 'POST', body: { token, password } });
  clearResetParam();
  if (useApp.getState().me) logout({ remote: false });
  setToken(res.token);
  await startSession(res.user, res.token);
}

// --- Entrar com Google e GitHub (A6) ------------------------------------------------
//
// A página pede ao servidor o endereço do provedor e um segredo (verifier), que guarda aqui. Depois do
// Google/GitHub, o servidor devolve um código de uso único: na web por /?oauth=código; no app desktop,
// pelo navegador do sistema, que abre o link concord://oauth e o app chama window.__concordOAuth. Só
// esta página, com o segredo, troca o código pela sessão.

const OAUTH_KEY = 'concord.oauth';
type OAuthIntent = 'login' | 'link';
/** steam: só conecta (conquistas no perfil); a espera e o aviso ficam com web/src/steam.ts */
type PendingOAuth = { provider: OAuthProvider | 'steam'; intent: OAuthIntent; verifier: string; at: number; invite?: string };
/** Cópia em memória, se o sessionStorage não estiver disponível. */
let pendingOAuth: PendingOAuth | null = null;

function readPendingOAuth(): PendingOAuth | null {
  let p = pendingOAuth;
  try {
    const raw = sessionStorage.getItem(OAUTH_KEY);
    if (raw) p = JSON.parse(raw) as PendingOAuth;
  } catch {
    /* fica com a cópia em memória */
  }
  // O servidor descarta a entrada em 10 minutos.
  return p && Date.now() - p.at < 15 * 60_000 ? p : null;
}

function writePendingOAuth(p: PendingOAuth | null) {
  pendingOAuth = p;
  try {
    if (p) sessionStorage.setItem(OAUTH_KEY, JSON.stringify(p));
    else sessionStorage.removeItem(OAUTH_KEY);
  } catch {
    /* só em memória */
  }
}

/** Dentro de um app (desktop ou Android), e não no navegador. */
const inNativeApp = () =>
  '__CONCORD_DESKTOP__' in window || '__CONCORD_ANDROID__' in window || 'ConcordAndroid' in window || '__TAURI_INTERNALS__' in window;

/**
 * Nos apps, só quem recebe a volta pelo link concord:// (o app desktop novo marca __CONCORD_OAUTH__)
 * consegue terminar a entrada. O app Android ainda não: o Google também não deixa entrar dentro dele.
 */
export const oauthAvailable = () => !inNativeApp() || '__CONCORD_OAUTH__' in window;

/** Erro na entrada: na tela de entrada (login) ou em aviso (conectar, já logado). */
function reportOAuthError(intent: OAuthIntent, message: string) {
  if (intent === 'login') useOAuth.setState({ error: message });
  else toast(message);
}

/** Quais botões mostrar (Google, GitHub): os que o servidor tem configurados. */
export async function loadOAuthProviders() {
  if (useOAuth.getState().providers) return;
  try {
    const res = await api<{ providers: OAuthProvider[] }>('/auth/oauth/providers');
    useOAuth.setState({ providers: res.providers });
  } catch {
    useOAuth.setState({ providers: [] });
  }
}

/** Vai para o Google/GitHub. No app desktop, abre no navegador padrão e fica esperando a volta. */
export async function startOAuth(provider: OAuthProvider | 'steam', intent: OAuthIntent = 'login') {
  captureServerInvite();
  const invite = readSignupInvite() ?? undefined;
  const desktop = inNativeApp();
  const res = await api<{ url: string; verifier: string }>(`/auth/oauth/${provider}/begin`, {
    method: 'POST',
    body: { intent, client: desktop ? 'desktop' : 'web' },
  });
  writePendingOAuth({ provider, intent, verifier: res.verifier, at: Date.now(), invite });
  if (provider === 'steam') useSteam.setState({ waiting: desktop });
  else useOAuth.setState({ error: null, waiting: desktop ? provider : null });
  // No app, sair do servidor abre o navegador padrão em vez de trocar a página (o Google não deixa
  // entrar dentro de apps); na web, a página vai para o provedor e volta com /?oauth=.
  window.location.assign(res.url);
}

/** App desktop: desiste de esperar o navegador. */
export function cancelOAuthWait() {
  writePendingOAuth(null);
  useOAuth.setState({ waiting: null });
  useSteam.setState({ waiting: false });
}

/** Troca o código que voltou do provedor pela sessão (entrar) ou pela conta conectada. */
async function finishOAuth(code: string) {
  const pending = readPendingOAuth();
  writePendingOAuth(null);
  useOAuth.setState({ waiting: null, error: null });
  useSteam.setState({ waiting: false });
  if (!pending) throw new Error('Esta entrada não foi começada nesta janela. Tente de novo.');
  if (pending.provider === 'steam') {
    await api('/auth/oauth/finish', { method: 'POST', body: { code, verifier: pending.verifier } });
    toast('Steam conectada. Buscando seus jogos e conquistas…');
    void loadSteam({ untilSynced: true });
    return;
  }
  const name = OAUTH_NAMES[pending.provider];
  if (pending.intent === 'link') {
    await api('/auth/oauth/finish', { method: 'POST', body: { code, verifier: pending.verifier } });
    toast(`${name} conectado. Agora você também pode entrar com ele.`);
    void loadLinkedAccounts().catch(() => {});
    return;
  }
  const res = await api<{ token: string; user: SelfUser; created?: boolean; reactivated?: boolean }>('/auth/oauth/finish', {
    method: 'POST',
    body: { code, verifier: pending.verifier, invite: pending.invite ?? readSignupInvite() ?? undefined },
  });
  if (res.created) clearSignupInvite();
  if (useApp.getState().me) logout({ remote: false });
  setToken(res.token);
  await startSession(res.user, res.token);
  if (res.created) toast(`Conta criada com o ${name}. Seu nome de usuário é @${res.user.username} (dá para trocar em Conta e segurança).`);
  else if (res.reactivated) toast('Que bom te ver de volta! Sua conta foi reativada.');
}

function takeOAuthRedirect(): { code: string } | { error: string } | null {
  const error = takeParam('oauth_error');
  const code = takeParam('oauth');
  if (error) return { error };
  return code ? { code } : null;
}

/** App desktop: o navegador devolve pelo link concord://oauth e o app chama esta função. */
function installDesktopOAuth() {
  if (!inNativeApp()) return;
  (window as unknown as { __concordOAuth?: (r: { code?: string | null; error?: string | null }) => void }).__concordOAuth = (r) => {
    const pending = readPendingOAuth();
    if (!pending) {
      if (r.code) toast('Esta entrada não foi começada neste app. Tente de novo.');
      return;
    }
    if (r.error || !r.code) {
      cancelOAuthWait();
      reportOAuthError(pending.intent, r.error || 'Não deu para entrar. Tente de novo.');
      return;
    }
    void finishOAuth(r.code).catch((err) => reportOAuthError(pending.intent, errorMessage(err)));
  };
}

/** Contas do Google/GitHub conectadas (Conta e segurança). */
export async function loadLinkedAccounts() {
  const res = await api<{ providers: OAuthProvider[]; accounts: LinkedAccount[] }>('/auth/oauth/accounts');
  useOAuth.setState({ providers: res.providers, linked: res.accounts });
}

export async function unlinkAccount(provider: OAuthProvider) {
  await api(`/auth/oauth/accounts/${provider}`, { method: 'DELETE' });
  useOAuth.setState((s) => ({ linked: s.linked?.filter((a) => a.provider !== provider) ?? null }));
}

/** Tira as prévias de links de uma mensagem (M7); o servidor manda a mensagem atualizada. */
export async function removeEmbeds(messageId: number) {
  await api(`/messages/${messageId}/embeds`, { method: 'DELETE' });
}

// --- Mensagens fixadas (M8) ----------------------------------------------------------

export async function loadPins(channelId: string): Promise<Message[]> {
  return (await api<Message[]>(`/channels/${channelId}/pins`)).map(normalizeMessage);
}

export async function setPinned(message: Message, pinned: boolean) {
  await api(`/channels/${message.channelId}/pins/${message.id}`, { method: pinned ? 'PUT' : 'DELETE' });
}

// --- Link para mensagem (M10) --------------------------------------------------------

const MESSAGE_LINK = /^\/m\/([^/]+)\/([^/]+)\/(\d+)\/?$/;

export const messageLink = (m: Pick<Message, 'serverId' | 'channelId' | 'id'>) =>
  `${window.location.origin}/m/${encodeURIComponent(m.serverId)}/${m.channelId}/${m.id}`;

/** É um link de mensagem desta instância? Devolve as partes. */
export function parseMessageLink(href: string): { serverId: string; channelId: string; messageId: number } | null {
  try {
    const u = new URL(href, window.location.origin);
    if (u.origin !== window.location.origin) return null;
    const m = MESSAGE_LINK.exec(u.pathname);
    return m ? { serverId: decodeURIComponent(m[1]!), channelId: m[2]!, messageId: Number(m[3]) } : null;
  } catch {
    return null;
  }
}

/** Página aberta por um link de mensagem: vai até ela depois de entrar. */
function consumeMessageLinkPath() {
  const target = parseMessageLink(window.location.href);
  if (!target) return null;
  window.history.replaceState(null, '', '/' + window.location.search + window.location.hash);
  return target;
}

/** Carrega o histórico do canal até a mensagem (se preciso) e manda a lista rolar até ela. */
async function ensureLoadedUntil(channelId: string, messageId: number): Promise<boolean> {
  await ensureMessages(channelId);
  for (let tries = 0; tries < 3; tries++) {
    const cur = useApp.getState().messages[channelId];
    if (cur?.items.some((m) => m.id === messageId)) return true;
    if (cur && !cur.hasMore && cur.loaded) return false;
    if (cur?.loading) {
      await new Promise((r) => setTimeout(r, 300));
      continue;
    }
    const oldest = cur?.items[0];
    if (oldest && oldest.id < messageId) return false; // já passou: a mensagem não existe mais
    useApp.setState((s) => setChannelMessages(s, channelId, { loading: true }));
    try {
      const before = oldest ? `&before=${oldest.id}` : '';
      const res = await api<{ messages: Message[]; hasMore: boolean }>(`/channels/${channelId}/messages?until=${messageId}${before}`);
      const fresh = res.messages.map(normalizeMessage);
      useApp.setState((s) => {
        const existing = s.messages[channelId]?.items ?? [];
        return setChannelMessages(s, channelId, { items: mergeMessages(existing, fresh), hasMore: res.hasMore, loading: false, loaded: true });
      });
    } catch (err) {
      useApp.setState((s) => setChannelMessages(s, channelId, { loading: false }));
      throw err;
    }
  }
  return !!useApp.getState().messages[channelId]?.items.some((m) => m.id === messageId);
}

let jumpNonce = 0;
/** Abre o canal e rola até a mensagem, destacando-a. */
export async function goToMessage(serverId: string, channelId: string, messageId: number) {
  const s = useApp.getState();
  if (serverId === DM_SERVER) {
    if (!s.dms.some((d) => d.id === channelId)) {
      toast('Você não tem acesso a essa conversa.');
      return;
    }
    openDm(channelId);
  } else {
    if (!s.servers.some((x) => x.id === serverId)) {
      toast('Você não participa do servidor dessa mensagem.');
      return;
    }
    if (s.activeServerId !== serverId) await selectServer(serverId);
    const d = useApp.getState().details[serverId] ?? (await loadDetails(serverId));
    if (!d?.channels.some((c) => c.id === channelId)) {
      toast('Você não tem acesso ao canal dessa mensagem.');
      return;
    }
    selectChannel(serverId, channelId);
  }
  try {
    const found = await ensureLoadedUntil(channelId, messageId);
    if (!found) {
      toast('Essa mensagem não existe mais.');
      return;
    }
  } catch (err) {
    toast(errorMessage(err));
    return;
  }
  useApp.setState({ jumpTarget: { channelId, messageId, nonce: ++jumpNonce } });
}

// --- Busca (M9) ----------------------------------------------------------------------

export interface SearchParams {
  q?: string;
  authorId?: string;
  channelId?: string;
  mentions?: string;
  has?: 'file' | 'image' | 'link';
  before?: number;
  after?: number;
  sort?: 'new' | 'old';
}

export interface SearchResult {
  message: Message;
  before: Message | null;
  after: Message | null;
}

export async function searchMessages(serverId: string, params: SearchParams, page: number) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
  if (page) qs.set('page', String(page));
  const res = await api<{ total: number; capped: boolean; pageSize: number; results: SearchResult[] }>(
    `/servers/${serverId}/search?${qs.toString()}`,
  );
  return {
    ...res,
    results: res.results.map((r) => ({
      message: normalizeMessage(r.message),
      before: r.before ? normalizeMessage(r.before) : null,
      after: r.after ? normalizeMessage(r.after) : null,
    })),
  };
}

// --- Não lidas (M11) -----------------------------------------------------------------

/** Marca como não lida a partir desta mensagem (ela e as seguintes voltam a contar como novas). */
export async function markUnread(message: Message) {
  await api(`/channels/${message.channelId}/unread`, { method: 'POST', body: { messageId: message.id } });
}

/** Solta o "não lida" do canal aberto e marca como lido. */
export function releaseUnread(channelId: string) {
  useApp.setState((s) => {
    const heldUnread = { ...s.heldUnread };
    delete heldUnread[channelId];
    return { heldUnread };
  });
  markRead(channelId);
}

/** Apaga um anexo (imagem, vídeo, arquivo) de uma mensagem; se ela ficar vazia, some inteira. */
export async function removeAttachment(message: Message, attachmentId: string) {
  const res = await api<Message | { deleted: true }>(`/messages/${message.id}/attachments/${attachmentId}`, { method: 'DELETE' });
  if ('deleted' in res) return;
  applyMessageUpdate(normalizeMessage(res));
}

/** I2: marca um canal como lido até a mensagem mais nova (pelo menu de contexto). */
export async function markChannelRead(channelId: string) {
  useApp.setState((s) => {
    const heldUnread = { ...s.heldUnread };
    delete heldUnread[channelId];
    return { heldUnread };
  });
  await api(`/channels/${channelId}/ack`, { method: 'POST', body: {} });
  clearChannelBadges(channelId);
}

/** Marca todos os canais do servidor como lidos. */
export async function markServerRead(serverId: string) {
  await api(`/servers/${serverId}/ack`, { method: 'POST' });
}

/** Avisos do sistema (M12): canal e o que avisar. */
export async function updateSystemSettings(
  serverId: string,
  patch: { systemChannelId?: string | null; systemJoin?: boolean; afkChannelId?: string | null; afkTimeout?: number; soundMaxMs?: number },
) {
  applyServerUpdate(await api<ServerSummary>(`/servers/${serverId}`, { method: 'PATCH', body: patch }));
}

// ---------------------------------------------------------------------------
// Emojis personalizados (M13)
// ---------------------------------------------------------------------------

export const MAX_EMOJIS = 50;
const MAX_EMOJI_BYTES = 256 * 1024;

/** Nome sugerido a partir do arquivo: "Party Parrot!.gif" → "party_parrot". */
export function emojiNameFromFile(fileName: string) {
  const base = fileName.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const name = base.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  return name.length >= 2 ? name : 'emoji';
}

/** GIF pequeno vai como está (continua animado); o resto vira um quadrado de 128 px. */
export async function uploadEmoji(serverId: string, file: File, name: string) {
  const blob = file.type === 'image/gif' && file.size <= MAX_EMOJI_BYTES ? file : await squareImage(file, 128);
  if (blob.size > MAX_EMOJI_BYTES) throw new Error('Imagem grande demais para um emoji (máximo de 256 KB).');
  const emoji = await api<CustomEmoji>(`/servers/${serverId}/emojis?name=${encodeURIComponent(name)}`, { method: 'POST', file: blob });
  updateDetails(serverId, (d) => ({ ...d, emojis: [...(d.emojis ?? []).filter((e) => e.id !== emoji.id), emoji] }));
  return emoji;
}

export async function renameEmoji(emoji: CustomEmoji, name: string) {
  const updated = await api<CustomEmoji>(`/emojis/${emoji.id}`, { method: 'PATCH', body: { name } });
  updateDetails(emoji.serverId, (d) => ({ ...d, emojis: (d.emojis ?? []).map((e) => (e.id === updated.id ? updated : e)) }));
}

export async function deleteEmoji(emoji: CustomEmoji) {
  await api(`/emojis/${emoji.id}`, { method: 'DELETE' });
  updateDetails(emoji.serverId, (d) => ({ ...d, emojis: (d.emojis ?? []).filter((e) => e.id !== emoji.id) }));
}

// ---------------------------------------------------------------------------
// Sons do painel de sons (por servidor e por canal)
// ---------------------------------------------------------------------------

export interface SoundMeta {
  name: string;
  emoji: string | null;
  /** null = servidor todo */
  channelId: string | null;
  volume: number;
}

const putSound = (sound: CustomSound) =>
  updateDetails(sound.serverId, (d) => ({ ...d, sounds: [...(d.sounds ?? []).filter((s) => s.id !== sound.id), sound] }));

/** Envia o áudio (bytes crus) com os dados do som na URL, como os emojis. */
export async function uploadSound(serverId: string, file: Blob, meta: SoundMeta, durationMs: number) {
  const qs = new URLSearchParams({
    name: meta.name,
    emoji: meta.emoji ?? '',
    channelId: meta.channelId ?? '',
    volume: String(meta.volume),
    durationMs: String(Math.round(durationMs)),
  });
  const sound = await api<CustomSound>(`/servers/${serverId}/sounds?${qs}`, { method: 'POST', file });
  putSound(sound);
  return sound;
}

export async function updateSound(sound: CustomSound, patch: Partial<SoundMeta>) {
  const updated = await api<CustomSound>(`/sounds/${sound.id}`, { method: 'PATCH', body: patch });
  putSound(updated);
  return updated;
}

export async function deleteSound(sound: CustomSound) {
  await api(`/sounds/${sound.id}`, { method: 'DELETE' });
  updateDetails(sound.serverId, (d) => ({ ...d, sounds: (d.sounds ?? []).filter((s) => s.id !== sound.id) }));
}

// ---------------------------------------------------------------------------
// Caixa de menções (N4)
// ---------------------------------------------------------------------------

export interface MentionFilters {
  everyone: boolean;
  roles: boolean;
  thisServer: boolean;
}

export async function loadMentions(f: MentionFilters & { serverId?: string; before?: number }) {
  const qs = new URLSearchParams({ everyone: f.everyone ? '1' : '0', roles: f.roles ? '1' : '0' });
  if (f.serverId) qs.set('serverId', f.serverId);
  if (f.before) qs.set('before', String(f.before));
  const page = await api<{ messages: Message[]; hasMore: boolean }>(`/me/mentions?${qs}`);
  return { messages: page.messages.map(normalizeMessage), hasMore: page.hasMore };
}

export async function dismissMention(messageId: number) {
  await api(`/me/mentions/${messageId}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Grupos privados (D4)
// ---------------------------------------------------------------------------

export const MAX_GROUP = 10;

/** Nome da conversa: o do grupo, ou os nomes das pessoas. */
export function dmTitle(d: DirectMessage): string {
  if (!d.group) return d.recipient.displayName;
  if (d.group.name) return d.group.name;
  const names = d.group.recipients.map((u) => u.displayName);
  return names.length ? names.join(', ') : 'Grupo sem ninguém';
}

export async function createGroup(userIds: string[]) {
  const dm = await api<DirectMessage>('/me/groups', { method: 'POST', body: { userIds } });
  upsertDm(dm);
  openDm(dm.id);
}

export async function addToGroup(channelId: string, userIds: string[]) {
  for (const id of userIds) upsertDm(await api<DirectMessage>(`/me/groups/${channelId}/members/${id}`, { method: 'PUT' }));
}

export async function removeFromGroup(channelId: string, userId: string) {
  await api(`/me/groups/${channelId}/members/${userId}`, { method: 'DELETE' });
}

export async function leaveGroup(channelId: string) {
  const me = useApp.getState().me;
  if (!me) return;
  await api(`/me/groups/${channelId}/members/${me.id}`, { method: 'DELETE' });
  removeDmLocal(channelId);
}

export async function renameGroup(channelId: string, name: string) {
  upsertDm(await api<DirectMessage>(`/me/groups/${channelId}`, { method: 'PATCH', body: { name } }));
}

/** `image` já vem recortada (ImageCropper); `null` tira o ícone. */
export async function setGroupIcon(channelId: string, image: Blob | null) {
  const dm = image
    ? await api<DirectMessage>(`/me/groups/${channelId}/icon`, { method: 'PUT', file: image })
    : await api<DirectMessage>(`/me/groups/${channelId}/icon`, { method: 'DELETE' });
  upsertDm(dm);
}

export async function transferGroup(channelId: string, userId: string) {
  upsertDm(await api<DirectMessage>(`/me/groups/${channelId}/owner`, { method: 'PUT', body: { userId } }));
}

// ---------------------------------------------------------------------------
// Privacidade e solicitações de mensagem (D6)
// ---------------------------------------------------------------------------

export async function loadPrivacy(): Promise<Privacy> {
  return api<Privacy>('/me/privacy');
}

export async function savePrivacy(patch: Partial<Omit<Privacy, 'friendRequests'>> & { friendRequests?: Partial<Privacy['friendRequests']> }) {
  return api<Privacy>('/me/privacy', { method: 'PATCH', body: patch });
}

export async function acceptMessageRequest(channelId: string) {
  upsertDm(await api<DirectMessage>(`/me/dms/${channelId}/accept`, { method: 'POST' }));
}

// ---------------------------------------------------------------------------
// Cartão de perfil (U3)
// ---------------------------------------------------------------------------

const profileCache = new Map<string, { at: number; p: UserProfile }>();
const profileLoading = new Map<string, Promise<UserProfile>>();

export async function loadProfile(userId: string, fresh = false): Promise<UserProfile> {
  const hit = profileCache.get(userId);
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit.p;
  // Pré-carregamento e cartão pedindo ao mesmo tempo: um pedido só.
  const busy = !fresh && profileLoading.get(userId);
  if (busy) return busy;
  const job = api<UserProfile>(`/users/${userId}/profile`)
    .then((p) => {
      profileCache.set(userId, { at: Date.now(), p });
      return p;
    })
    .finally(() => {
      if (profileLoading.get(userId) === job) profileLoading.delete(userId);
    });
  profileLoading.set(userId, job);
  return job;
}

/**
 * O cartão guardado, na hora (sem esperar): o cartão já nasce com ele em vez de piscar vazio.
 * Pode estar vencido; quem usa atualiza por trás com `loadProfile`.
 */
export const peekProfile = (userId: string): UserProfile | null => profileCache.get(userId)?.p ?? null;

/** Esquece o cartão guardado (ex.: depois de dar uma insígnia a alguém). */
export const forgetProfile = (userId: string) => void profileCache.delete(userId);

/** U9: tema, decoração, efeito, estilo do nome e insígnias ocultas. */
export async function saveProfileStyle(style: ProfileStyle): Promise<ProfileStyle> {
  const saved = await api<ProfileStyle>('/me/profile-style', { method: 'PUT', body: style });
  const me = useApp.getState().me;
  if (me) profileCache.delete(me.id);
  return saved;
}

export async function saveProfileDetails(patch: { bio?: string; pronouns?: string; bannerColor?: string | null }) {
  await api('/me', { method: 'PATCH', body: patch });
  const me = useApp.getState().me;
  if (me) profileCache.delete(me.id);
}

/** `image` já vem recortada (ImageCropper), menos o GIF. */
export async function uploadBanner(image: Blob) {
  // GIF vai como veio para continuar animado (o recorte é feito na exibição, com cover).
  if (image.type === 'image/gif' && image.size > 8 * 1024 * 1024) throw new Error('GIF grande demais para o banner (máximo de 8 MB).');
  await api('/me/banner', { method: 'PUT', file: image });
  const me = useApp.getState().me;
  if (me) profileCache.delete(me.id);
}

export async function removeBanner() {
  await api('/me/banner', { method: 'DELETE' });
  const me = useApp.getState().me;
  if (me) profileCache.delete(me.id);
}

/** Foto do tema do perfil (Turbo): recortada no tamanho do cartão; GIF vai como veio (até 8 MB). */
export async function uploadThemeImage(file: File) {
  if (file.type === 'image/gif' && file.size > 8 * 1024 * 1024) throw new Error('GIF grande demais para o tema (máximo de 8 MB).');
  await api('/me/profile-background', { method: 'PUT', file: file.type === 'image/gif' ? file : await coverImage(file, 680, 960) });
  const me = useApp.getState().me;
  if (me) profileCache.delete(me.id);
}

export async function removeThemeImage() {
  await api('/me/profile-background', { method: 'DELETE' });
  const me = useApp.getState().me;
  if (me) profileCache.delete(me.id);
}

// ---------------------------------------------------------------------------
// Jogo favorito e música do perfil (Turbo)
// ---------------------------------------------------------------------------

const forgetMyProfile = () => {
  const me = useApp.getState().me;
  if (me) profileCache.delete(me.id);
};

/** Jogos que dá para escolher como favorito: os da Steam conectada e os que o app viu eu jogar. */
export const loadFavoriteGameOptions = () => api<FavoriteGameOptions>('/me/favorite-game/options');

export async function saveFavoriteGame(choice: { source: 'steam'; appid: number } | { source: 'app'; exe: string }): Promise<FavoriteGame> {
  const game = await api<FavoriteGame>('/me/favorite-game', { method: 'PUT', body: choice });
  forgetMyProfile();
  return game;
}

export async function removeFavoriteGame() {
  await api('/me/favorite-game', { method: 'DELETE' });
  forgetMyProfile();
}

/** Música do perfil (Turbo): link do YouTube, do YouTube Music ou de uma música do Spotify. */
export async function saveProfileMusic(url: string, start?: number): Promise<ProfileMusic> {
  const music = await api<ProfileMusic>('/me/profile-music', { method: 'PUT', body: { url, ...(start !== undefined ? { start } : {}) } });
  forgetMyProfile();
  return music;
}

/** Muda onde o trecho começa (e conta a duração que o player descobriu), sem trocar a música. */
export async function updateProfileMusic(patch: { start?: number; duration?: number }): Promise<ProfileMusic> {
  const music = await api<ProfileMusic>('/me/profile-music', { method: 'PATCH', body: patch });
  forgetMyProfile();
  return music;
}

export async function removeProfileMusic() {
  await api('/me/profile-music', { method: 'DELETE' });
  forgetMyProfile();
}

// ---------------------------------------------------------------------------
// Status personalizado (U4)
// ---------------------------------------------------------------------------

export type StatusDuration = '30m' | '1h' | '4h' | 'today' | 'never';

/** Quando o status some; "hoje" é a meia-noite no fuso de quem escolheu. */
export function statusExpiry(d: StatusDuration, now = new Date()): number | null {
  if (d === 'never') return null;
  if (d === 'today') {
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    return end.getTime();
  }
  return now.getTime() + { '30m': 30, '1h': 60, '4h': 240 }[d] * 60_000;
}

export async function setCustomStatus(text: string, emoji: string | null, duration: StatusDuration) {
  applyUserUpdate(
    await api<User>('/me/custom-status', { method: 'PUT', body: { text: text.trim(), emoji, expiresAt: statusExpiry(duration) } }),
  );
}

export async function clearCustomStatus() {
  applyUserUpdate(await api<User>('/me/custom-status', { method: 'DELETE' }));
}

/** O status ainda vale? (o servidor já tira os vencidos, mas a tela pode ficar aberta) */
export function liveStatus(u: { customStatus?: CustomStatus | null } | null | undefined): CustomStatus | null {
  const cs = u?.customStatus;
  if (!cs) return null;
  return cs.expiresAt !== null && cs.expiresAt <= Date.now() ? null : cs;
}

/** S8: passar o servidor para outro membro. */
export async function transferServer(serverId: string, userId: string, password: string) {
  // A6: conta sem senha (Google/GitHub) não manda senha.
  applyServerUpdate(await api<ServerSummary>(`/servers/${serverId}/owner`, { method: 'PUT', body: { userId, password: password || undefined } }));
}

// ---------------------------------------------------------------------------
// Filtro automático (MD6)
// ---------------------------------------------------------------------------

export async function listAutomod(serverId: string): Promise<AutomodRule[]> {
  return api<AutomodRule[]>(`/servers/${serverId}/automod`);
}

export async function saveAutomodRule(serverId: string, rule: Omit<AutomodRule, 'id' | 'createdAt'> & { id?: string }): Promise<AutomodRule> {
  const { id, ...body } = rule;
  return id
    ? api<AutomodRule>(`/servers/${serverId}/automod/${id}`, { method: 'PUT', body })
    : api<AutomodRule>(`/servers/${serverId}/automod`, { method: 'POST', body });
}

export async function deleteAutomodRule(serverId: string, ruleId: string) {
  await api(`/servers/${serverId}/automod/${ruleId}`, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Convites (S5)
// ---------------------------------------------------------------------------

export async function listInvites(serverId: string): Promise<Invite[]> {
  return api<Invite[]>(`/servers/${serverId}/invites`);
}

export async function createInvite(serverId: string, opts: { maxAge: number; maxUses: number; temporary: boolean }): Promise<Invite> {
  return api<Invite>(`/servers/${serverId}/invites`, { method: 'POST', body: opts });
}

export async function revokeInvite(code: string) {
  await api(`/invites/${code}`, { method: 'DELETE' });
}
