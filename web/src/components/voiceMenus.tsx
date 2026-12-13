/**
 * Menus da chamada que abrem a partir de botões (padrão do Discord): "▾" do
 * microfone, supressão de ruído, "…" e o painel de sons. Usam o menu de contexto
 * do app (posição, Esc, clique fora), com conteúdo próprio onde precisa.
 */
import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Check, Headphones, HeadphoneOff, Settings, Smartphone, Upload, Volume2 } from 'lucide-react';
import { can, myAccess, Perm } from '../permissions';
import { DM_SERVER, openModal, toast, useApp } from '../state';
import type { CustomSound } from '../types';
import { cls } from '../util';
import { useSounds } from '../sounds';
import { canPickOutput, deviceLabel, listDevices } from '../voice/devices';
import { setDevice, setNoiseMode, setVoiceFx, toggleDeafen } from '../voice/engine';
import { NOISE_MODES } from '../voice/settings';
import {
  BOARD_BURST,
  BOARD_SOUNDS,
  boardBudget,
  playBoardSound,
  preloadSounds,
  sendBoardSound,
  setBoardVolume,
  useBoard,
} from '../voice/soundboard';
import { useVoice } from '../voice/store';
import { pitchLabel, VOICE_EFFECTS } from '../voice/voiceFx';
import { canUseVoiceFx } from '../voice/fxAccess';
import { closeContextMenu, openMenuAt, type MenuEntry } from './ContextMenu';

const section = (key: string, text: string): MenuEntry => ({ key, content: <div className="menu-section">{text}</div> });
const mark = (on: boolean) => (on ? <Check size={15} /> : <span className="menu-check-space" />);

function noiseEntries(): MenuEntry[] {
  const { noise } = useVoice.getState();
  return NOISE_MODES.map((m) => ({ label: m.label, icon: mark(noise === m.id), onClick: () => void setNoiseMode(m.id) }));
}

/** Modificador de voz: o efeito troca aqui; o tom, nas configurações (tem controle deslizante). */
function fxEntries(): MenuEntry[] {
  const { voiceFx } = useVoice.getState();
  if (!canUseVoiceFx()) return [{ key: 'fx-locked', content: <p className="menu-note">Exclusivo de quem tem Turbo.</p> }];
  return [
    ...VOICE_EFFECTS.map((e) => ({
      label: e.label,
      icon: mark(voiceFx.effect === e.id),
      onClick: () => void setVoiceFx({ ...useVoice.getState().voiceFx, effect: e.id }),
    })),
    voiceFx.pitch !== 0 && { key: 'fx-pitch', content: <p className="menu-note">Tom {pitchLabel(voiceFx.pitch)}. Ajuste nas configurações de voz.</p> },
  ];
}

/** Supressão de ruído (botão de ondas no painel "Voz conectada"). */
export function openNoiseMenu(anchor: HTMLElement) {
  const current = NOISE_MODES.find((m) => m.id === useVoice.getState().noise);
  openMenuAt(
    anchor,
    [...noiseEntries(), 'sep', { key: 'noise-detail', content: <p className="menu-note">{current?.detail}</p> }],
    'Supressão de ruído',
  );
}

/** "▾" do microfone: entrada, saída, supressão de ruído, modificador de voz e as configurações. */
export async function openMicMenu(anchor: HTMLElement) {
  const lists = await listDevices().catch(() => null);
  const { inputDevice, outputDevice } = useVoice.getState();
  const devices = (kind: 'input' | 'output', list: MediaDeviceInfo[], current: string, fallback: string): MenuEntry[] => [
    { label: 'Padrão do sistema', icon: mark(!current), onClick: () => void setDevice(kind, '') },
    ...list.map((d, i) => ({ label: deviceLabel(d, i, fallback), icon: mark(current === d.deviceId), onClick: () => void setDevice(kind, d.deviceId) })),
  ];
  openMenuAt(
    anchor,
    [
      section('in', 'Dispositivo de entrada'),
      ...devices('input', lists?.input ?? [], inputDevice, 'Microfone'),
      canPickOutput() && 'sep',
      canPickOutput() && section('out', 'Dispositivo de saída'),
      ...(canPickOutput() ? devices('output', lists?.output ?? [], outputDevice, 'Saída') : []),
      'sep',
      section('noise', 'Supressão de ruído'),
      ...noiseEntries(),
      'sep',
      section('fx', 'Modificador de voz'),
      ...fxEntries(),
      'sep',
      { label: 'Configurações de voz', icon: <Settings size={15} />, onClick: () => openModal({ type: 'voiceSettings' }) },
    ],
    'Microfone',
  );
}

/** "…" da barra da chamada: o que não cabe nos botões. `leading` são itens extras no topo. */
export function openMoreMenu(anchor: HTMLElement, leading: MenuEntry[] = []) {
  const { deafened, serverDeafened } = useVoice.getState();
  const deaf = deafened || serverDeafened;
  openMenuAt(anchor, [
    ...leading,
    { label: deaf ? 'Ativar áudio' : 'Ensurdecer', icon: deaf ? <Headphones size={15} /> : <HeadphoneOff size={15} />, onClick: toggleDeafen },
    {
      label: useVoice.getState().phoneCam ? 'Celular como câmera: ligado' : 'Usar o celular como câmera',
      icon: <Smartphone size={15} />,
      onClick: () =>
        toast(
          useVoice.getState().phoneCam
            ? '📱 Seu celular já é a sua câmera. Para parar, toque em "Encerrar" no celular.'
            : '📱 Abra o Concord no celular (mesma conta), entre neste canal de voz e toque em "Usar este aparelho como câmera".',
        ),
    },
    'sep',
    { label: 'Configurações de voz e vídeo', icon: <Settings size={15} />, onClick: () => openModal({ type: 'voiceSettings' }) },
  ]);
}

