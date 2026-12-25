/**
 * Mini-SDK de bots do OpenDiscord: REST com `Authorization: Bot <token>` e tempo real pelo
 * mesmo Socket.IO do app. Guarda em memória os servidores em que o bot está (canais, cargos e
 * membros) e mantém tudo atualizado pelos eventos. Pensado para virar um pacote próprio depois.
 *
 * Cópia do SDK do Lorito com o que um bot de música precisa a mais: quem está em cada canal de
 * voz (`voice`, evento `voiceStates`) e conexões extras (`openSocket`), uma por chamada.
 */
import { EventEmitter } from 'node:events';
import { io, type Socket } from 'socket.io-client';
import { ALL_PERMISSIONS, Perm } from './perms.js';
import type { Card, Channel, Member, Message, Role, Server, ServerDetails, User, VoiceChannels, VoiceParticipant, PanelAction } from './types.js';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ClientOptions {
  /** ex.: http://localhost:3001 */
  baseUrl: string;
  token: string;
  /** endereço que as pessoas abrem, para os links (padrão: o mesmo do baseUrl) */
  publicUrl?: string;
}

export interface SendOptions {
  /** responde a esta mensagem */
  replyTo?: number;
  /** a resposta menciona (notifica) o autor da original */
  mention?: boolean;
  /** o visual da mensagem; `content` continua sendo o texto dela */
  card?: Card;
}

/** O que o bot consegue fazer num servidor (igual à regra do servidor). */
export interface Access {
  perms: number;
  /** posição do cargo mais alto (0 = só @everyone) */
  top: number;
  isOwner: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface ClientEvents {
  ready: [];
  message: [Message];
  memberJoin: [serverId: string, member: Member];
  memberLeave: [serverId: string, userId: string];
  serverJoin: [ServerDetails];
  serverLeave: [serverId: string];
  /** Alguém entrou, saiu ou mudou de estado num canal de voz do servidor. */
  voiceStates: [serverId: string];
  /** O token foi renovado ou o bot foi apagado: a conexão não volta sozinha. */
  revoked: [];
  /** B3: alguém mexeu no painel do bot na chamada. Responda com `panelReply`. */
  panelAction: [PanelAction];
  error: [Error];
}

export class Client extends EventEmitter<ClientEvents> {
  readonly baseUrl: string;
  readonly publicUrl: string;
  readonly servers = new Map<string, ServerDetails>();
  /** servidor -> canais de voz -> quem está neles */
  readonly voice = new Map<string, VoiceChannels>();
  me!: User;
  private readonly token: string;
  private socket?: Socket;
  private started = false;

  constructor(opts: ClientOptions) {
    super();
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.publicUrl = (opts.publicUrl || opts.baseUrl).replace(/\/+$/, '');
    this.token = opts.token;
  }

  // --- REST -------------------------------------------------------------------------

  /** Chama a API. Em 429 (rápido demais) espera e tenta de novo algumas vezes. */
  async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`${this.baseUrl}/api${path}`, {
        method,
        headers: {
          Authorization: `Bot ${this.token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 204) return undefined as T;
      const data = (await res.json().catch(() => null)) as { error?: string; retryAfter?: number } | null;
      if (res.status === 429 && attempt < 3) {
        // Retry-After vem em segundos; o `retryAfter` do corpo (modo lento), em milissegundos.
        const header = Number(res.headers.get('retry-after')) * 1000;
        const retryMs = header || Number(data?.retryAfter) || (attempt + 1) * 2000;
        await sleep(Math.min(retryMs, 30_000));
        continue;
      }
      if (!res.ok) throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`);
      return data as T;
    }
  }

  async send(channelId: string, content: string, opts: SendOptions = {}): Promise<Message> {
    const body = {
      content: content.length > 2000 ? `${content.slice(0, 1997)}…` : content,
      ...(opts.replyTo ? { replyTo: opts.replyTo, replyMention: opts.mention ?? false } : {}),
    };
    const path = `/channels/${channelId}/messages`;
    if (!opts.card) return this.api<Message>('POST', path, body);
    try {
      return await this.api<Message>('POST', path, { ...body, card: opts.card });
    } catch (err) {
      // Cartão recusado (um nome comprido demais, por exemplo): a resposta sai só com o texto.
      if (err instanceof ApiError && err.status === 400) return this.api<Message>('POST', path, body);
      throw err;
    }
  }

  reply(message: Message, content: string, mention = false) {
    return this.send(message.channelId, content, { replyTo: message.id, mention });
  }

  react(messageId: number, emoji: string) {
    return this.api<void>('PUT', `/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`);
  }

  deleteMessage(messageId: number) {
    return this.api<void>('DELETE', `/messages/${messageId}`);
  }

  /** As últimas mensagens do canal, da mais antiga para a mais nova. */
  async fetchMessages(channelId: string, limit = 50) {
    const page = await this.api<{ messages: Message[]; hasMore: boolean }>(
      'GET',
      `/channels/${channelId}/messages?limit=${Math.min(Math.max(limit, 1), 100)}`,
    );
    return page.messages;
  }

