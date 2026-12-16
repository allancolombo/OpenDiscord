/**
 * B3: o Groove no modo "app". O bot não manda áudio: cada pessoa toca a música no próprio player do
 * YouTube (pela internet dela) e se acerta pelo relógio que vem no estado do painel (a música e em que
 * segundo ela está). Quem pede música já ouve; quem está na chamada recebe o convite "Ouvir junto".
 *
 * Fica num canto da tela, como a rádio da chamada, e continua tocando em qualquer tela do app
 * enquanto estou na chamada. O player conta ao bot quanto a música dura (ele nem sempre sabe), quando
 * ela acabou e quando ela não toca fora do YouTube (aí o bot procura outra versão).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, HeadphoneOff, Headphones, ListMusic, Music, Pause, Play, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { create } from 'zustand';
import {
  botPanelAction,
  elapsedNow,
  fadeProgress,
  formatTime,
  isAppMusic,
  openBotPanel,
  trackThumb,
  useAppMusicBot,
  useBotPanel,
  useListening,
  type PanelEntry,
  type PanelReply,
  type PanelTrack,
} from '../botPanel';
import { toast, useApp } from '../state';
import { cls, readLocal, writeLocal } from '../util';
import { useVoice } from '../voice/store';
import { connectPlayer, embedUrl, YT, type PlayerControl, type PlayerInfo } from '../voice/youtube';

const VOL_KEY = 'opendiscord.grooveVolume';

interface DockStore {
  /** volume da música, só para mim (0 a 100) */
  volume: number;
  /** player recolhido (só a barrinha de cima) */
  collapsed: boolean;
  /** convites recusados ("bot:canal"): não pergunta de novo enquanto o bot estiver nessa chamada */
  dismissed: Record<string, true>;
  /** cliquei em ouvir/parar e o estado do bot ainda não mostra: o player já reage ao clique */
  wanted: Record<string, boolean>;
  /** painéis de bot abertos na tela da chamada: com um aberto, o player fica só com a barrinha de cima */
  panels: number;
}

const savedVolume = Number(readLocal(VOL_KEY));
export const useGrooveDock = create<DockStore>(() => ({
  volume: Number.isFinite(savedVolume) && readLocal(VOL_KEY) !== null ? Math.min(100, Math.max(0, savedVolume)) : 60,
  collapsed: false,
  dismissed: {},
  wanted: {},
  panels: 0,
}));

export function setGrooveVolume(volume: number) {
  useGrooveDock.setState({ volume });
  writeLocal(VOL_KEY, String(volume));
}

function forgetWanted(botId: string) {
  useGrooveDock.setState((s) => {
    if (!(botId in s.wanted)) return s;
    const wanted = { ...s.wanted };
    delete wanted[botId];
    return { wanted };
  });
}

// O estado do bot confirmou o clique (ou o bot saiu): esquece o que estava esperando. O bot saiu da
// chamada: o próximo convite dele volta a aparecer.
useBotPanel.subscribe((s) => {
  const me = useApp.getState().me?.id;
  const { wanted, dismissed } = useGrooveDock.getState();
  for (const [botId, on] of Object.entries(wanted)) {
    const entry = s.panels[botId];
    if (!entry || !!(me && entry.state.listeners?.includes(me)) === on) forgetWanted(botId);
  }
  const gone = Object.keys(dismissed).filter((k) => !s.panels[k.split(':')[0]!]);
  if (gone.length) {
    useGrooveDock.setState((d) => {
      const next = { ...d.dismissed };
      for (const k of gone) delete next[k];
      return { dismissed: next };
    });
  }
});

/** Eu estou ouvindo a música desse bot (contando o clique que o bot ainda não confirmou). */
export function useMeListening(botId: string | null): boolean {
  const me = useApp((s) => s.me?.id);
  const confirmed = useBotPanel((s) => !!(botId && me && s.panels[botId]?.state.listeners?.includes(me)));
  const wanted = useGrooveDock((s) => (botId ? s.wanted[botId] : undefined));
  return wanted ?? confirmed;
}

