/**
 * Rádio da chamada: o player pequeno no canto (continua tocando em qualquer tela do app enquanto
 * estou na chamada) e o painel para colar músicas na fila.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronUp, Headphones, HeadphoneOff, ListMusic, Music, Pause, Play, SkipForward, Square, Volume2, VolumeX, X } from 'lucide-react';
import { useApp } from '../state';
import { cls } from '../util';
import { useVoice } from '../voice/store';
import { connectPlayer, embedUrl, YT, youtubeThumb, type PlayerControl, type PlayerInfo } from '../voice/youtube';
import {
  addToRadio,
  radioBroken,
  radioControl,
  radioMeta,
  radioPosition,
  setRadioCollapsed,
  setRadioListening,
  setRadioVolume,
  useRadio,
  type RadioItem,
  type RadioState,
} from '../voice/radio';
import { closeContextMenu, openMenuAt } from './ContextMenu';

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function useAddedByName(item: RadioItem | undefined) {
  return useApp((s) => {
    if (!item) return '';
    const serverId = useVoice.getState().serverId;
    const m = serverId ? s.details[serverId]?.members.find((x) => x.id === item.addedBy) : undefined;
    return m?.displayName ?? (s.me?.id === item.addedBy ? 'você' : 'alguém');
  });
}

/** Botão da rádio nos controles da chamada: abre o painel da fila. */
export function openRadioMenu(anchor: HTMLElement) {
  openMenuAt(anchor, [{ key: 'radio', content: <RadioPanel /> }], 'Rádio da chamada');
}

export function RadioPanel() {
  const radio = useRadio((s) => s.radio);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => input.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    const ok = await addToRadio(url);
    setBusy(false);
    if (ok) setUrl('');
  }

  return (
    <div className="radio-panel">
      <form className="ytp-form" onSubmit={(e) => void submit(e)}>
        <input
          ref={input}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Cole o link de uma música do YouTube"
          aria-label="Link da música no YouTube"
          inputMode="url"
        />
        <button type="submit" className="btn primary sm" disabled={!url.trim() || busy}>
          <Music size={15} /> {radio ? 'Pôr na fila' : 'Tocar na rádio'}
        </button>
      </form>
      {radio ? (
        <RadioQueue radio={radio} />
      ) : (
        <p className="menu-note">Todo mundo da chamada ouve junto, com volume separado da voz. Qualquer um adiciona, pausa e pula.</p>
      )}
    </div>
  );
}

function RadioQueue({ radio }: { radio: RadioState }) {
  return (
    <ol className="radio-queue">
      {radio.queue.map((item, i) => (
        <QueueRow key={item.id} item={item} current={i === 0} />
      ))}
    </ol>
  );
}

function QueueRow({ item, current }: { item: RadioItem; current: boolean }) {
  const by = useAddedByName(item);
  return (
    <li className={cls('radio-row', current && 'current')}>
      <img src={youtubeThumb(item.videoId)} alt="" />
      <span className="radio-row-text">
        <strong className="truncate">{item.title ?? 'Música do YouTube'}</strong>
        <span className="dim small truncate">
          {current ? 'Tocando agora' : `Pedida por ${by}`}
          {item.duration ? ` · ${fmt(item.duration)}` : ''}
        </span>
      </span>
      {current ? (
        <button type="button" className="icon-btn sm" onClick={() => radioControl('skip', item.id)} title="Pular" aria-label="Pular música">
          <SkipForward size={15} />
        </button>
      ) : (
        <button type="button" className="icon-btn sm" onClick={() => radioControl('remove', item.id)} title="Tirar da fila" aria-label="Tirar da fila">
          <X size={15} />
        </button>
      )}
    </li>
  );
}

/**
 * Player da rádio, sempre montado enquanto estou na chamada com a rádio tocando. Mostra o vídeo
 * pequeno (o YouTube exige o player visível) com os controles; recolhido, vira uma barrinha.
 */