  bulkDelete(channelId: string, ids: number[]) {
    return this.api<void>('POST', `/channels/${channelId}/messages/bulk-delete`, { ids });
  }

  kick(serverId: string, userId: string) {
    return this.api<void>('DELETE', `/servers/${serverId}/members/${userId}`);
  }

  ban(serverId: string, userId: string, reason?: string) {
    return this.api<void>('POST', `/servers/${serverId}/bans`, { userId, ...(reason ? { reason: reason.slice(0, 200) } : {}) });
  }

  unban(serverId: string, userId: string) {
    return this.api<void>('DELETE', `/servers/${serverId}/bans/${userId}`);
  }

  /** `until` em ms (relógio do servidor); null tira o castigo. */
  timeout(serverId: string, userId: string, until: number | null) {
    return this.api<void>('PATCH', `/servers/${serverId}/members/${userId}/timeout`, { until });
  }

  setStatus(status: 'online' | 'idle' | 'dnd' | 'invisible') {
    return this.api<void>('PATCH', '/me/status', { status });
  }

  /** Endereço completo (público) de uma imagem da API (ex.: foto de perfil). */
  url(path: string | null): string | null {
    return path ? `${this.publicUrl}${path}` : null;
  }

  // --- Cache dos servidores ----------------------------------------------------------

  member(serverId: string, userId: string): Member | undefined {
    return this.servers.get(serverId)?.members.find((m) => m.id === userId);
  }

  channel(channelId: string): Channel | undefined {
    for (const d of this.servers.values()) {
      const c = d.channels.find((x) => x.id === channelId);
      if (c) return c;
    }
    return undefined;
  }

  /** Mesma conta do servidor: dono tudo; senão soma dos cargos; administrador tudo; castigo só ver. */
  accessOf(serverId: string, userId: string): Access | null {
    const details = this.servers.get(serverId);
    const member = details?.members.find((m) => m.id === userId);
    if (!details || !member) return null;
    if (details.server.ownerId === userId) return { perms: ALL_PERMISSIONS, top: Number.MAX_SAFE_INTEGER, isOwner: true };
    let perms = 0;
    let top = 0;
    for (const r of details.roles) {
      if (r.isDefault || member.roleIds.includes(r.id)) {
        perms |= r.permissions;
        top = Math.max(top, r.position);
      }
    }
    if (perms & Perm.ADMINISTRATOR) perms = ALL_PERMISSIONS;
    else if (member.timeoutUntil && member.timeoutUntil > Date.now()) perms &= Perm.VIEW_CHANNEL;
    return { perms, top, isOwner: false };
  }

  can(serverId: string, userId: string, perm: number): boolean {
    const access = this.accessOf(serverId, userId);
    return !!access && (access.perms & perm) === perm;
  }

  /** Canal de voz em que a pessoa está neste servidor (null = fora da chamada). */
  voiceChannelOf(serverId: string, userId: string): string | null {
    for (const [channelId, people] of Object.entries(this.voice.get(serverId) ?? {})) {
      if (people.some((p) => p.userId === userId)) return channelId;
    }
    return null;
  }

  /** Quem está num canal de voz (uma pessoa pode aparecer uma vez só). */
  voiceMembers(serverId: string, channelId: string): VoiceParticipant[] {
    return this.voice.get(serverId)?.[channelId] ?? [];
  }

  /**
   * Conexão nova com o mesmo token. O servidor guarda a chamada por conexão: quem toca em vários
   * servidores ao mesmo tempo usa uma conexão para cada chamada.
   */
  openSocket(): Socket {
    return io(this.baseUrl, {
      auth: { token: `Bot ${this.token}` },
      transports: ['websocket'],
      reconnectionDelayMax: 10_000,
    });
  }

  /** `actor` está acima de `target` na hierarquia? (o dono nunca é alvo) */
  outranks(serverId: string, actorId: string, targetId: string): boolean {
    const actor = this.accessOf(serverId, actorId);
    const target = this.accessOf(serverId, targetId);
    if (!actor) return false;
    if (!target) return true;
    if (target.isOwner) return false;
    if (actor.isOwner) return true;
    return actor.top > target.top;
  }

  private async loadServer(serverId: string): Promise<ServerDetails> {
    const details = await this.api<ServerDetails>('GET', `/servers/${serverId}`);
    this.servers.set(serverId, details);
    this.voice.set(serverId, details.voice ?? {});
    return details;
  }

  private async loadServers() {
    const list = await this.api<Server[]>('GET', '/servers');
    const ids = new Set(list.map((s) => s.id));
    for (const id of [...this.servers.keys()]) {
      if (ids.has(id)) continue;
      this.servers.delete(id);
      this.voice.delete(id);
    }
    for (const s of list) await this.loadServer(s.id);
  }

  // --- Tempo real -------------------------------------------------------------------

