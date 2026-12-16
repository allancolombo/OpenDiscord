/**
 * O painel do Groove (B3): quem está na chamada com ele clica nele e vê a música, a fila e os
 * controles. O Groove publica o estado da chamada (`panel:state`, o servidor repassa a quem está
 * nela) e recebe as ações (`panel:action`, o servidor já conferiu que a pessoa está no mesmo canal).
 *
 * Cada ação roda o comando de mesmo nome (`pause`, `skip`, `volume`...), com as mesmas regras de DJ
 * e votação; a resposta volta só para quem clicou, em vez de ir para o chat.
 *
 * No modo app (cada um toca no próprio player), o estado também é o relógio que os players seguem, e
 * há ações só deles: `listen` (ouvir junto / parar) e os avisos do player de quem ouve (`meta`:
 * a duração; `ended`: acabou; `broken`: não toca fora do YouTube).
 */
import type { Commands } from './commands.js';
import { votesNeeded } from './format.js';
import { MAX_CROSSFADE, type Player } from './player.js';
import type { Client } from './sdk/client.js';
import type { PanelAction } from './sdk/types.js';
import type { Track, TrackInfo } from './sources.js';

/** Quantas músicas da fila vão no estado (o resto aparece só como "+N"). */
const QUEUE_IN_STATE = 50;
const NOTIFY_MS = 150;

export interface PanelTrack {
  key: string;
  title: string;
  /** segundos; null = ao vivo ou desconhecida */
  duration: number | null;
  live: boolean;
  /** para a miniatura (só vídeos do YouTube) */
  videoId: string | null;
  url: string;
  /** canal ou artista (o "Artista - Topic" do YouTube vira só "Artista") */
  uploader: string | null;
  requester: { id: string; name: string };
  auto: boolean;
}

/** O que o app recebe. `kind` diz como desenhar o painel; `v` muda se o formato mudar. */
export interface PanelState {
  v: 1;
  kind: 'music';
  /** "app": cada um toca no próprio player, seguindo `current` e `elapsed`; "servidor": o áudio vem pela chamada */
  mode: 'app' | 'servidor';
  /** modo app: quem está ouvindo (aceitou ou pediu música) */
  listeners: string[];
  channelName: string;
  current: PanelTrack | null;
  paused: boolean;
  /** o som está saindo (false enquanto a música carrega): o app só anda a barra quando true */
  flowing: boolean;
  /** segundo da música atual quando o estado saiu */
  elapsed: number;
  volume: number;
  maxVolume: number;
  loop: 'off' | 'track' | 'queue';
  autoplay: boolean;
  /** modo app: segundos de transição no fim de cada música (0 = troca direta) */
  crossfade: number;
  /** modo app: a atual entrou por cima do fim da anterior (`from`, a chave dela), em `seconds` */
  fade: { from: string; seconds: number } | null;
  /** a próxima do autoplay, já escolhida (fila vazia) */
  autoNext: PanelTrack | null;
  queue: PanelTrack[];
  queueLength: number;
  /** soma das durações conhecidas da fila (segundos) */
  queueDuration: number;
  hasPrevious: boolean;
  /** existe um cargo DJ no servidor (o app avisa que alguns botões podem pedir o cargo) */
  djRole: boolean;
  /** votos para pular a atual / quantos precisa */
  votes: { have: number; need: number };
}

/** Ação do painel -> comando e argumentos. null: argumentos inválidos. */
type Mapper = (args: Record<string, unknown>) => { command: string; args: string } | null;

/** Ações do player de quem ouve (modo app): não viram comando. */
const LISTENER_ACTIONS = new Set(['listen', 'meta', 'ended', 'broken']);

const int = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);

const ACTIONS: Record<string, Mapper> = {
  pause: () => ({ command: 'pause', args: '' }),
  resume: () => ({ command: 'resume', args: '' }),
  skip: () => ({ command: 'skip', args: '' }),
  back: () => ({ command: 'back', args: '' }),
  replay: () => ({ command: 'replay', args: '' }),
  shuffle: () => ({ command: 'shuffle', args: '' }),
  clear: () => ({ command: 'clear', args: '' }),
  stop: () => ({ command: 'stop', args: '' }),
  leave: () => ({ command: 'leave', args: '' }),
  autoplay: () => ({ command: 'autoplay', args: '' }),
  removedupes: () => ({ command: 'removedupes', args: '' }),
  seek: (a) => {
    const s = int(a.seconds, 0, 24 * 3600);
    return s === null ? null : { command: 'seek', args: String(s) };
  },
  volume: (a) => {
    const v = int(a.value, 0, 200);
    return v === null ? null : { command: 'volume', args: String(v) };
  },
  crossfade: (a) => {
    const s = int(a.seconds, 0, MAX_CROSSFADE);
    return s === null ? null : { command: 'crossfade', args: String(s) };
  },
  loop: (a) => (a.mode === 'off' || a.mode === 'track' || a.mode === 'queue' ? { command: 'loop', args: a.mode } : null),
  remove: (a) => {
    const n = int(a.index, 1, 1000);
    return n === null ? null : { command: 'remove', args: String(n) };
  },
  skipto: (a) => {
    const n = int(a.index, 1, 1000);
    return n === null ? null : { command: 'skipto', args: String(n) };
  },
  move: (a) => {
    const from = int(a.from, 1, 1000);
    const to = int(a.to, 1, 1000);
    return from === null || to === null ? null : { command: 'move', args: `${from} ${to}` };
  },
  play: (a) => {
    const query = text(a.query, 500);
    if (!query) return null;
    const command = a.mode === 'top' ? 'playtop' : a.mode === 'now' ? 'playskip' : 'play';
    return { command, args: query };
  },
};

