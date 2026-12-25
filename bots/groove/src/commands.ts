/**
 * Os comandos do Groove, no jeito dos bots de música clássicos: `!play`, `!skip` (com votação),
 * `!queue`, `!np`, `!loop`, `!autoplay`... Cada um também tem nome em português (`!tocar`,
 * `!pular`, `!fila`...).
 *
 * Quem pode o quê: com um cargo chamado "DJ" no servidor, os comandos de controle ficam com quem
 * tem o cargo, quem gerencia canais e quem está sozinho com o bot; sem o cargo, todo mundo é DJ.
 * Pular sem ser DJ vira votação (a maioria de quem está ouvindo), menos para quem pediu a música.
 */
import { classify } from './links.js';
import { bold, code, formatDuration, parseTime, plural, progressBar, votesNeeded } from './format.js';
import { Panel, type PanelReply } from './panel.js';
import { moodCard } from './moods.js';
import { DEFAULT_CROSSFADE, describe, MAX_CROSSFADE, MAX_VOLUME, Player, trackCard, type AudioMode, type PlayerDeps } from './player.js';
import { Perm } from './sdk/perms.js';
import type { Client } from './sdk/client.js';
import type { Card, Message } from './sdk/types.js';
import type { Settings } from './store.js';
import { SourceError, type Sources, type Track, type TrackInfo } from './sources.js';

export const DEFAULT_PREFIX = '!';
const PAGE_SIZE = 10;
const SEARCH_RESULTS = 5;
const SEARCH_TIMEOUT_MS = 30_000;

interface Ctx {
  message: Message;
  serverId: string;
  args: string;
  prefix: string;
  /** o nome que a pessoa usou (para as mensagens de uso) */
  used: string;
}

type Need = 'voice' | 'same' | 'playing' | 'dj' | 'manage';

interface Command {
  names: string[];
  /** o que precisa antes de rodar, na ordem */
  needs: Need[];
  run(ctx: Ctx): Promise<void>;
}

interface PendingSearch {
  results: TrackInfo[];
  timer: ReturnType<typeof setTimeout>;
}

export interface CommandsDeps {
  client: Client;
  /** "app": cada pessoa toca no próprio app; "servidor": o áudio sai do Groove pela chamada */
  audio: AudioMode;
  sources: Sources;
  settings: Settings;
  ffmpeg: string;
}

export class Commands {
  readonly players = new Map<string, Player>();
  /** o painel da chamada (clicar no Groove no app) */
  readonly panel: Panel;
  private readonly deps: CommandsDeps;
  private readonly byName = new Map<string, Command>();
  /** "canal:pessoa" -> resultados do !search esperando o número */
  private readonly searches = new Map<string, PendingSearch>();
  /** servidor -> entrada na chamada em andamento (dois !play ao mesmo tempo: uma entrada só) */
  private readonly joining = new Map<string, Promise<Player | null>>();
  /** mensagens de mentira do painel: as respostas vão para cá, e não para o chat */
  private readonly sinks = new WeakMap<Message, string[]>();

  constructor(deps: CommandsDeps) {
    this.deps = deps;
    for (const cmd of this.commands()) for (const name of cmd.names) this.byName.set(name, cmd);
    this.panel = new Panel(deps.client, this);
  }

  private get client() {
    return this.deps.client;
  }

  private playerDeps(): PlayerDeps {
    return { ...this.deps, onDestroy: (serverId) => this.players.delete(serverId), onChange: (serverId) => this.panel.notify(serverId) };
  }

  // --- Entrada ------------------------------------------------------------------------

  async handle(message: Message): Promise<void> {
    if (message.author.bot || message.webhookId || !message.serverId) return;
    const serverId = message.serverId;
    const content = message.content.trim();
    const prefix = this.deps.settings.get(serverId).prefix ?? DEFAULT_PREFIX;

    if (await this.searchAnswer(message, content)) return;

    // Só a menção ao bot: diz o prefixo.
    if (message.mentions.users.includes(this.client.me.id) && !content.replace(/<@!?[\w-]+>/g, '').trim()) {
      await this.reply(message, `👋 Meu prefixo aqui é ${code(prefix)}. Digite ${code(`${prefix}ajuda`)} para ver os comandos.`);
      return;
    }
    if (!content.startsWith(prefix)) return;
    const body = content.slice(prefix.length).trim();
    const used = body.split(/\s+/)[0]?.toLowerCase() ?? '';
    const cmd = this.byName.get(used);
    if (!cmd) return;
    await this.execute(cmd, { message, serverId, args: body.slice(used.length).trim(), prefix, used });
  }

  private async execute(cmd: Command, ctx: Ctx): Promise<void> {
    try {
      for (const need of cmd.needs) if (!(await this.check(ctx, need))) return;
      await cmd.run(ctx);
    } catch (err) {
      console.error(`[groove] ${ctx.used}:`, err);
      await this.reply(ctx.message, `❌ ${err instanceof SourceError ? err.message : 'Algo deu errado com esse comando.'}`);
    } finally {
      // Fila, volume, pausa...: quem está com o painel aberto vê na hora.
      this.panel.notify(ctx.serverId);
    }
  }

  /**
   * Roda um comando por alguém que clicou no painel (`userId`, que o servidor já conferiu estar na
   * chamada). Mesmas regras do chat; a resposta volta para o painel.
   */
  async runAs(serverId: string, userId: string, name: string, args: string): Promise<PanelReply> {
    const cmd = this.byName.get(name);
    const player = this.players.get(serverId);
    if (!cmd || !player) return { ok: false, message: 'Não estou tocando nesta chamada.' };
    const member = this.client.member(serverId, userId);
    const message: Message = {
      id: 0,
      channelId: player.textChannelId,
      serverId,
      content: '',
      createdAt: Date.now(),
      editedAt: null,
      webhookId: null,
      author: {
        id: userId,
        username: member?.username ?? '',
        displayName: member?.displayName ?? 'alguém',
        avatarColor: member?.avatarColor ?? '',
        avatarUrl: null,
      },
      mentions: { users: [], roles: [], everyone: false },
      type: 'default',
    };
    const out: string[] = [];
    this.sinks.set(message, out);
    const prefix = this.deps.settings.get(serverId).prefix ?? DEFAULT_PREFIX;
    await this.execute(cmd, { message, serverId, args, prefix, used: name });
    // "Procurando..." é só para o chat; vale a última resposta.
    const last = out.filter((line) => !line.startsWith('🔎')).at(-1) ?? '';
    return { ok: !last.startsWith('❌'), message: plainText(last) };
  }