  /** Conecta, carrega os servidores e emite `ready`. */
  async login(): Promise<void> {
    this.me = await this.api<User>('GET', '/auth/me');
    await new Promise<void>((resolve, reject) => {
      const socket = io(this.baseUrl, {
        auth: { token: `Bot ${this.token}` },
        transports: ['websocket'],
        reconnectionDelayMax: 10_000,
      });
      this.socket = socket;
      this.wire(socket);
      socket.on('connect', () => {
        // A cada (re)conexão recarrega os servidores: algo pode ter mudado enquanto estava fora.
        this.loadServers()
          .then(() => {
            if (this.started) return;
            this.started = true;
            this.emit('ready');
            resolve();
          })
          .catch((err: Error) => (this.started ? this.emit('error', err) : reject(err)));
      });
      socket.on('connect_error', (err) => {
        if (err.message === 'unauthorized') {
          socket.disconnect();
          // Já estava conectado (o token mudou enquanto a conexão caiu): não volta sozinho.
          if (this.started) this.emit('revoked');
          else reject(new Error('Token do bot recusado. Gere um novo em "Meus bots".'));
        }
      });
      socket.on('session:revoked', () => {
        socket.disconnect();
        this.emit('revoked');
      });
    });
  }

  close() {
    this.socket?.disconnect();
  }

  /** B3: o estado do painel na chamada `channelId` (o servidor repassa a quem está nela); null apaga. */
  panelState(channelId: string, state: object | null) {
    this.socket?.emit('panel:state', { channelId, state });
  }

  /** B3: a resposta a uma ação do painel (volta só para quem clicou). */
  panelReply(id: string, result: object) {
    this.socket?.emit('panel:reply', { id, result });
  }

  private wire(socket: Socket) {
    socket.on('panel:action', (action: PanelAction) => this.emit('panelAction', action));
    socket.on('message:new', (m: Message) => {
      if (m.author.id === this.me.id) return;
      this.emit('message', m);
    });

    socket.on('server:added', (server: Server) => {
      void this.loadServer(server.id)
        .then((details) => this.emit('serverJoin', details))
        .catch((err: Error) => this.emit('error', err));
    });
    socket.on('server:update', (server: Server) => {
      const d = this.servers.get(server.id);
      if (d) d.server = server;
    });
    socket.on('server:delete', ({ id }: { id: string }) => {
      this.voice.delete(id);
      if (this.servers.delete(id)) this.emit('serverLeave', id);
    });
    socket.on('voice:states', ({ serverId, channels }: { serverId: string; channels: VoiceChannels }) => {
      if (!this.servers.has(serverId)) return;
      this.voice.set(serverId, channels);
      this.emit('voiceStates', serverId);
    });

    socket.on('channels:sync', ({ serverId, channels }: { serverId: string; channels: Channel[] }) => {
      const d = this.servers.get(serverId);
      if (d) d.channels = channels;
    });
    socket.on('roles:update', ({ serverId, roles }: { serverId: string; roles: Role[] }) => {
      const d = this.servers.get(serverId);
      if (d) d.roles = roles;
    });

    socket.on('member:join', ({ serverId, member }: { serverId: string; member: Member }) => {
      const d = this.servers.get(serverId);
      if (!d) return;
      d.members = [...d.members.filter((m) => m.id !== member.id), member];
      if (member.id !== this.me.id) this.emit('memberJoin', serverId, member);
    });
    socket.on('member:leave', ({ serverId, userId }: { serverId: string; userId: string }) => {
      if (userId === this.me.id) {
        this.voice.delete(serverId);
        if (this.servers.delete(serverId)) this.emit('serverLeave', serverId);
        return;
      }
      const d = this.servers.get(serverId);
      if (!d) return;
      d.members = d.members.filter((m) => m.id !== userId);
      this.emit('memberLeave', serverId, userId);
    });
    socket.on('member:update', ({ serverId, userId, roleIds }: { serverId: string; userId: string; roleIds: string[] }) => {
      const m = this.member(serverId, userId);
      if (m) m.roleIds = roleIds;
    });
    socket.on('member:nickname', ({ serverId, userId, nickname }: { serverId: string; userId: string; nickname: string | null }) => {
      const m = this.member(serverId, userId);
      if (m) {
        m.nickname = nickname;
        m.displayName = nickname ?? m.globalName;
      }
    });
    socket.on('member:timeout', ({ serverId, userId, timeoutUntil }: { serverId: string; userId: string; timeoutUntil: number | null }) => {
      const m = this.member(serverId, userId);
      if (m) m.timeoutUntil = timeoutUntil;
    });
    socket.on('user:update', (user: User) => {
      for (const d of this.servers.values()) {
        const m = d.members.find((x) => x.id === user.id);
        if (!m) continue;
        Object.assign(m, user, { globalName: user.displayName, displayName: m.nickname ?? user.displayName });
      }
      if (user.id === this.me.id) this.me = { ...this.me, ...user };
    });
  }
}