export interface PanelReply {
  ok: boolean;
  message?: string;
  results?: Array<Pick<TrackInfo, 'title' | 'duration' | 'url' | 'uploader' | 'videoId' | 'live'>>;
}

export class Panel {
  private readonly client: Client;
  private readonly commands: Commands;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(client: Client, commands: Commands) {
    this.client = client;
    this.commands = commands;
  }

  /** Algo mudou no player do servidor: manda o estado (juntando mudanças seguidas). */
  notify(serverId: string): void {
    if (this.timers.has(serverId)) return;
    this.timers.set(
      serverId,
      setTimeout(() => {
        this.timers.delete(serverId);
        this.publish(serverId);
      }, NOTIFY_MS),
    );
  }

  private publish(serverId: string): void {
    const player = this.commands.players.get(serverId);
    const channelId = player?.channelId;
    if (!player || !channelId) return;
    this.client.panelState(channelId, this.state(player));
  }

  state(player: Player): PanelState {
    const q = player.queue;
    const upcoming = q.upcoming;
    const listeners = player.listeners();
    const details = this.client.servers.get(player.serverId);
    return {
      v: 1,
      kind: 'music',
      mode: player.app ? 'app' : 'servidor',
      listeners: player.audienceHere(),
      channelName: (player.channelId && this.client.channel(player.channelId)?.name) || 'chamada',
      current: q.current ? view(q.current) : null,
      paused: player.paused,
      flowing: player.flowing,
      elapsed: Math.round(player.position() * 10) / 10,
      volume: player.volume,
      maxVolume: 200,
      loop: q.loop,
      autoplay: player.autoplay,
      crossfade: player.crossfade,
      fade: player.fade,
      autoNext: player.autoNext ? view(player.autoNext) : null,
      queue: upcoming.slice(0, QUEUE_IN_STATE).map(view),
      queueLength: upcoming.length,
      queueDuration: upcoming.reduce((sum, t) => sum + (t.duration ?? 0), 0),
      hasPrevious: q.previous.length > 0,
      djRole: !!details?.roles.some((r) => !r.isDefault && r.name.trim().toLowerCase() === 'dj'),
      votes: { have: [...player.votes].filter((id) => listeners.includes(id)).length, need: votesNeeded(listeners.length) },
    };
  }

  /** Uma ação de alguém no painel. A resposta volta para quem clicou. */
  async handle(action: PanelAction): Promise<void> {
    const reply = (result: PanelReply) => this.client.panelReply(action.id, result);
    const player = this.commands.players.get(action.serverId);
    if (!player || player.channelId !== action.channelId) {
      reply({ ok: false, message: 'Não estou tocando nesta chamada.' });
      return;
    }
    const args = action.args && typeof action.args === 'object' ? (action.args as Record<string, unknown>) : {};
    try {
      if (action.action === 'search') {
        const query = text(args.query, 200);
        if (!query) return reply({ ok: false, message: 'Escreva o que procurar.' });
        const results = await this.commands.searchFor(query);
        reply({
          ok: true,
          results: results.map((r) => ({ title: r.title, duration: r.duration, url: r.url, uploader: r.uploader, videoId: r.videoId, live: r.live })),
        });
        return;
      }
      if (action.action === 'state') {
        this.publish(action.serverId);
        return reply({ ok: true });
      }
      if (LISTENER_ACTIONS.has(action.action)) return reply(listenerAction(player, action.userId, action.action, args));
      const mapped = ACTIONS[action.action]?.(args);
      if (!mapped) return reply({ ok: false, message: 'Ação inválida.' });
      reply(await this.commands.runAs(action.serverId, action.userId, mapped.command, mapped.args));
    } catch (err) {
      console.error(`[groove] painel (${action.action}):`, err);
      reply({ ok: false, message: (err as Error).message || 'Algo deu errado.' });
    } finally {
      this.notify(action.serverId);
    }
  }
}

/** Ouvir junto, e os avisos do player de quem ouve. Só quem está ouvindo avisa algo da música. */
function listenerAction(player: Player, userId: string, action: string, args: Record<string, unknown>): PanelReply {
  if (!player.app) return { ok: false, message: 'Aqui todos ouvem pela chamada.' };
  if (action === 'listen') {
    const on = args.on !== false;
    player.listen(userId, on);
    return { ok: true, message: on ? '🎧 Você está ouvindo o Groove.' : 'Você parou de ouvir o Groove.' };
  }
  const key = text(args.key, 300);
  if (!key || !player.audience.has(userId)) return { ok: false };
  if (action === 'meta') {
    const d = typeof args.duration === 'number' && Number.isFinite(args.duration) ? args.duration : 0;
    if (d > 0 && d < 24 * 3600) player.learnDuration(key, d);
  } else if (action === 'ended') player.trackEnded(key);
  else if (action === 'broken') player.trackBroken(key);
  return { ok: true };
}

function view(t: Track): PanelTrack {
  return {
    key: t.key,
    title: t.title,
    duration: t.live ? null : t.duration,
    live: t.live,
    videoId: t.videoId,
    url: t.url,
    uploader: t.uploader ? t.uploader.replace(/ - Topic$/, '') : null,
    requester: { id: t.requester.id, name: t.requester.name },
    auto: !!t.auto,
  };
}