/** Ouvir junto (ou parar de ouvir). */
export async function setGrooveListening(botId: string, on: boolean) {
  useGrooveDock.setState((s) => ({ wanted: { ...s.wanted, [botId]: on } }));
  const reply = await botPanelAction(botId, 'listen', { on });
  if (reply.error || reply.ok === false) {
    forgetWanted(botId);
    toast(reply.error ?? reply.message ?? 'Não deu para ouvir agora. Tente de novo.');
  }
}

/** Nome do bot no servidor da chamada. */
function useBotName(botId: string): string {
  return useApp((s) => {
    const serverId = useVoice.getState().serverId;
    return (serverId && s.details[serverId]?.members.find((m) => m.id === botId)?.displayName) || 'Groove';
  });
}

/** Resposta do bot a um botão do player: só aparece se diz algo (votação, cargo DJ, erro). */
function showReply(reply: PanelReply) {
  const text = reply.error ?? reply.message;
  if (text && (reply.error || reply.ok === false || /voto/i.test(text))) toast(text);
}

/** O player (ou o convite) da música do bot, no canto da tela. Montado uma vez no App. */
export function BotMusicDock() {
  const connected = useVoice((s) => s.status === 'connected');
  const botId = useAppMusicBot();
  if (!connected || !botId) return null;
  return <Dock botId={botId} />;
}

function Dock({ botId }: { botId: string }) {
  const entry = useBotPanel((s) => s.panels[botId]);
  const listening = useMeListening(botId);
  const collapsed = useGrooveDock((s) => s.collapsed || s.panels > 0);
  const panelOpen = useGrooveDock((s) => s.panels > 0);
  const dismissed = useGrooveDock((s) => !!entry && !!s.dismissed[`${botId}:${entry.channelId}`]);
  const name = useBotName(botId);
  if (!isAppMusic(entry)) return null;
  const cur = entry.state.current!;

  if (!listening) {
    return dismissed || panelOpen ? null : <Invite botId={botId} entry={entry} name={name} />;
  }
  return (
    <div className={cls('radio-dock', 'groove-dock', collapsed && 'collapsed')} role="region" aria-label={`Música do ${name}`}>
      <div className="radio-dock-head">
        <Music size={15} className="radio-dock-icon" />
        <span className="truncate radio-dock-title" title={cur.title}>
          {cur.title}
        </span>
        {!panelOpen && (
          <button
            type="button"
            className="icon-btn sm"
            onClick={() => useGrooveDock.setState({ collapsed: !collapsed })}
            title={collapsed ? 'Abrir o player' : 'Recolher'}
            aria-label={collapsed ? `Abrir o player do ${name}` : `Recolher o player do ${name}`}
          >
            {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        )}
      </div>
      <Players botId={botId} entry={entry} hidden={collapsed} />
      {!collapsed && <Bar botId={botId} entry={entry} />}
    </div>
  );
}

/** "Fulano está tocando X": ouvir junto ou agora não. */
function Invite({ botId, entry, name }: { botId: string; entry: PanelEntry; name: string }) {
  const cur = entry.state.current!;
  const thumb = trackThumb(cur.videoId);
  const listeners = entry.state.listeners?.length ?? 0;
  return (
    <div className="groove-invite" role="region" aria-label={`Convite para ouvir o ${name}`}>
      <span className="groove-cover" style={thumb ? { backgroundImage: `url(${thumb})` } : undefined} aria-hidden>
        {!thumb && <Music size={20} />}
      </span>
      <div className="groove-invite-text">
        <span className="groove-invite-kicker">
          <Music size={12} /> {name} está tocando
        </span>
        <strong className="truncate" title={cur.title}>
          {cur.title}
        </strong>
        <span className="dim small truncate">
          {cur.auto ? 'Autoplay' : `Pedida por ${cur.requester.name}`}
          {listeners > 0 && ` · ${listeners} ouvindo`}
        </span>
      </div>
      <div className="groove-invite-actions">
        <button type="button" className="btn primary sm" onClick={() => void setGrooveListening(botId, true)}>
          <Headphones size={15} /> Ouvir junto
        </button>
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => useGrooveDock.setState((s) => ({ dismissed: { ...s.dismissed, [`${botId}:${entry.channelId}`]: true } }))}
        >
          Agora não
        </button>
      </div>
    </div>
  );
}