export function RadioDock() {
  const radio = useRadio((s) => s.radio);
  const listening = useRadio((s) => s.listening);
  const collapsed = useRadio((s) => s.collapsed);
  const connected = useVoice((s) => s.status === 'connected');
  if (!connected || !radio) return null;
  const cur = radio.queue[0]!;
  return (
    <div className={cls('radio-dock', collapsed && 'collapsed')} role="region" aria-label="Rádio da chamada">
      <div className="radio-dock-head">
        <Music size={15} className="radio-dock-icon" />
        <span className="truncate radio-dock-title" title={cur.title ?? undefined}>
          {cur.title ?? 'Rádio da chamada'}
        </span>
        <button type="button" className="icon-btn sm" onClick={() => setRadioCollapsed(!collapsed)} title={collapsed ? 'Abrir o player' : 'Recolher'} aria-label={collapsed ? 'Abrir o player da rádio' : 'Recolher o player da rádio'}>
          {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        </button>
      </div>
      {listening ? (
        <RadioPlayer radio={radio} item={cur} hidden={collapsed} />
      ) : (
        !collapsed && (
          <div className="radio-off">
            <HeadphoneOff size={18} />
            <span>Rádio desligada só para você</span>
          </div>
        )
      )}
      {!collapsed && <RadioBar radio={radio} item={cur} listening={listening} />}
    </div>
  );
}

function RadioBar({ radio, item, listening }: { radio: RadioState; item: RadioItem; listening: boolean }) {
  const volume = useRadio((s) => s.volume);
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, []);
  const pos = Math.min(radioPosition(radio), item.duration ?? Infinity);
  return (
    <div className="radio-bar">
      <div className="radio-progress" aria-hidden>
        <span style={{ width: item.duration ? `${(pos / item.duration) * 100}%` : '0%' }} />
      </div>
      <div className="radio-buttons">
        <button type="button" className="icon-btn sm" onClick={() => radioControl(radio.playing ? 'pause' : 'play')} title={radio.playing ? 'Pausar para todos' : 'Continuar para todos'} aria-label={radio.playing ? 'Pausar a rádio' : 'Continuar a rádio'}>
          {radio.playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button type="button" className="icon-btn sm" onClick={() => radioControl('skip', item.id)} title="Pular para a próxima" aria-label="Pular música">
          <SkipForward size={16} />
        </button>
        <span className="radio-time dim small">
          {fmt(pos)}
          {item.duration ? ` / ${fmt(item.duration)}` : ''}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn sm"
          onClick={(e) => openRadioMenu(e.currentTarget)}
          title={`Fila (${radio.queue.length})`}
          aria-label="Ver a fila e adicionar músicas"
        >
          <ListMusic size={16} />
        </button>
        <button
          type="button"
          className="icon-btn sm"
          onClick={() => setRadioListening(!listening)}
          title={listening ? 'Desligar a rádio só para mim' : 'Ligar a rádio para mim'}
          aria-label={listening ? 'Desligar a rádio só para mim' : 'Ligar a rádio para mim'}
        >
          {listening ? <Headphones size={16} /> : <HeadphoneOff size={16} />}
        </button>
        <label className="radio-volume" title="Volume da rádio (só para você)">
          {volume > 0 ? <Volume2 size={14} /> : <VolumeX size={14} />}
          <input type="range" min={0} max={100} step={5} value={volume} aria-label="Volume da rádio" onChange={(e) => setRadioVolume(Number(e.target.value))} />
        </label>
        <button type="button" className="icon-btn sm danger-text" onClick={() => radioControl('stop')} title="Encerrar a rádio para todos" aria-label="Encerrar a rádio para todos">
          <Square size={14} />
        </button>
      </div>
    </div>
  );
}

/** O player sincronizado (como o do Assistir juntos, sem dono: o estado do canal manda em todos). */
function RadioPlayer({ radio, item, hidden }: { radio: RadioState; item: RadioItem; hidden: boolean }) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ctl = useRef<PlayerControl | null>(null);
  const info = useRef<PlayerInfo | null>(null);
  const radioRef = useRef(radio);
  radioRef.current = radio;
  const volume = useRadio((s) => s.volume);
  const deafened = useVoice((s) => s.deafened || s.serverDeafened);
  const volumeRef = useRef(volume);
  volumeRef.current = deafened ? 0 : volume;
  const metaSent = useRef(false);
  const broken = useRef(false);

  const src = useMemo(() => embedUrl(item.videoId, { start: radioPosition(radio), controls: false }), [item.id]);

  useEffect(() => {
    const f = iframeRef.current;
    if (!f) return;
    metaSent.current = false;
    broken.current = false;
    let readyOnce = false;
    const c = connectPlayer(f, (next) => {
      info.current = next;
      if (next.ready && !readyOnce) {
        readyOnce = true;
        c.volume(volumeRef.current);
        sync();
      }
      // Conta a duração e o título para o servidor saber quando passar para a próxima.
      if (!metaSent.current && next.duration > 0) {
        metaSent.current = true;
        radioMeta(item.id, { duration: next.duration, title: next.title ?? undefined });
      }
      // Vídeo que não toca fora do YouTube (ou foi removido): pula.
      if (next.error !== null && !broken.current) {
        broken.current = true;
        radioBroken(item.id);
      }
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
    if (!c || !i?.ready) return;
    const r = radioRef.current;
    const exp = radioPosition(r);
    if (r.playing) {
      if (i.state !== YT.PLAYING && i.state !== YT.BUFFERING && i.state !== YT.ENDED) c.play();
      if (i.duration > 0 && exp < i.duration && Math.abs(i.time - exp) > 2.5) c.seek(exp);
    } else {
      if (i.state === YT.PLAYING || i.state === YT.BUFFERING) c.pause();
      if (Math.abs(i.time - r.position) > 1) c.seek(r.position);
    }
  }

  useEffect(() => {
    const t = window.setInterval(sync, 1000);
    return () => window.clearInterval(t);
  }, [src]);
  useEffect(() => {
    sync();
  }, [radio.playing, radio.position, radio.atLocal]);
  useEffect(() => {
    ctl.current?.volume(deafened ? 0 : volume);
  }, [volume, deafened]);

  return (
    <div className={cls('radio-video', hidden && 'hidden')}>
      <iframe
        ref={iframeRef}
        key={src}
        src={src}
        title={item.title ?? 'Rádio da chamada'}
        allow="autoplay; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </div>
  );
}

/** Para o botão nos controles da chamada. */
export function useRadioOn() {
  return useRadio((s) => !!s.radio);
}

export function closeRadioMenu() {
  closeContextMenu();
}