/** Painel de sons (efeitos para todos da chamada). */
export function openSoundboard(anchor: HTMLElement) {
  openMenuAt(anchor, [{ key: 'board', content: <SoundboardPanel /> }], 'Painel de sons');
}

interface PanelSound {
  id: string;
  name: string;
  emoji: string;
  /** volume do próprio som (os enviados têm ajuste) */
  volume: number;
}

function SoundboardPanel() {
  const volume = useBoard((s) => s.volume);
  const { serverId, channelId, blocked } = useVoice(
    useShallow((s) => ({
      serverId: s.serverId,
      channelId: s.channelId,
      blocked: s.status !== 'connected' || s.serverMuted || s.serverDeafened,
    })),
  );
  const details = useApp((s) => (serverId ? s.details[serverId] : undefined));
  // Até 10 sons seguidos: re-desenha ao tocar e a cada som que sai da janela.
  const [budget, setBudget] = useState(() => boardBudget());
  useEffect(() => {
    if (budget.freesInMs <= 0) return;
    const t = window.setTimeout(() => setBudget(boardBudget()), budget.freesInMs + 50);
    return () => window.clearTimeout(t);
  }, [budget]);
  const spent = budget.left <= 0;

  // Sons enviados: os deste canal e os do servidor todo (de canais que vejo).
  const { here, server } = useMemo(() => {
    const visible = new Set(details?.channels.map((c) => c.id));
    const toPanel = (s: CustomSound): PanelSound => ({ id: s.id, name: s.name, emoji: s.emoji ?? '🔊', volume: s.volume });
    const list = (details?.sounds ?? []).filter((s) => !s.channelId || visible.has(s.channelId));
    return {
      here: list.filter((s) => s.channelId && s.channelId === channelId).map(toPanel),
      server: list.filter((s) => !s.channelId).map(toPanel),
    };
  }, [details, channelId]);
  const defaultSounds = useSounds(s => s.defaultSounds);
  const builtins: PanelSound[] = defaultSounds ? BOARD_SOUNDS.map((s) => ({ ...s, volume: 1 })) : [];

  useEffect(() => preloadSounds([...here, ...server].map((s) => s.id)), [here, server]);

  // Adicionar som: quem gerencia os sons deste canal (ou do servidor todo).
  const inServer = !!serverId && serverId !== DM_SERVER;
  const canManage =
    inServer && (can(myAccess(serverId, channelId), Perm.MANAGE_SOUNDS) || can(myAccess(serverId), Perm.MANAGE_SOUNDS));

  const send = async (id: string) => {
    const pending = sendBoardSound(id);
    setBudget(boardBudget()); // já conta o clique
    await pending;
    setBudget(boardBudget()); // e devolve, se o servidor recusou
  };

  const grid = (list: PanelSound[]) => (
    <div className="board-grid">
      {list.map((s) => (
        <button
          key={s.id}
          type="button"
          className={cls('board-btn', spent && 'cooling')}
          disabled={blocked || spent}
          onClick={() => void send(s.id)}
          // Botão direito: ouvir só você, sem tocar para a chamada.
          onContextMenu={(e) => {
            e.preventDefault();
            playBoardSound(s.id, useBoard.getState().volume * s.volume);
          }}
          title={`${s.name}: clique para todos ouvirem, botão direito para ouvir só você`}
        >
          <span className="board-emoji" aria-hidden>
            {s.emoji}
          </span>
          <span className="board-name">{s.name}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="board">
      <div className="board-scroll">
        {here.length > 0 && (
          <>
            <div className="menu-section">Deste canal</div>
            {grid(here)}
          </>
        )}
        {server.length > 0 && (
          <>
            <div className="menu-section">Do servidor</div>
            {grid(server)}
          </>
        )}
        {builtins.length > 0 && <><div className="menu-section">Padrão</div>{grid(builtins)}</>}
        {here.length === 0 && server.length === 0 && builtins.length === 0 && <p className="dim small">Ainda não há sons personalizados neste canal ou servidor.</p>}
      </div>
      {canManage && (
        <button
          type="button"
          className="btn ghost sm board-manage"
          onClick={() => {
            closeContextMenu();
            openModal({ type: 'sounds', serverId: serverId!, channelId });
          }}
        >
          <Upload size={15} /> Adicionar ou gerenciar sons
        </button>
      )}
      <p className="menu-note">
        {spent
          ? `Você tocou ${BOARD_BURST} sons seguidos. Libera de novo em ${Math.ceil(budget.freesInMs / 1000)} s.`
          : `Clique para todos da chamada ouvirem (até ${BOARD_BURST} seguidos${budget.left < BOARD_BURST ? `, restam ${budget.left}` : ''}). Botão direito: ouvir só você.`}
      </p>
      <label className="board-volume" title="Volume dos sons que você ouve">
        <Volume2 size={15} aria-hidden />
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(volume * 100)}
          aria-label="Volume do painel de sons"
          onChange={(e) => setBoardVolume(Number(e.target.value) / 100)}
        />
        <span className="dim small">{Math.round(volume * 100)}%</span>
      </label>
    </div>
  );
}