function Bar({ botId, entry }: { botId: string; entry: PanelEntry }) {
  const s = entry.state;
  const cur = s.current!;
  const volume = useGrooveDock((d) => d.volume);
  const [now, setNow] = useState(() => elapsedNow(entry));
  useEffect(() => {
    setNow(elapsedNow(entry));
    if (s.paused) return;
    const t = window.setInterval(() => setNow(elapsedNow(entry)), 1000);
    return () => window.clearInterval(t);
  }, [entry, s.paused]);
  const act = (action: string) => void botPanelAction(botId, action).then(showReply);

  return (
    <div className="radio-bar">
      <div className="radio-progress" aria-hidden>
        <span style={{ width: cur.duration ? `${Math.min(100, (now / cur.duration) * 100)}%` : '0%' }} />
      </div>
      <div className="radio-buttons">
        <button
          type="button"
          className="icon-btn sm"
          onClick={() => act(s.paused ? 'resume' : 'pause')}
          disabled={cur.live}
          title={s.paused ? 'Continuar para todos' : 'Pausar para todos'}
          aria-label={s.paused ? 'Continuar a música' : 'Pausar a música'}
        >
          {s.paused ? <Play size={16} /> : <Pause size={16} />}
        </button>
        <button type="button" className="icon-btn sm" onClick={() => act('skip')} title="Pular (ou votar para pular)" aria-label="Pular música">
          <SkipForward size={16} />
        </button>
        <span className="radio-time dim small">
          {formatTime(cur.live ? null : now)}
          {cur.duration ? ` / ${formatTime(cur.duration)}` : ''}
        </span>
        <span className="spacer" />
        <label className="radio-volume" title="Seu volume (só você ouve a diferença)">
          {volume > 0 ? <Volume2 size={14} /> : <VolumeX size={14} />}
          <input type="range" min={0} max={100} step={1} value={volume} aria-label="Seu volume da música" onChange={(e) => setGrooveVolume(Number(e.target.value))} />
        </label>
        <button type="button" className="icon-btn sm" onClick={() => openBotPanel(botId)} title="Fila e controles (na tela da chamada)" aria-label="Abrir a fila e os controles">
          <ListMusic size={16} />
        </button>
        <button type="button" className="icon-btn sm" onClick={() => void setGrooveListening(botId, false)} title="Parar de ouvir" aria-label="Parar de ouvir">
          <HeadphoneOff size={16} />
        </button>
      </div>
    </div>
  );
}

/** Volume de cada lado da transição (potência igual: a soma das duas não afunda no meio). */
const fadeInGain = (p: number) => Math.sin((p * Math.PI) / 2);
const fadeOutGain = (p: number) => Math.cos((p * Math.PI) / 2);

/**
 * O player da música atual e, durante a transição, o da anterior: ela continua tocando até o fim,
 * abaixando (e sumindo da tela) enquanto a nova sobe. Os dois seguem o relógio do bot, então a
 * transição acontece igual para todo mundo.
 */
