/**
 * Mini-SDK de bots do OpenDiscord: REST com `Authorization: Bot <token>` e tempo real pelo
 * mesmo Socket.IO do app (ver docs/specs/B2-bots.md).
 *
 * Cópia reduzida de bots/lorito/src/sdk/client.ts (o SDK ainda não é um pacote
 * compartilhado): ficam só leitura de histórico, envio/resposta, reação, o aviso de
 * "digitando" e o cache de servidores. Os métodos de moderação do Lorito (expulsar, banir,
 * castigo, apagar em lote) ficaram de fora de propósito: o Muse só conversa.
 */
import { EventEmitter } from 'node:events';
import { io, type Socket } from 'socket.io-client';
import type { Channel, Member, Message, Role, Server, ServerDetails, User } from './types.js';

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
}

export interface SendOptions {
  /** responde a esta mensagem */
  replyTo?: number;
  /** a resposta menciona (notifica) o autor da original */
  mention?: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface ClientEvents {
  ready: [];
  message: [Message];
  serverJoin: [ServerDetails];
  serverLeave: [serverId: string];
  /** O token foi renovado ou o bot foi apagado: a conexão não volta sozinha. */
  revoked: [];
  error: [Error];
}

export class Client extends EventEmitter<ClientEvents> {
  readonly baseUrl: string;
  readonly servers = new Map<string, ServerDetails>();
  me!: User;
  private readonly token: string;
  private socket?: Socket;
  private started = false;

  constructor(opts: ClientOptions) {
    super();
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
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

  send(channelId: string, content: string, opts: SendOptions = {}) {
    return this.api<Message>('POST', `/channels/${channelId}/messages`, {
      content: content.length > 2000 ? `${content.slice(0, 1997)}…` : content,
      ...(opts.replyTo ? { replyTo: opts.replyTo, replyMention: opts.mention ?? false } : {}),
    });
  }

  reply(message: Message, content: string, mention = false) {
    return this.send(message.channelId, content, { replyTo: message.id, mention });
  }

  react(messageId: number, emoji: string) {
    return this.api<void>('PUT', `/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`);
  }

  /** As últimas mensagens do canal, da mais antiga para a mais nova. */
  async fetchMessages(channelId: string, limit = 50) {
    const page = await this.api<{ messages: Message[]; hasMore: boolean }>(
      'GET',
      `/channels/${channelId}/messages?limit=${Math.min(Math.max(limit, 1), 100)}`,
    );
    return page.messages;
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

  private async loadServer(serverId: string): Promise<ServerDetails> {
    const details = await this.api<ServerDetails>('GET', `/servers/${serverId}`);
    this.servers.set(serverId, details);
    return details;
  }

  private async loadServers() {
    const list = await this.api<Server[]>('GET', '/servers');
    const ids = new Set(list.map((s) => s.id));
    for (const id of [...this.servers.keys()]) if (!ids.has(id)) this.servers.delete(id);
    for (const s of list) await this.loadServer(s.id);
  }

  // --- Tempo real -------------------------------------------------------------------

  /** Avisa o canal que o bot está digitando (o app mostra por uns 4 s; repita se demorar). */
  typing(channelId: string) {
    this.socket?.emit('typing', { channelId });
  }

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

  private wire(socket: Socket) {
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
      if (this.servers.delete(id)) this.emit('serverLeave', id);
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
    });
    socket.on('member:leave', ({ serverId, userId }: { serverId: string; userId: string }) => {
      if (userId === this.me.id) {
        if (this.servers.delete(serverId)) this.emit('serverLeave', serverId);
        return;
      }
      const d = this.servers.get(serverId);
      if (!d) return;
      d.members = d.members.filter((m) => m.id !== userId);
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
