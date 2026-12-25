import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, Footprints, LoaderCircle, Music, Plus, Trash, Volume2, VolumeX, X } from 'lucide-react';
import { create } from 'zustand';
import { openModal, toast } from '../state';
import type { FogBrush } from '../table/scene';
import { changeTable, lookAt, useTable, type SceneLight, type SceneWeather, type TableChange, type TablePreset, type TableState } from '../table/store';
import { cls, errorMessage, readLocal, writeLocal } from '../util';
import { connectPlayer, embedUrl, youtubeWatchUrl, YT } from '../voice/youtube';

const fail = (err: unknown) => toast(errorMessage(err));
const change = (c: TableChange) => changeTable(c).catch(fail);

const LIGHTS: { id: SceneLight; label: string }[] = [
  { id: 'dia', label: 'Dia' },
  { id: 'entardecer', label: 'Entardecer' },
  { id: 'noite', label: 'Noite' },
];
const WEATHERS: { id: SceneWeather; label: string }[] = [
  { id: 'limpo', label: 'Limpo' },
  { id: 'chuva', label: 'Chuva' },
  { id: 'neve', label: 'Neve' },
  { id: 'neblina', label: 'Neblina' },
  { id: 'areia', label: 'Tempestade de areia' },
  { id: 'brasas', label: 'Brasas' },
];

/** Lista de cenas e o clima da cena que o mestre está vendo. */
export function ScenesPanel({ onTake, onClose }: { onTake: () => void; onClose: () => void }) {
  const scenes = useTable((s) => s.scenes);
  const active = useTable((s) => s.active);
  const state = useTable((s) => s.state!);
  const [name, setName] = useState(state.name ?? '');
  const [link, setLink] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [preset, setPreset] = useState<TablePreset>('ruinas');
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(state.name ?? ''), [state.id, state.name]);
  useEffect(() => setLink(state.music ? youtubeWatchUrl(state.music.videoId) + (state.music.start ? `&t=${state.music.start}` : '') : ''), [state.id, state.music?.videoId, state.music?.start]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!fresh?.trim() || busy) return;
    setBusy(true);
    try {
      const { id } = await changeTable({ op: 'sceneNew', name: fresh.trim(), preset });
      if (id) await lookAt(id);
      setFresh(null);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }
  const saveName = () => (name.trim() ? name.trim() !== state.name && void change({ op: 'sceneSet', name: name.trim() }) : setName(state.name ?? ''));
  async function saveMusic(music: string) {
    try {
      await changeTable({ op: 'sceneSet', music });
    } catch (err) {
      fail(err);
    }
  }

  return (
    <div className="table-panel table-editor table-scenes" role="group" aria-label="Cenas">
      <div className="table-editor-head">
        <strong>Cenas</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>
      <div className="scene-list">
        {scenes.map((s) => (
          <button key={s.id} type="button" className={cls(s.id === state.id && 'on')} aria-pressed={s.id === state.id} onClick={() => s.id !== state.id && void lookAt(s.id).catch(fail)}>
            <span className="truncate">{s.name}</span>
            {s.id === active && <small>Jogadores aqui</small>}
          </button>
        ))}
      </div>
      {fresh === null ? (
        <button type="button" className="btn ghost" onClick={() => setFresh('')}>
          <Plus size={15} /> Nova cena
        </button>
      ) : (
        <form className="scene-new" onSubmit={add}>
          <input autoFocus value={fresh} maxLength={40} placeholder="Nome da cena" aria-label="Nome da cena nova" onChange={(e) => setFresh(e.target.value)} />
          <select className="select" aria-label="Mapa inicial" value={preset} onChange={(e) => setPreset(e.target.value as TablePreset)}>
            <option value="ruinas">Ruínas</option>
            <option value="pergaminho">Em branco</option>
          </select>
          <button className="btn primary" disabled={busy || !fresh.trim()}>
            {busy && <LoaderCircle size={15} className="spin" />} Criar
          </button>
        </form>
      )}
      <p className="field-note">Clique numa cena para preparar. Os jogadores só mudam quando você levar todos.</p>
      <hr />
      <label className="field">
        <span>Nome desta cena</span>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => e.key === 'Enter' && saveName()} />
      </label>
      <div className="table-fields two">
        <label className="field">
          <span>Luz</span>
          <select className="select" value={state.light} onChange={(e) => void change({ op: 'sceneSet', light: e.target.value as SceneLight })}>
            {LIGHTS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Clima</span>
          <select className="select" value={state.weather} onChange={(e) => void change({ op: 'sceneSet', weather: e.target.value as SceneWeather })}>
            {WEATHERS.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          void saveMusic(link.trim());
        }}
      >
        <span>Música (link do YouTube)</span>
        <div className="table-row">
          <input value={link} maxLength={300} placeholder="https://youtu.be/…" aria-label="Link do YouTube" onChange={(e) => setLink(e.target.value)} />
          <button className="btn primary" disabled={!link.trim()}>
            Usar
          </button>
          {state.music && (
            <button type="button" className="btn ghost" aria-label="Tirar a música" title="Tirar a música" onClick={() => void saveMusic('')}>
              <X size={15} />
            </button>
          )}
        </div>
      </form>
      {state.id !== active && (
        <button type="button" className="btn primary" onClick={onTake}>
          Levar todos para cá
        </button>
      )}
      {state.id !== active && (
        <button
          type="button"
          className="btn danger"
          onClick={() =>
            openModal({
              type: 'confirm',
              title: `Excluir a cena "${state.name}"`,
              message: 'O mapa e as fichinhas desta cena somem. Isso não pode ser desfeito.',
              confirmLabel: 'Excluir',
              danger: true,
              onConfirm: async () => void (await changeTable({ op: 'sceneDel', id: state.id })),
            })
          }
        >
          <Trash size={15} /> Excluir esta cena
        </button>
      )}
    </div>
  );
}