function Players({ botId, entry, hidden }: { botId: string; entry: PanelEntry; hidden: boolean }) {
  const cur = entry.state.current!;
  const [shown, setShown] = useState<PanelTrack>(cur);
  const [leaving, setLeaving] = useState<PanelTrack | null>(null);
  // Trocou a música: se o bot diz que a nova entrou por cima desta, esta fica tocando para sair aos poucos.
  if (shown.key !== cur.key) {
    setShown(cur);
    setLeaving(entry.state.fade?.from === shown.key && shown.videoId ? shown : null);
  }
  const fade = entry.state.fade;
  const fading = !!leaving && !!fade && fade.from === leaving.key && !entry.state.paused;

  // A transição acabou (pelo relógio do bot), pausaram ou pularam: o player da anterior sai.
  useEffect(() => {
    if (!leaving) return;
    if (!fading || !fade) {
      setLeaving(null);
      return;
    }
    const ms = Math.max(0, (fade.seconds - elapsedNow(entry)) * 1000) + 300;
    const t = window.setTimeout(() => setLeaving(null), ms);
    return () => window.clearTimeout(t);
  }, [fading, entry]);

  if (!cur.videoId && !fading) {
    return hidden ? null : (
      <div className="radio-off">
        <Music size={18} />
        <span>Esta música não toca no app</span>
      </div>
    );
  }
  // A ordem importa: a anterior vem antes e a nova entra depois dela, sem mover o player que já
  // está tocando (mover um iframe na página faz ele recarregar).
  return (
    <div className={cls('radio-video', 'groove-video', hidden && 'hidden')}>
      {fading && leaving && <GroovePlayer key={leaving.key} botId={botId} track={leaving} entry={entry} leaving />}
      {cur.videoId ? <GroovePlayer key={cur.key} botId={botId} track={cur} entry={entry} /> : null}
    </div>
  );
}

/**
 * Um player sincronizado: abre a música no segundo em que o bot diz que ela está, corrige quando
 * escapa mais de 2,5 s (anúncio, internet lenta) e segue pausa e pulo do bot. Na transição, o da
 * música nova sobe de volume pelo relógio do bot; o da anterior (`leaving`) para de seguir o bot,
 * toca até o fim e abaixa até sumir.
 */