  /** Busca para o painel (o !search do chat espera o número numa mensagem). */
  searchFor(query: string) {
    return this.deps.sources.search(query, SEARCH_RESULTS);
  }

  /** Confere uma exigência; quando falha, já responde por quê. */
  private async check(ctx: Ctx, need: Need): Promise<boolean> {
    const { message, serverId } = ctx;
    const player = this.players.get(serverId);
    const author = message.author.id;
    switch (need) {
      case 'voice':
        if (this.client.voiceChannelOf(serverId, author)) return true;
        await this.reply(message, '❌ **Você precisa estar num canal de voz para usar este comando.**');
        return false;
      case 'same': {
        const mine = player?.channelId;
        if (!mine) {
          await this.reply(message, '❌ **Não estou em nenhum canal de voz.**');
          return false;
        }
        if (this.client.voiceChannelOf(serverId, author) === mine) return true;
        await this.reply(message, `❌ **Você precisa estar no mesmo canal de voz que eu** (${code(this.channelName(mine))}).`);
        return false;
      }
      case 'playing':
        if (player?.queue.current) return true;
        await this.reply(message, '❌ **Não estou tocando nada agora.**');
        return false;
      case 'dj':
        if (this.isDj(serverId, author)) return true;
        await this.reply(message, '❌ **Esse comando é só para quem tem o cargo DJ** (ou está sozinho comigo na chamada).');
        return false;
      case 'manage':
        if (this.client.can(serverId, author, Perm.MANAGE_SERVER)) return true;
        await this.reply(message, '❌ **Só quem gerencia o servidor pode mudar isso.**');
        return false;
    }
  }

  /** DJ: cargo "DJ", gerencia canais, ou está sozinho comigo. Sem cargo DJ no servidor: todos. */
  isDj(serverId: string, userId: string): boolean {
    const details = this.client.servers.get(serverId);
    const dj = details?.roles.find((r) => !r.isDefault && r.name.trim().toLowerCase() === 'dj');
    if (!dj) return true;
    if (this.client.member(serverId, userId)?.roleIds.includes(dj.id)) return true;
    if (this.client.can(serverId, userId, Perm.MANAGE_CHANNELS)) return true;
    const listeners = this.players.get(serverId)?.listeners() ?? [];
    return listeners.length === 1 && listeners[0] === userId;
  }

  // --- Lista de comandos -----------------------------------------------------------------

  private commands(): Command[] {
    return [
      { names: ['play', 'p', 'tocar', 'toca'], needs: ['voice'], run: (c) => this.play(c, 'end') },
      { names: ['playtop', 'pt', 'ptop', 'topo'], needs: ['voice', 'dj'], run: (c) => this.play(c, 'top') },
      { names: ['playskip', 'ps', 'pskip', 'tocaragora', 'tocajá'], needs: ['voice', 'dj'], run: (c) => this.play(c, 'skip') },
      { names: ['search', 'find', 'buscar', 'procurar', 'pesquisar'], needs: ['voice'], run: (c) => this.search(c) },
      { names: ['join', 'summon', 'entrar', 'vem'], needs: ['voice'], run: (c) => this.join(c) },
      { names: ['leave', 'dc', 'disconnect', 'sair', 'tchau'], needs: ['same', 'dj'], run: (c) => this.leave(c) },
      { names: ['nowplaying', 'np', 'tocando', 'agora'], needs: ['playing'], run: (c) => this.nowPlaying(c) },
      { names: ['queue', 'q', 'fila', 'lista'], needs: [], run: (c) => this.queue(c) },
      { names: ['skip', 's', 'next', 'pular', 'proxima', 'próxima'], needs: ['same', 'playing'], run: (c) => this.skip(c) },
      { names: ['forceskip', 'fs', 'fskip', 'pularja', 'pularjá'], needs: ['same', 'playing', 'dj'], run: (c) => this.forceSkip(c) },
      { names: ['skipto', 'st', 'jump', 'pularpara'], needs: ['same', 'playing', 'dj'], run: (c) => this.skipTo(c) },
      { names: ['back', 'previous', 'prev', 'voltar', 'anterior'], needs: ['same', 'dj'], run: (c) => this.back(c) },
      { names: ['pause', 'pausar', 'pausa'], needs: ['same', 'playing', 'dj'], run: (c) => this.pause(c) },
      { names: ['resume', 'unpause', 'r', 'continuar', 'despausar'], needs: ['same', 'playing', 'dj'], run: (c) => this.resume(c) },
      { names: ['stop', 'parar'], needs: ['same', 'dj'], run: (c) => this.stop(c) },
      { names: ['clear', 'cl', 'limpar'], needs: ['same', 'dj'], run: (c) => this.clear(c) },
      { names: ['remove', 'rm', 'remover', 'tirar'], needs: ['same'], run: (c) => this.remove(c) },
      { names: ['move', 'mv', 'mover'], needs: ['same', 'dj'], run: (c) => this.move(c) },
      { names: ['shuffle', 'embaralhar', 'misturar', 'aleatorio', 'aleatório'], needs: ['same', 'dj'], run: (c) => this.shuffle(c) },
      { names: ['loop', 'repeat', 'repetir', 'l'], needs: ['same', 'dj'], run: (c) => this.loop(c) },
      { names: ['loopqueue', 'lq', 'qloop', 'repetirfila'], needs: ['same', 'dj'], run: (c) => this.loopQueue(c) },
      { names: ['seek', 'goto', 'irpara', 'ir'], needs: ['same', 'playing', 'dj'], run: (c) => this.seek(c) },
      { names: ['forward', 'fwd', 'ff', 'avancar', 'avançar'], needs: ['same', 'playing', 'dj'], run: (c) => this.jump(c, 1) },
      { names: ['rewind', 'rwd', 'rw', 'retroceder', 'voltarum'], needs: ['same', 'playing', 'dj'], run: (c) => this.jump(c, -1) },
      { names: ['replay', 'restart', 'recomecar', 'recomeçar', 'denovo'], needs: ['same', 'playing', 'dj'], run: (c) => this.replay(c) },
      { names: ['volume', 'vol', 'v'], needs: [], run: (c) => this.volume(c) },
      { names: ['autoplay', 'ap', 'auto', 'radio', 'rádio'], needs: ['dj'], run: (c) => this.autoplay(c) },
      { names: ['crossfade', 'cf', 'fade', 'transicao', 'transição'], needs: [], run: (c) => this.crossfade(c) },
      { names: ['removedupes', 'rmd', 'rd', 'drm', 'tirarrepetidas'], needs: ['same', 'dj'], run: (c) => this.removeDupes(c) },
      { names: ['leavecleanup', 'lc', 'limparausentes'], needs: ['same', 'dj'], run: (c) => this.leaveCleanup(c) },
      { names: ['announce', 'avisos', 'anunciar'], needs: ['manage'], run: (c) => this.announce(c) },
      { names: ['prefix', 'prefixo'], needs: [], run: (c) => this.prefix(c) },
      { names: ['ping'], needs: [], run: (c) => this.ping(c) },
      { names: ['help', 'h', 'commands', 'ajuda', 'comandos'], needs: [], run: (c) => this.help(c) },
    ];
  }