/** Aviso de que o mestre está numa cena que os jogadores ainda não veem, e a escolha de onde o grupo chega. */
export function PreparingBar({ arriving, setArriving }: { arriving: boolean; setArriving: (on: boolean) => void }) {
  const name = useTable((s) => s.state!.name);
  if (arriving) {
    return (
      <div className="table-panel table-preparing" role="status">
        <Footprints size={16} />
        <span>Clique no mapa onde o grupo chega</span>
        <button className="btn ghost" onClick={() => setArriving(false)}>
          Cancelar
        </button>
      </div>
    );
  }
  return (
    <div className="table-panel table-preparing">
      <Eye size={16} />
      <span className="truncate">
        Só você vê <b>{name}</b>
      </span>
      <button className="btn primary" onClick={() => setArriving(true)}>
        Levar todos para cá
      </button>
      <button className="btn ghost" onClick={() => void lookAt(null).catch(fail)}>
        Voltar
      </button>
    </div>
  );
}

/** Opções da ferramenta de névoa. */
export function FogPanel({ state, brush, setBrush, onClose }: { state: TableState; brush: FogBrush; setBrush: (b: FogBrush) => void; onClose: () => void }) {
  const { fog } = state;
  const [radius, setRadius] = useState(fog.radius);
  useEffect(() => setRadius(fog.radius), [fog.radius]);
  const saveRadius = () => radius !== fog.radius && void change({ op: 'fog', on: fog.on, radius });
  const pick = (on: boolean, label: string, patch: Partial<FogBrush>) => (
    <button type="button" key={label} className={cls('btn grow', on ? 'primary' : 'ghost')} aria-pressed={on} onClick={() => setBrush({ ...brush, ...patch })}>
      {label}
    </button>
  );
  return (
    <div className="table-panel table-map table-fog" role="group" aria-label="Névoa">
      <div className="table-editor-head">
        <strong>Névoa</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>
      <label className="table-check">
        <input type="checkbox" checked={fog.on} onChange={(e) => void change({ op: 'fog', on: e.target.checked, radius: fog.radius })} /> Cobrir o mapa de névoa
      </label>
      {fog.on && (
        <>
          <div className="table-row">
            {pick(brush.show, 'Revelar', { show: true })}
            {pick(!brush.show, 'Cobrir', { show: false })}
          </div>
          <div className="table-row">
            {[1, 3, 5].map((size) => pick(brush.shape === 'brush' && brush.size === size, `${size}×${size}`, { shape: 'brush', size }))}
            {pick(brush.shape === 'area', 'Área', { shape: 'area' })}
          </div>
          <label>
            {radius ? `Personagens revelam até ${radius} quadrados` : 'Personagens não revelam ao andar'}
            <input type="range" min={0} max={20} value={radius} onChange={(e) => setRadius(Number(e.target.value))} onPointerUp={saveRadius} onKeyUp={saveRadius} />
          </label>
          <div className="table-row">
            <button className="btn ghost grow" onClick={() => void change({ op: 'fogAll', show: true })}>
              Revelar tudo
            </button>
            <button className="btn ghost grow" onClick={() => void change({ op: 'fogAll', show: false })}>
              Cobrir tudo
            </button>
          </div>
          {!!state.doors?.length && <p className="field-note">Com a ferramenta Mover, clique numa porta para abrir ou fechar.</p>}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Música da cena
// ---------------------------------------------------------------------------

const VOLUME_KEY = 'opendiscord.tableMusic';
/** Volume da música da mesa neste aparelho; 0 = desligada. */
const useMusicVolume = create<{ volume: number }>(() => {
  const saved = readLocal(VOLUME_KEY);
  const v = Number(saved);
  return { volume: saved !== null && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 35 };
});
const setMusicVolume = (volume: number) => {
  useMusicVolume.setState({ volume });
  writeLocal(VOLUME_KEY, String(volume));
};

/** O vídeo da cena, pequeno e em repetição. Cada pessoa toca no próprio aparelho. */
export function SceneMusic({ music }: { music: NonNullable<TableState['music']> }) {
  const volume = useMusicVolume((s) => s.volume);
  const frame = useRef<HTMLIFrameElement>(null);
  const player = useRef<ReturnType<typeof connectPlayer> | null>(null);
  const before = useRef(volume || 35);
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [src] = useState(() => embedUrl(music.videoId, { start: music.start, controls: true }));

  useEffect(() => {
    let ready = false;
    let ended = false;
    const p = connectPlayer(frame.current!, (info) => {
      setTitle(info.title);
      setError(info.error !== null);
      if (info.ready && !ready) {
        ready = true;
        p.volume(useMusicVolume.getState().volume);
      }
      if (info.state === YT.ENDED && !ended) {
        ended = true;
        p.seek(music.start);
        p.play();
      } else if (info.state === YT.PLAYING) ended = false;
    });
    player.current = p;
    return () => p.dispose();
  }, [music.start]);
  useEffect(() => {
    if (volume) before.current = volume;
    player.current?.volume(volume);
  }, [volume]);

  return (
    <div className="table-music">
      <iframe ref={frame} src={src} title="Música da cena" allow="autoplay; encrypted-media" referrerPolicy="strict-origin-when-cross-origin" />
      <div>
        <span className="truncate" title={title ?? undefined}>
          <Music size={13} /> {error ? 'Este vídeo não toca fora do YouTube' : (title ?? 'Música da cena')}
        </span>
        <div className="table-row">
          <button type="button" className="icon-btn" onClick={() => setMusicVolume(volume ? 0 : before.current)} aria-label={volume ? 'Silenciar a música' : 'Ligar a música'}>
            {volume ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>
          <input type="range" min={0} max={100} value={volume} aria-label="Volume da música" onChange={(e) => setMusicVolume(Number(e.target.value))} />
        </div>
      </div>
    </div>
  );
}