function GroovePlayer({ botId, track, entry, leaving = false }: { botId: string; track: PanelTrack; entry: PanelEntry; leaving?: boolean }) {
  const key = track.key;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ctl = useRef<PlayerControl | null>(null);
  const info = useRef<PlayerInfo | null>(null);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  const volume = useGrooveDock((s) => s.volume);
  const deafened = useVoice((s) => s.deafened || s.serverDeafened);
  const baseRef = useRef(volume);
  baseRef.current = deafened ? 0 : volume;
  /** último volume mandado ao player (não manda o mesmo de novo) */
  const sentVolume = useRef(-1);

  // Abre já no segundo certo (quem entra no meio da música não começa do zero).
  const src = useMemo(() => embedUrl(track.videoId!, { start: elapsedNow(entry), controls: false }), [key]);

  /** Meu volume vezes a transição: a nova sobe, a anterior abaixa (e some da tela). */
  function applyVolume() {
    const c = ctl.current;
    if (!c || !info.current?.ready) return;
    const p = fadeProgress(entryRef.current);
    const gain = leavingRef.current ? fadeOutGain(p) : fadeInGain(p);
    const base = baseRef.current;
    // Na transição, nunca 0 com o meu volume ligado: 0 deixa o player do YouTube mudo (e ele lembra
    // disso no próximo vídeo); 1% já não se ouve.
    const v = base > 0 ? Math.max(1, Math.round(base * gain)) : 0;
    if (leavingRef.current && iframeRef.current) iframeRef.current.style.opacity = gain.toFixed(2);
    if (v === sentVolume.current) return;
    sentVolume.current = v;
    c.volume(v);
  }

  useEffect(() => {
    const f = iframeRef.current;
    if (!f) return;
    const sent = { meta: false, broken: false, ended: false };
    let readyOnce = false;
    const c = connectPlayer(f, (next) => {
      info.current = next;
      if (next.ready && !readyOnce) {
        readyOnce = true;
        sentVolume.current = -1;
        applyVolume();
        sync();
      }
      // A anterior, saindo na transição, não conta mais nada ao bot.
      if (leavingRef.current) return;
      // Abriu: o bot fica sabendo quanto dura (o link colado não diz) e que a música toca.
      if (!sent.meta && next.duration > 0) {
        sent.meta = true;
        void botPanelAction(botId, 'meta', { key, duration: next.duration });
      }
      // Não toca fora do YouTube (ou foi removida): o bot procura outra versão.
      if (next.error !== null && !sent.broken) {
        sent.broken = true;
        void botPanelAction(botId, 'broken', { key, code: next.error });
      }
      if (next.state === YT.ENDED && !sent.ended) {
        sent.ended = true;
        void botPanelAction(botId, 'ended', { key });
      } else if (next.state === YT.PLAYING && next.time < 5) sent.ended = false;
    });
    ctl.current = c;
    return () => {
      c.dispose();
      ctl.current = null;
      info.current = null;
    };
  }, [src]);

  function sync() {
    const c = ctl.current;
    const i = info.current;
    // A anterior só termina: o relógio do bot já é o da música nova.
    if (!c || !i?.ready || leavingRef.current) return;
    const s = entryRef.current.state;
    const live = !!s.current?.live;
    const exp = elapsedNow(entryRef.current);
    if (!s.paused) {
      if (i.state === YT.ENDED) {
        // Repetindo a música: o bot voltou para o começo.
        if (!live && i.duration > 0 && exp < i.duration - 3) {
          c.seek(exp);
          c.play();
        }
        return;
      }
      if (i.state !== YT.PLAYING && i.state !== YT.BUFFERING) c.play();
      if (!live && i.duration > 0 && exp < i.duration && Math.abs(i.time - exp) > 2.5) c.seek(exp);
    } else {
      if (i.state === YT.PLAYING || i.state === YT.BUFFERING) c.pause();
      if (!live && Math.abs(i.time - s.elapsed) > 1) c.seek(s.elapsed);
    }
  }

  useEffect(() => {
    const t = window.setInterval(sync, 1000);
    return () => window.clearInterval(t);
  }, [src]);
  useEffect(() => {
    sync();
  }, [entry]);
  // Meu volume mudou, ou a transição está andando (a cada 100 ms, até ela acabar).
  useEffect(() => {
    applyVolume();
    if (!leaving && fadeProgress(entry) >= 1) return;
    const t = window.setInterval(() => {
      applyVolume();
      if (!leavingRef.current && fadeProgress(entryRef.current) >= 1) window.clearInterval(t);
    }, 100);
    return () => window.clearInterval(t);
  }, [entry, leaving, volume, deafened]);

  return (
    <iframe
      ref={iframeRef}
      key={src}
      className={cls(leaving && 'leaving')}
      src={src}
      title={track.title}
      allow="autoplay; encrypted-media"
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}

/**
 * O fone por cima da foto de quem está ouvindo, no quadro da chamada (como a coroa: no mesmo lugar
 * da foto, acompanhando o tamanho dela).
 */
export function TileHeadset({ userId }: { userId: string }) {
  const listening = useListening(userId);
  if (!listening) return null;
  return (
    <svg className="tile-headset" viewBox="-70 -70 140 140" role="img" aria-label="Ouvindo a música do bot">
      <title>Ouvindo a música do bot</title>
      <path className="hs-band-shadow" d="M -56 2 A 56 66 0 0 1 56 2" />
      <path className="hs-band" d="M -56 2 A 56 66 0 0 1 56 2" />
      <rect className="hs-cup" x="-66" y="-12" width="19" height="38" rx="8" />
      <rect className="hs-cup" x="47" y="-12" width="19" height="38" rx="8" />
      <rect className="hs-shine" x="-61" y="-6" width="4" height="22" rx="2" />
      <rect className="hs-shine" x="52" y="-6" width="4" height="22" rx="2" />
    </svg>
  );
}

/** O fone pequeno ao lado do nome na lista do canal de voz. */
export function ListeningIcon({ userId }: { userId: string }) {
  const listening = useListening(userId);
  if (!listening) return null;
  return <Headphones size={14} className="voice-user-listening" aria-label="Ouvindo a música do bot" />;
}