  // --- Tocar -------------------------------------------------------------------------------

  private async play(ctx: Ctx, mode: 'end' | 'top' | 'skip') {
    const { message, args, prefix, used } = ctx;
    if (!args) {
      await this.reply(message, `❌ **Use:** ${code(`${prefix}${used} <nome da música ou link>`)}`);
      return;
    }
    const req = classify(args);
    if (req.kind === 'unsupported') {
      await this.reply(message, `❌ ${req.reason}`);
      return;
    }
    if (req.kind === 'soundcloud' && this.deps.audio === 'app') {
      await this.reply(message, '❌ **Toco só do YouTube** (cada um ouve no próprio app, pelo player do YouTube). Mande o nome da música ou um link do YouTube.');
      return;
    }
    const player = await this.ensurePlayer(ctx);
    if (!player) return;
    // Quem pede já ouve (no modo app; no outro, todos ouvem pela chamada).
    player.listen(message.author.id, true);
    await this.reply(message, `🔎 **Procurando** ${code(args)}`);
    const idle = !player.queue.current;

    let infos: TrackInfo[];
    let playlistTitle: string | null = null;
    switch (req.kind) {
      case 'search':
      case 'spotify': {
        const query = req.kind === 'spotify' ? await this.deps.sources.spotify(req.url) : req.query;
        // Nada tocando: busca e já pega o áudio (mais rápido até o som). Senão (ou no modo app, em
        // que ninguém baixa o áudio), só a busca.
        infos = idle && !player.app ? [await this.deps.sources.open({ query })] : await this.deps.sources.search(query, 1);
        break;
      }
      case 'video':
        infos = [player.app ? await this.deps.sources.lookup(req.videoId) : await this.deps.sources.open({ url: req.url })];
        break;
      case 'soundcloud':
        if (/\/sets\//.test(req.url)) {
          const list = await this.deps.sources.playlist(req.url);
          infos = list.tracks;
          playlistTitle = list.title;
        } else {
          infos = [await this.deps.sources.open({ url: req.url })];
        }
        break;
      case 'playlist': {
        const list = await this.deps.sources.playlist(req.url);
        infos = list.tracks;
        playlistTitle = list.title;
        break;
      }
    }
    if (!infos.length) {
      await this.reply(message, `❌ **Não encontrei nada para** ${code(args)}`);
      return;
    }
    // Saiu da chamada enquanto buscava?
    if (this.players.get(ctx.serverId) !== player) return;
    const requester = { id: message.author.id, name: this.nameOf(ctx.serverId, message.author.id) };
    const tracks: Track[] = infos.map((info) => ({ ...info, requester }));
    const { added, startedNow } = player.enqueue(tracks, { top: mode === 'top', skip: mode === 'skip' });
    if (!added) {
      await this.reply(message, `❌ **A fila está cheia** (máximo de ${player.queue.max} músicas).`);
      return;
    }
    if (playlistTitle !== null) {
      const rest = tracks.length - added;
      await this.reply(
        message,
        `✅ **${plural(added, 'música', 'músicas')}** da playlist ${bold(playlistTitle)} entraram na fila.${rest ? ` (${rest} não couberam)` : ''}`,
        {
          ...trackCard(tracks[0]!),
          title: playlistTitle.trim().slice(0, 200) || 'Playlist',
          subtitle: `${plural(added, 'música entrou', 'músicas entraram')} na fila`,
          badge: '📃 Playlist',
          anime: 'groove-danca',
          footer: `Pedida por ${requester.name}${rest ? ` · ${rest} não couberam` : ''}`,
        },
      );
      return;
    }
    const track = tracks[0]!;
    if (startedNow) {
      // O player já anuncia "Tocando"; com os avisos desligados, a confirmação vem aqui.
      if (this.deps.settings.get(ctx.serverId).announce === false) {
        await this.reply(message, `🎶 **Tocando** ${code(track.title)} — agora!`, { ...trackCard(track), playing: true, footer: `Pedida por ${requester.name}` });
      }
      return;
    }
    const position = mode === 'top' ? 1 : player.queue.length;
    const eta = this.etaOf(player, position);
    await this.reply(
      message,
      `✅ **Adicionada à fila:** ${code(track.title)} · \`${formatDuration(track.duration)}\` · posição **#${position}**${eta != null ? ` · toca em ~\`${formatDuration(eta)}\`` : ''}`,
      {
        ...trackCard(track),
        anime: 'groove-danca',
        fields: [
          { name: 'Na fila', value: `**#${position}**` },
          ...(eta != null ? [{ name: 'Toca em', value: `**~${formatDuration(eta)}**` }] : []),
          { name: 'Pedida por', value: bold(requester.name, 32) },
        ],
      },
    );
  }

  /** Quanto falta (segundos) até a música da posição `n` tocar; null quando não dá para saber. */
  private etaOf(player: Player, n: number): number | null {
    const cur = player.queue.current;
    if (!cur?.duration) return null;
    let total = cur.duration - player.position();
    for (const t of player.queue.upcoming.slice(0, n - 1)) {
      if (t.duration == null) return null;
      total += t.duration;
    }
    return Math.max(0, total);
  }

  private async search(ctx: Ctx) {
    const { message, args, prefix, used } = ctx;
    if (!args) {
      await this.reply(message, `❌ **Use:** ${code(`${prefix}${used} <busca>`)}`);
      return;
    }
    await this.reply(message, `🔎 **Procurando** ${code(args)}`);
    const results = await this.deps.sources.search(args, SEARCH_RESULTS);
    if (!results.length) {
      await this.reply(message, `❌ **Não encontrei nada para** ${code(args)}`);
      return;
    }
    const key = `${message.channelId}:${message.author.id}`;
    const old = this.searches.get(key);
    if (old) clearTimeout(old.timer);
    const timer = setTimeout(() => this.searches.delete(key), SEARCH_TIMEOUT_MS);
    this.searches.set(key, { results, timer });
    const lines = results.map((t, i) => `\`${i + 1}.\` ${code(t.title, 70)} · \`${formatDuration(t.duration)}\``);
    await this.reply(message, `🎵 **Escolha uma música** (responda com o número, ou \`cancelar\`):\n${lines.join('\n')}`, {
      anime: 'groove-busca',
      title: 'Qual delas?',
      subtitle: args.slice(0, 200),
      rows: results.map((t, i) => ({ name: `${i + 1}. ${t.title}`.slice(0, 200), value: formatDuration(t.duration), ...(t.videoId ? { video: t.videoId } : { icon: '🎵' }) })),
      footer: 'Responda com o número, ou "cancelar"',
    });
  }

  /** Resposta ao !search: um número de 1 a 5 (ou "cancelar"). true = era isso. */
  private async searchAnswer(message: Message, content: string): Promise<boolean> {
    const key = `${message.channelId}:${message.author.id}`;
    const pending = this.searches.get(key);
    if (!pending) return false;
    const text = content.toLowerCase();
    if (text === 'cancelar' || text === 'cancel' || text === 'c') {
      clearTimeout(pending.timer);
      this.searches.delete(key);
      await this.reply(message, '👌 **Busca cancelada.**');
      return true;
    }
    const n = /^\d+$/.test(text) ? Number(text) : NaN;
    const info = pending.results[n - 1];
    if (!info) return false;
    clearTimeout(pending.timer);
    this.searches.delete(key);
    const ctx: Ctx = { message, serverId: message.serverId!, args: info.url, prefix: '', used: 'play' };
    if (!(await this.check(ctx, 'voice'))) return true;
    try {
      await this.play(ctx, 'end');
    } catch (err) {
      await this.reply(message, `❌ ${err instanceof SourceError ? err.message : 'Não consegui tocar essa.'}`);
    }
    return true;
  }

  /**
   * O player do servidor, entrando no canal de voz de quem pediu. Se já estou tocando em outro
   * canal com gente ouvindo, não troco (responde e devolve null).
   */
  private async ensurePlayer(ctx: Ctx): Promise<Player | null> {
    const { serverId, message } = ctx;
    const pending = this.joining.get(serverId);
    if (pending) await pending;
    const target = this.client.voiceChannelOf(serverId, message.author.id);
    if (!target) {
      await this.reply(message, '❌ **Você precisa estar num canal de voz para usar este comando.**');
      return null;
    }
    const existing = this.players.get(serverId);
    if (existing?.channelId === target) return existing;
    if (existing?.channelId && existing.queue.current && existing.listeners().length > 0) {
      await this.reply(message, `❌ **Já estou tocando em** ${code(this.channelName(existing.channelId))}. Entre lá para pedir músicas.`);
      return null;
    }
    const job = (async () => {
      const player = existing ?? new Player(this.playerDeps(), serverId, message.channelId);
      if (!existing) this.players.set(serverId, player);
      try {
        await player.connect(target);
      } catch (err) {
        if (!existing) await player.destroy();
        await this.reply(message, `❌ ${(err as Error).message}`);
        return null;
      }
      player.textChannelId = message.channelId;
      player.checkAlone();
      await this.reply(
        message,
        `👍 **Entrei em** ${code(this.channelName(target))} e vou avisar as músicas em <#${message.channelId}>${
          player.app ? '. Cada um ouve no próprio app: quem pede já ouve, e os outros clicam em **Ouvir junto**.' : ''
        }`,
      );
      return player;
    })();
    this.joining.set(serverId, job);
    try {
      return await job;
    } finally {
      this.joining.delete(serverId);
    }
  }

  private async join(ctx: Ctx) {
    const player = this.players.get(ctx.serverId);
    const target = this.client.voiceChannelOf(ctx.serverId, ctx.message.author.id);
    if (player?.channelId && player.channelId === target) {
      player.listen(ctx.message.author.id, true);
      await this.reply(ctx.message, `👍 **Já estou em** ${code(this.channelName(target))}.`);
      return;
    }
    (await this.ensurePlayer(ctx))?.listen(ctx.message.author.id, true);
  }

  private async leave(ctx: Ctx) {
    await this.players.get(ctx.serverId)?.destroy();
    await this.reply(ctx.message, '📭 **Desconectado.**');
  }

  // --- Ver ---------------------------------------------------------------------------------

  private async nowPlaying(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const track = player.queue.current!;
    const pos = player.position();
    const lines = [
      `🎶 **Tocando agora**${player.paused ? ' (pausado ⏸)' : ''}`,
      bold(track.title, 120),
      `${progressBar(pos, track.live ? null : track.duration)} \`${formatDuration(pos)} / ${formatDuration(track.live ? null : track.duration)}\``,
      [
        track.auto ? '📻 Autoplay' : `Pedida por ${bold(track.requester.name, 32)}`,
        player.app ? `🎧 ${plural(player.audienceHere().length, 'pessoa ouvindo', 'pessoas ouvindo')}` : `🔊 ${player.volume}%`,
        loopLabel(player.queue.loop),
        `📻 autoplay ${player.autoplay ? 'ligado' : 'desligado'}`,
        ...(player.app ? [crossfadeLabel(player.crossfade)] : []),
      ].join(' · '),
      // Link com prévia: a capa da música aparece embaixo, como no cartão dos bots de música.
      track.videoId ? `https://youtu.be/${track.videoId}` : track.url,
    ];
    const total = track.live ? null : track.duration;
    await this.reply(ctx.message, lines.join('\n'), {
      ...trackCard(track),
      ...(player.paused ? { anime: 'groove-dorme' as const } : {}),
      playing: !player.paused,
      badge: player.paused ? '⏸ Pausada' : '🎶 Tocando',
      ...(total ? { progress: { value: Math.min(1, Math.max(0, pos / total)), label: `${formatDuration(pos)} / ${formatDuration(total)}` } } : {}),
      fields: [
        { name: 'Pedida por', value: track.auto ? '📻 Autoplay' : bold(track.requester.name, 32) },
        player.app ? { name: 'Ouvindo', value: `🎧 ${plural(player.audienceHere().length, 'pessoa', 'pessoas')}` } : { name: 'Volume', value: `🔊 ${player.volume}%` },
        { name: 'Repetição', value: loopLabel(player.queue.loop) },
        { name: 'Autoplay', value: player.autoplay ? '📻 ligado' : '📻 desligado' },
        ...(player.app ? [{ name: 'Fim da música', value: crossfadeLabel(player.crossfade) }] : []),
      ],
      text: `[Abrir a música](${track.videoId ? `https://youtu.be/${track.videoId}` : track.url})`,
    });
  }

  private async queue(ctx: Ctx) {
    const player = this.players.get(ctx.serverId);
    const cur = player?.queue.current;
    if (!player || !cur) {
      await this.reply(ctx.message, `📭 **A fila está vazia.** Use ${code(`${ctx.prefix}play <música>`)} para começar.`);
      return;
    }
    const up = player.queue.upcoming;
    const pages = Math.max(1, Math.ceil(up.length / PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Number.parseInt(ctx.args, 10) || 1));
    const server = this.client.servers.get(ctx.serverId)?.server.name ?? 'servidor';
    const lines = [bold(`Fila de ${server}`, 80), '__Tocando agora:__', `${describe(cur)}${player.paused ? ' ⏸' : ''}`];
    if (up.length) {
      lines.push('', '__A seguir:__');
      up.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).forEach((t, i) => lines.push(`\`${(page - 1) * PAGE_SIZE + i + 1}.\` ${describe(t)}`));
    } else if (player.autoNext) {
      lines.push('', `📻 **Depois desta (autoplay):** ${code(player.autoNext.title, 60)} · \`${formatDuration(player.autoNext.duration)}\``);
    }
    const known = [cur, ...up].every((t) => t.duration != null);
    const total = [cur, ...up].reduce((acc, t) => acc + (t.duration ?? 0), 0) - player.position();
    lines.push(
      '',
      `**${plural(up.length, 'música', 'músicas')} na fila**${known ? ` · \`${formatDuration(total)}\` no total` : ''} · ${loopLabel(player.queue.loop)} · 📻 autoplay ${player.autoplay ? 'ligado' : 'desligado'}`,
    );
    if (pages > 1) lines.push(`Página ${page}/${pages} · ${code(`${ctx.prefix}fila ${Math.min(pages, page + 1)}`)}`);
    const row = (t: Track, name: string) => ({ name: name.slice(0, 200), value: formatDuration(t.duration), ...(t.videoId ? { video: t.videoId } : { icon: '🎵' }) });
    await this.reply(ctx.message, lines.join('\n'), {
      ...trackCard(cur),
      ...(player.paused ? { anime: 'groove-dorme' as const } : {}),
      playing: !player.paused,
      badge: player.paused ? '⏸ Pausada' : '🎶 Tocando',
      ...(up.length
        ? { rows: up.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((t, i) => row(t, `${(page - 1) * PAGE_SIZE + i + 1}. ${t.title}`)) }
        : player.autoNext
          ? { rows: [row({ ...player.autoNext, requester: cur.requester }, `📻 Depois desta: ${player.autoNext.title}`)] }
          : {}),
      footer: [
        `${plural(up.length, 'música', 'músicas')} na fila`,
        ...(known ? [`${formatDuration(total)} no total`] : []),
        loopLabel(player.queue.loop),
        ...(pages > 1 ? [`página ${page} de ${pages}: ${ctx.prefix}fila ${Math.min(pages, page + 1)}`] : []),
      ].join(' · '),
    });
  }

  // --- Controle ----------------------------------------------------------------------------

  private async skip(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const track = player.queue.current!;
    const author = ctx.message.author.id;
    const djRoleExists = this.client.servers.get(ctx.serverId)?.roles.some((r) => !r.isDefault && r.name.trim().toLowerCase() === 'dj');
    // Quem pediu a música pula na hora; com cargo DJ no servidor, o DJ também.
    const listeners = player.listeners();
    if (track.requester.id === author || (djRoleExists && this.isDj(ctx.serverId, author)) || listeners.length <= 2) {
      // Responde antes de trocar: "Pulada" aparece antes do "Tocando" da próxima.
      await this.reply(ctx.message, '⏩ **Pulada** 👍');
      player.skip();
      return;
    }
    player.votes.add(author);
    const valid = [...player.votes].filter((id) => listeners.includes(id)).length;
    const needed = votesNeeded(listeners.length);
    if (valid >= needed) {
      await this.reply(ctx.message, `⏩ **Pulada** por votação (${valid}/${needed}) 👍`);
      player.skip();
      return;
    }
    await this.reply(ctx.message, `🗳️ **Votos para pular:** ${valid}/${needed}`);
  }

  private async forceSkip(ctx: Ctx) {
    await this.reply(ctx.message, '⏩ **Pulada** 👍');
    this.players.get(ctx.serverId)?.skip();
  }

  private async skipTo(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const n = Number.parseInt(ctx.args, 10);
    const target = Number.isInteger(n) && n >= 1 ? player.queue.upcoming[n - 1] : undefined;
    if (!target) {
      await this.reply(ctx.message, `❌ **Posição inválida.** A fila tem ${plural(player.queue.length, 'música', 'músicas')}.`);
      return;
    }
    await this.reply(ctx.message, `⏩ **Pulando para** ${code(target.title)}`);
    player.skipTo(n);
  }

  private async back(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const prev = player.queue.previous.at(-1);
    if (!prev) {
      await this.reply(ctx.message, '❌ **Não há música anterior.**');
      return;
    }
    await this.reply(ctx.message, `⏮ **Voltando para** ${code(prev.title)}`);
    player.back();
  }

  private async pause(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    if (player.queue.current?.live) {
      await this.reply(ctx.message, '❌ **Não dá para pausar uma transmissão ao vivo.**');
      return;
    }
    await this.reply(ctx.message, player.pause() ? '⏸ **Pausado**' : `❌ **Já está pausado.** Use ${code(`${ctx.prefix}resume`)}.`);
  }

  private async resume(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    await this.reply(ctx.message, player.resume() ? '⏯ **Continuando** 👍' : '❌ **Não está pausado.**');
  }

  private async stop(ctx: Ctx) {
    this.players.get(ctx.serverId)!.stop();
    await this.reply(ctx.message, '⏹ **Parei e limpei a fila.**');
  }

  private async clear(ctx: Ctx) {
    const n = this.players.get(ctx.serverId)!.queue.clear();
    await this.reply(ctx.message, n ? `💥 **Fila limpa** (${plural(n, 'música', 'músicas')}).` : '📭 **A fila já está vazia.**');
  }

  private async remove(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const n = Number.parseInt(ctx.args, 10);
    const track = player.queue.upcoming[n - 1];
    if (!track) {
      await this.reply(ctx.message, `❌ **Use:** ${code(`${ctx.prefix}${ctx.used} <posição na fila>`)}`);
      return;
    }
    // Sem ser DJ, só tira a música que você mesmo pediu.
    if (track.requester.id !== ctx.message.author.id && !this.isDj(ctx.serverId, ctx.message.author.id)) {
      await this.reply(ctx.message, '❌ **Você só pode remover as músicas que você pediu.**');
      return;
    }
    player.queue.remove(n);
    await this.reply(ctx.message, `✅ **Removida:** ${code(track.title)}`);
  }

  private async move(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const [from, to] = ctx.args.split(/\s+/).map((s) => Number.parseInt(s, 10));
    const track = player.queue.move(from ?? NaN, to ?? 1);
    await this.reply(
      ctx.message,
      track ? `✅ **Movida** ${code(track.title)} para a posição **#${to ?? 1}**` : `❌ **Use:** ${code(`${ctx.prefix}${ctx.used} <de> <para>`)}`,
    );
  }

  private async shuffle(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    if (player.queue.length < 2) {
      await this.reply(ctx.message, '❌ **Preciso de pelo menos 2 músicas na fila para embaralhar.**');
      return;
    }
    player.queue.shuffle();
    await this.reply(ctx.message, '🔀 **Fila embaralhada**');
  }

  private async loop(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const arg = ctx.args.toLowerCase();
    const mode =
      /^(off|desligar|desligado|nao|não|0)$/.test(arg) ? 'off'
      : /^(queue|q|fila|tudo|all)$/.test(arg) ? 'queue'
      : /^(song|track|musica|música|one|1)$/.test(arg) ? 'track'
      : player.queue.loop === 'track' ? 'off'
      : 'track';
    player.queue.loop = mode;
    player.autoplayChanged();
    await this.reply(ctx.message, loopMessage(mode));
  }

  private async loopQueue(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    player.queue.loop = player.queue.loop === 'queue' ? 'off' : 'queue';
    player.autoplayChanged();
    await this.reply(ctx.message, loopMessage(player.queue.loop));
  }

  private async seek(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const seconds = parseTime(ctx.args);
    if (seconds == null) {
      await this.reply(ctx.message, `❌ **Use:** ${code(`${ctx.prefix}${ctx.used} 1:30`)}`);
      return;
    }
    const track = player.queue.current!;
    if (track.duration != null && seconds >= track.duration) {
      await this.reply(ctx.message, `❌ **A música tem só** \`${formatDuration(track.duration)}\`.`);
      return;
    }
    await this.reply(ctx.message, player.seek(seconds) ? `⏩ **Fui para** \`${formatDuration(seconds)}\`` : '❌ **Não dá para mudar o tempo de uma transmissão ao vivo.**');
  }

  private async jump(ctx: Ctx, direction: 1 | -1) {
    const player = this.players.get(ctx.serverId)!;
    const amount = ctx.args ? parseTime(ctx.args) : 10;
    if (amount == null) {
      await this.reply(ctx.message, `❌ **Use:** ${code(`${ctx.prefix}${ctx.used} 15`)} (segundos)`);
      return;
    }
    const target = Math.max(0, player.position() + direction * amount);
    const track = player.queue.current!;
    if (track.duration != null && target >= track.duration) {
      await this.reply(ctx.message, '⏩ **Passou do fim: pulando para a próxima.**');
      player.skip();
      return;
    }
    await this.reply(
      ctx.message,
      player.seek(target) ? `${direction > 0 ? '⏩' : '⏪'} **Fui para** \`${formatDuration(target)}\`` : '❌ **Não dá numa transmissão ao vivo.**',
    );
  }

  private async replay(ctx: Ctx) {
    const ok = this.players.get(ctx.serverId)!.seek(0);
    await this.reply(ctx.message, ok ? '🔄 **Recomeçando a música**' : '❌ **Não dá numa transmissão ao vivo.**');
  }

  private async volume(ctx: Ctx) {
    if (this.deps.audio === 'app') {
      await this.reply(ctx.message, '🔊 **Cada um ajusta o próprio volume** no player do Groove, que aparece no app de quem está ouvindo.');
      return;
    }
    const player = this.players.get(ctx.serverId);
    const current = this.deps.settings.get(ctx.serverId).volume ?? 100;
    if (!ctx.args) {
      await this.reply(ctx.message, `🔊 **Volume:** \`${current}%\``);
      return;
    }
    if (!this.isDj(ctx.serverId, ctx.message.author.id)) {
      await this.reply(ctx.message, '❌ **Só quem tem o cargo DJ pode mudar o volume.**');
      return;
    }
    const v = Number.parseInt(ctx.args.replace('%', ''), 10);
    if (!Number.isFinite(v) || v < 0 || v > MAX_VOLUME) {
      await this.reply(ctx.message, `❌ **O volume vai de 0 a ${MAX_VOLUME}.**`);
      return;
    }
    if (player) player.setVolume(v);
    else this.deps.settings.set(ctx.serverId, { volume: v });
    await this.reply(ctx.message, `🔊 **Volume em** \`${v}%\``);
  }

  private async autoplay(ctx: Ctx) {
    const on = !(this.deps.settings.get(ctx.serverId).autoplay ?? true);
    this.deps.settings.set(ctx.serverId, { autoplay: on });
    this.players.get(ctx.serverId)?.autoplayChanged();
    await this.reply(
      ctx.message,
      on
        ? '📻 **Autoplay ligado:** quando a fila acabar, eu continuo com músicas no mesmo estilo.'
        : '📻 **Autoplay desligado:** paro quando a fila acabar.',
    );
  }

  /** Transição no fim de cada música: a próxima entra por cima, uma abaixando e a outra subindo. */
  private async crossfade(ctx: Ctx) {
    const { message, prefix, used } = ctx;
    if (this.deps.audio !== 'app') {
      await this.reply(message, '🎚️ **A transição entre músicas só existe quando cada um ouve no próprio app.**');
      return;
    }
    const current = this.deps.settings.get(ctx.serverId).crossfade ?? DEFAULT_CROSSFADE;
    const arg = ctx.args.trim().toLowerCase();
    const how = `Mude com ${code(`${prefix}${used} 8`)} (de 1 a ${MAX_CROSSFADE} segundos) ou desligue com ${code(`${prefix}${used} off`)}.`;
    if (!arg) {
      await this.reply(
        message,
        current
          ? `🎚️ **Transição de** \`${current} s\`: no fim de cada música, a próxima entra por cima. ${how}`
          : `🎚️ **Transição desligada:** uma música termina e a outra começa. Ligue com ${code(`${prefix}${used} on`)}.`,
      );
      return;
    }
    if (!this.isDj(ctx.serverId, message.author.id)) {
      await this.reply(message, '❌ **Só quem tem o cargo DJ pode mudar a transição.**');
      return;
    }
    const seconds = /^(off|desligar|desliga|desligada|nao|não|0)$/.test(arg)
      ? 0
      : /^(on|ligar|liga|ligada|sim)$/.test(arg)
        ? DEFAULT_CROSSFADE
        : Number.parseInt(arg.replace(/\s*(s|seg|segundos?)$/, ''), 10);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > MAX_CROSSFADE) {
      await this.reply(message, `❌ **A transição vai de 1 a ${MAX_CROSSFADE} segundos** (ou ${code(`${prefix}${used} off`)} para desligar).`);
      return;
    }
    this.deps.settings.set(ctx.serverId, { crossfade: seconds });
    this.players.get(ctx.serverId)?.crossfadeChanged();
    await this.reply(
      message,
      seconds
        ? `🎚️ **Transição de** \`${seconds} s\`: no fim de cada música, a próxima entra por cima, uma abaixando e a outra subindo.`
        : '🎚️ **Transição desligada:** uma música termina e a outra começa.',
    );
  }

  private async removeDupes(ctx: Ctx) {
    const n = this.players.get(ctx.serverId)!.queue.removeDupes();
    await this.reply(ctx.message, n ? `✅ **Tirei ${plural(n, 'música repetida', 'músicas repetidas')}.**` : '👌 **Não há músicas repetidas na fila.**');
  }

  /** Tira da fila as músicas de quem já saiu da chamada. */
  private async leaveCleanup(ctx: Ctx) {
    const player = this.players.get(ctx.serverId)!;
    const present = new Set(player.listeners());
    const before = player.queue.length;
    player.queue.upcoming = player.queue.upcoming.filter((t) => t.auto || present.has(t.requester.id));
    const n = before - player.queue.length;
    await this.reply(ctx.message, n ? `✅ **Tirei ${plural(n, 'música', 'músicas')} de quem saiu da chamada.**` : '👌 **Todas as músicas são de quem está aqui.**');
  }

  // --- Servidor ----------------------------------------------------------------------------

  private async announce(ctx: Ctx) {
    const on = this.deps.settings.get(ctx.serverId).announce === false;
    this.deps.settings.set(ctx.serverId, { announce: on });
    await this.reply(ctx.message, on ? '📣 **Vou avisar** cada música que começar a tocar.' : '🔕 **Não vou mais avisar** cada música que começar.');
  }

  private async prefix(ctx: Ctx) {
    const next = ctx.args.trim();
    if (!next) {
      await this.reply(ctx.message, `Meu prefixo aqui é ${code(ctx.prefix)}.`);
      return;
    }
    if (!(await this.check(ctx, 'manage'))) return;
    if (next.length > 5 || /\s|`/.test(next)) {
      await this.reply(ctx.message, '❌ **O prefixo tem até 5 caracteres, sem espaços.**');
      return;
    }
    this.deps.settings.set(ctx.serverId, { prefix: next });
    await this.reply(ctx.message, `✅ **Prefixo agora é** ${code(next)}. Ex.: ${code(`${next}play`)}`);
  }

  private async ping(ctx: Ctx) {
    const started = Date.now();
    await this.client.api('GET', '/auth/me').catch(() => null);
    await this.reply(ctx.message, `🏓 **Pong!** \`${Date.now() - started} ms\` até o servidor`);
  }

  private async help(ctx: Ctx) {
    const p = ctx.prefix;
    const c = (s: string) => `\`${p}${s}\``;
    await this.reply(
      ctx.message,
      [
        `🎵 **Groove — comandos** (prefixo ${code(p)})`,
        '**Tocar**',
        `${c('play <música ou link>')} toca ou põe na fila (YouTube, YouTube Music, ${this.deps.audio === 'app' ? '' : 'SoundCloud, '}Spotify) ·${c('playtop')} · ${c('playskip')} · ${c('search <busca>')} · ${c('join')}`,
        '**Controle**',
        `${c('pause')} · ${c('resume')} · ${c('skip')} (votação) · ${c('forceskip')} · ${c('back')} · ${c('seek 1:30')} · ${c('forward 15')} · ${c('rewind 15')} · ${c('replay')} · ${c('volume 80')} · ${c('stop')} · ${c('leave')}`,
        '**Fila**',
        `${c('queue')} · ${c('np')} · ${c('skipto 3')} · ${c('move 4 1')} · ${c('remove 2')} · ${c('shuffle')} · ${c('loop')} · ${c('loopqueue')} · ${c('removedupes')} · ${c('leavecleanup')} · ${c('clear')}`,
        '**Autoplay**',
        `${c('autoplay')} liga/desliga: quando a fila acaba, eu continuo com músicas no mesmo estilo da última.`,
        ...(this.deps.audio === 'app'
          ? [
              `${c('crossfade 6')} transição: no fim de cada música, a próxima entra por cima, com fade (${c('crossfade off')} desliga).`,
              '**Ouvir**',
              'Cada um ouve no próprio app, com o próprio volume: quem pede música já ouve; quem está na chamada clica em **Ouvir junto**.',
            ]
          : []),
        '**Servidor**',
        `${c('prefix <novo>')} · ${c('announce')} (avisar cada música) · ${c('ping')}`,
        `Em português também: ${c('tocar')}, ${c('pular')}, ${c('pausar')}, ${c('continuar')}, ${c('fila')}, ${c('repetir')}, ${c('embaralhar')}, ${c('sair')}…`,
        'Com um cargo chamado **DJ** no servidor, só ele (e quem gerencia canais) controla a música.',
      ].join('\n'),
      {
        anime: 'groove-mestre',
        title: 'Comandos do Groove',
        subtitle: `Escreva ${p} antes do comando`,
        text: `Comece com ${c('play <música ou link>')}: nome da música, YouTube${this.deps.audio === 'app' ? '' : ', SoundCloud'} ou Spotify.`,
        fields: [
          { name: '▶️ Tocar', value: ['play', 'playtop', 'playskip', 'search', 'join'].map(c).join(' ') },
          { name: '🎛️ Controle', value: ['pause', 'resume', 'skip', 'forceskip', 'back', 'seek 1:30', 'replay', 'volume 80', 'stop', 'leave'].map(c).join(' ') },
          { name: '📃 Fila', value: ['queue', 'np', 'skipto 3', 'move 4 1', 'remove 2', 'shuffle', 'loop', 'loopqueue', 'clear'].map(c).join(' ') },
          { name: '⚙️ Servidor', value: ['prefix <novo>', 'announce', 'ping'].map(c).join(' ') },
          {
            name: '📻 Autoplay',
            value: `${c('autoplay')} continua com músicas no mesmo estilo quando a fila acaba.${this.deps.audio === 'app' ? ` ${c('crossfade 6')} mistura o fim de uma com o começo da outra.` : ''}`,
            wide: true,
          },
          ...(this.deps.audio === 'app' ? [{ name: '🎧 Ouvir', value: 'Quem pede música já ouve. Quem está na chamada clica em **Ouvir junto**.', wide: true }] : []),
        ],
        footer: 'Também em português: tocar, pular, pausar, fila, repetir, sair. Com um cargo "DJ" no servidor, só ele controla a música.',
      },
    );
  }

  // --- Ajudantes ---------------------------------------------------------------------------

  private channelName(channelId: string): string {
    return this.client.channel(channelId)?.name ?? 'canal de voz';
  }

  private nameOf(serverId: string, userId: string): string {
    return this.client.member(serverId, userId)?.displayName ?? 'alguém';
  }

  /** `card`: o visual no chat; no painel, a resposta é só o texto. */
  private reply(message: Message, content: string, card?: Card) {
    const sink = this.sinks.get(message);
    if (sink) {
      sink.push(content);
      return Promise.resolve(null);
    }
    return this.client.send(message.channelId, content, { card: card ?? moodCard(content) }).catch((err: Error) => {
      console.error(`[groove] não consegui responder: ${err.message}`);
      return null;
    });
  }
}

/** Tira a formatação do chat (negrito, código, menções de canal) para mostrar no painel. */
function plainText(text: string): string {
  return text.replace(/\*\*|__|`/g, '').replace(/<#[\w-]+>/g, 'o chat').trim();
}

function crossfadeLabel(seconds: number): string {
  return seconds ? `🎚️ transição de ${seconds} s` : '🎚️ sem transição';
}

function loopLabel(mode: 'off' | 'track' | 'queue'): string {
  return mode === 'track' ? '🔂 repetindo a música' : mode === 'queue' ? '🔁 repetindo a fila' : '➡️ sem repetição';
}

function loopMessage(mode: 'off' | 'track' | 'queue'): string {
  return mode === 'track' ? '🔂 **Repetindo a música atual**' : mode === 'queue' ? '🔁 **Repetindo a fila**' : '➡️ **Repetição desligada**';
}

