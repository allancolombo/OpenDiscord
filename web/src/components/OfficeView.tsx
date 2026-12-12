import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Building2, DoorClosed, Headphones, LoaderCircle, Lock, Maximize, Mic, MicOff, Minus, Pencil, PhoneOff, Plus, Shirt, Users } from 'lucide-react';
import { can, Perm, useAccess } from '../permissions';
import { OfficeEditor } from './OfficeEditor';
import { hasStudioDraft } from '../office/edit';
import { findParticipant, openModal, useApp } from '../state';
import { useVoice } from '../voice/store';
import { toggleMute } from '../voice/engine';
import type { Member, ServerDetails } from '../types';
import { cls } from '../util';
import { onSpritesChanged, spriteFor } from '../office/avatar';
import { OfficeScene, type AvatarInfo } from '../office/engine';
import { closeOffice, inOfficeVoice, joinOfficeVoice, leaveOfficeVoice, NEAR } from '../office/hearing';
import {
  answerKnock,
  enterOffice,
  knockDoor,
  onOfficeEvent,
  openOfficeView,
  sendStep,
  useOffice,
  type KnockRequest,
} from '../office/store';
import type { OfficeZone } from '../office/types';

/** Cartão da porta de uma sala privada em que eu não posso entrar sozinho. */
type Door =
  | { zone: OfficeZone; target: [number, number]; state: 'ask' | 'knocking' | 'deny' }
  | { zone: OfficeZone; target: [number, number]; state: 'waiting' | 'refused' | 'error'; text: string };

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
/** Segurar a tecla por mais que isto (ms) faz o boneco andar sem parar; um toque anda 1 quadradinho. */
const HOLD_DELAY = 260;

/** Teclas de andar: setas e WASD (pela posição da tecla, então vale em qualquer teclado). */
const DIRS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowRight: [1, 0],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  KeyW: [0, -1],
  KeyD: [1, 0],
  KeyS: [0, 1],
  KeyA: [-1, 0],
};

/**
 * Escritório virtual: o mapa em pixel art do servidor, com o boneco de cada pessoa que está com ele
 * aberto. Clique no chão (ou segure WASD/setas) para andar; rodinha dá zoom e o botão do meio arrasta a
 * câmera. Sala privada: bate na porta e o dono decide.
 */
export function OfficeView({ details }: { details: ServerDetails }) {
  const serverId = details.server.id;
  const me = useApp((s) => s.me);
  const meId = me?.id ?? null;
  const map = useOffice((s) => (s.serverId === serverId ? s.map : null));
  const error = useOffice((s) => (s.serverId === serverId ? s.error : null));
  const people = useOffice((s) => s.people);
  const knocks = useOffice((s) => s.knocks);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OfficeScene | null>(null);
  // A cena vive fora do React; isto redesenha a tela quando ela nasce ou muda de tamanho.
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [fitScale, setFitScale] = useState(1);
  const [door, setDoor] = useState<Door | null>(null);
  const doorRef = useRef(door);
  doorRef.current = door;
  const [status, setStatus] = useState<{ zone: string; who: string[]; closed: boolean }>({ zone: '', who: [], closed: false });
  const [message, setMessage] = useState<string | null>(null);
  // Editor do mapa (quem gerencia o servidor). Aberto, a cena mostra a cópia que está sendo editada.
  const canEdit = can(useAccess(serverId), Perm.MANAGE_SERVER);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);
  const myRoles = useMemo(() => new Set(members.get(meId ?? '')?.roleIds ?? []), [members, meId]);
  const info = (userId: string): AvatarInfo => {
    const m: Member | undefined = members.get(userId);
    return {
      name: userId === meId ? `${m?.displayName ?? me?.displayName ?? 'Você'} (você)` : (m?.displayName ?? 'Alguém'),
      // Direto do estado: o boneco novo de alguém vale no mesmo instante em que chega.
      sprite: spriteFor(userId, useOffice.getState().looks[userId], m?.avatarColor),
      isMe: userId === meId,
    };
  };
  const infoRef = useRef(info);
  infoRef.current = info;

  // Quem pode entrar em cada sala, do meu lado (o servidor confere de novo).
  const canEnter = (z: OfficeZone) => {
    if (z.type !== 'private') return true;
    if (!meId) return false;
    // Direto do estado: a liberação do dono vale no mesmo instante em que chega.
    if (z.ownerId === meId || useOffice.getState().grants.includes(z.id)) return true;
    return (z.allowed ?? []).some((a) => a === meId || (a.startsWith('role:') && myRoles.has(a.slice(5))));
  };
  const canEnterRef = useRef(canEnter);
  canEnterRef.current = canEnter;

  // Abrir a tela = entrar no escritório; fechar = sair (quem está na voz dele continua no mapa).
  useEffect(() => {
    openOfficeView(serverId);
    return () => {
      closeOffice(serverId);
      sceneRef.current = null;
    };
  }, [serverId]);

  // Mapa novo (entrou ou alguém editou): monta a cena.
  useEffect(() => {
    if (!map) return;
    if (sceneRef.current) {
      if (!editingRef.current) sceneRef.current.setMap(map);
    }
    else {
      const scene = new OfficeScene(map);
      scene.canEnter = (z) => canEnterRef.current(z);
      scene.onStep = (i, j) => sendStep(i, j);
      sceneRef.current = scene;
      for (const [userId, p] of Object.entries(useOffice.getState().people)) scene.place(userId, p.i, p.j, infoRef.current(userId), true);
    }
    bump();
  }, [map]);

  // Nomes e cores mudam (apelido, cor do perfil): atualiza os bonecos.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    for (const av of scene.avatars.values()) {
      const i = infoRef.current(av.userId);
      av.name = i.name;
      av.sprite = i.sprite;
    }
    scene.invalidate();
  }, [members]);

  // Uma skin enviada terminou de carregar.
  useEffect(() => onSpritesChanged(() => sceneRef.current?.invalidate()), []);

  // A logo do escritório (o ícone do servidor) vai para a parede.
  const iconUrl = details.server.iconUrl;
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!iconUrl) {
      setLogo(null);
      return;
    }
    let alive = true;
    const img = new Image();
    img.onload = () => alive && setLogo(img);
    img.src = iconUrl;
    return () => {
      alive = false;
    };
  }, [iconUrl]);
  useEffect(() => {
    sceneRef.current?.setLogo(logo);
  }, [logo, map]);

  // O que chega pelo socket.
  useEffect(
    () =>
      onOfficeEvent((e) => {
        const scene = sceneRef.current;
        if (e.type === 'enter') {
          if (!scene) return;
          for (const p of e.people) scene.place(p.userId, p.i, p.j, infoRef.current(p.userId), true);
          for (const id of [...scene.avatars.keys()]) if (!e.people.some((p) => p.userId === id)) scene.remove(id);
        } else if (e.type === 'move') {
          if (!scene) return;
          if (e.userId === meId) {
            // O servidor só manda o meu passo de volta quando recusou (sala privada ou lotada).
            if (!e.refused) {
              if (!scene.avatars.has(e.userId)) scene.place(e.userId, e.i, e.j, infoRef.current(e.userId), true);
              return;
            }
            scene.place(e.userId, e.i, e.j, infoRef.current(e.userId), true);
            setMessage(e.refused === 'full' ? 'Essa sala está lotada.' : 'Essa sala é privada: bata na porta para pedir para entrar.');
            return;
          }
          scene.place(e.userId, e.i, e.j, infoRef.current(e.userId), false);
        } else if (e.type === 'left') {
          scene?.remove(e.userId);
        } else if (e.type === 'look') {
          const av = scene?.avatars.get(e.userId);
          if (!scene || !av) return;
          av.sprite = infoRef.current(e.userId).sprite;
          scene.invalidate();
        } else if (e.type === 'answer') {
          const d = doorRef.current;
          if (!d || d.zone.id !== e.zoneId) return;
          if (e.allow) {
            scene?.say(e.by, 'Pode entrar!');
            if (meId) scene?.walkMe(meId, d.target[0], d.target[1]);
            setDoor(null);
          } else {
            const who = infoRef.current(e.by).name;
            setDoor({ zone: d.zone, target: d.target, state: 'refused', text: `${who} pediu para esperar. Dá para bater de novo daqui a pouco.` });
          }
        }
      }),
    [meId],
  );

  // Ajustar à tela.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !map) return;
    const measure = () => {
      const scene = sceneRef.current;
      if (!scene) return;
      const s = Math.min((wrap.clientWidth - 24) / (scene.LW * 2), (wrap.clientHeight - 24) / (scene.LH * 2));
      setFitScale(Math.max(0.2, Math.min(2, s)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [map]);

  // Animação e o resumo de quem está perto.
  useEffect(() => {
    let raf = 0;
    let lastStatus = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const scene = sceneRef.current;
      const cv = canvasRef.current;
      if (!scene || !cv) return;
      // O canvas tem o tamanho real na tela (zoom × densidade): nada de pixel esticado.
      // Mapa grande não passa de ~16 milhões de pixels por tela (memória): perde um pouco de nitidez.
      const cap = Math.floor(Math.sqrt(16e6 / (scene.LW * 2 * scene.LH * 2)) * 8) / 8;
      const res = Math.min(6, cap, Math.max(0.25, Math.round(scaleRef.current * (window.devicePixelRatio || 1) * 8) / 8));
      scene.setResolution(res);
      const w = Math.ceil(scene.LW * 2 * res);
      const h = Math.ceil(scene.LH * 2 * res);
      let resized = false;
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
        resized = true;
      }
      // Toque rápido: 1 quadradinho. Segurando, depois de um instante, anda sem parar.
      if (t - pressedAt.current > HOLD_DELAY) holdStepRef.current();
      if (scene.step(t) || resized) scene.draw(cv.getContext('2d')!, meId);
      if (t - lastStatus > 300) {
        lastStatus = t;
        setStatus((prev) => {
          const next = summary(scene, meId);
          return prev.zone === next.zone && prev.closed === next.closed && prev.who.join() === next.who.join() ? prev : next;
        });
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [meId]);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message]);

  // Voz no mapa: quem está falando ganha contorno verde no nome (a chamada guarda por aba, o mapa por pessoa).
  const speaking = useVoice((s) => s.speaking);
  const selfId = useVoice((s) => s.selfId);
  useEffect(() => {
    const ids = new Set<string>();
    for (const socketId of Object.keys(speaking)) {
      const userId = socketId === selfId ? meId : findParticipant(socketId)?.userId;
      if (userId) ids.add(userId);
    }
    sceneRef.current?.setSpeaking(ids);
  }, [speaking, selfId, meId]);

  /** Anda até (i, j). quiet: do teclado, bater na parede não mostra aviso. false: não saiu do lugar. */
  function goTo(i: number, j: number, quiet = false): boolean {
    const scene = sceneRef.current;
    if (!scene || !meId) return false;
    const av = scene.avatars.get(meId);
    if (!av) return false;
    const z = scene.zoneOf(i, j);
    const mine = scene.zoneOf(av.a, av.b);
    if (z && z.type === 'private' && z !== mine && !canEnter(z)) {
      // Anda até a porta e mostra o cartão para bater.
      const spot = scene.nearestOutside(av, z, i, j);
      if (spot) scene.walkMe(meId, spot[0], spot[1]);
      setDoor({ zone: z, target: [i, j], state: z.outsiders === 'deny' ? 'deny' : 'ask' });
      return false;
    }
    if (!scene.walkable(i, j)) return false;
    if (scene.walkMe(meId, i, j)) {
      setDoor(null);
      return true;
    }
    if (!quiet) setMessage('Não tem caminho até aí.');
    return false;
  }
  const goToRef = useRef(goTo);
  goToRef.current = goTo;

  function onClick(e: MouseEvent<HTMLCanvasElement>) {
    const scene = sceneRef.current;
    if (!scene) return;
    if (editing) {
      // No editor, o clique é do editor (OfficeEditor).
      wrapRef.current?.focus({ preventScroll: true });
      return;
    }
    const t = scene.tileAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    if (t) goTo(t.i, t.j);
    wrapRef.current?.focus({ preventScroll: true });
  }

  function onMove(e: MouseEvent<HTMLCanvasElement>) {
    const scene = sceneRef.current;
    if (scene) scene.setHover(scene.tileAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect()));
  }

  // Andar segurando a tecla: a última apertada manda; o passo seguinte entra antes de o atual acabar.
  const held = useRef<string[]>([]);
  const blocked = useRef<string | null>(null);
  const pressedAt = useRef(0);
  function holdStep() {
    const code = held.current[held.current.length - 1];
    const scene = sceneRef.current;
    if (!code || !scene || !meId) return;
    const av = scene.avatars.get(meId);
    if (!av || av.path.length > 1) return;
    const d = DIRS[code];
    const from = av.path[0] ?? { a: Math.round(av.a), b: Math.round(av.b) };
    const i = from.a + d[0];
    const j = from.b + d[1];
    // Parede ou porta fechada: tenta uma vez só, até soltar a tecla ou mudar de lugar.
    const key = `${i},${j}`;
    if (blocked.current === key) return;
    blocked.current = goToRef.current(i, j, true) ? null : key;
  }
  const holdStepRef = useRef(holdStep);
  holdStepRef.current = holdStep;

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    // Só quando o mapa tem o foco: digitar em outro lugar não mexe o boneco.
    if (editing || !DIRS[e.code] || e.ctrlKey || e.metaKey || e.altKey || e.target !== e.currentTarget) return;
    e.preventDefault();
    if (e.repeat) return;
    held.current = [...held.current.filter((c) => c !== e.code), e.code];
    blocked.current = null;
    pressedAt.current = performance.now();
    holdStep();
  }

  function onKeyUp(e: KeyboardEvent<HTMLDivElement>) {
    held.current = held.current.filter((c) => c !== e.code);
    blocked.current = null;
  }

  async function knock() {
    if (!door || !meId) return;
    const d = door;
    setDoor({ zone: d.zone, target: d.target, state: 'knocking' });
    sceneRef.current?.say(meId, 'Toc, toc!');
    const res = await knockDoor(d.zone.id);
    if (res.open) {
      setDoor(null);
      sceneRef.current?.walkMe(meId, d.target[0], d.target[1]);
      return;
    }
    if (res.error) {
      setDoor({ zone: d.zone, target: d.target, state: 'error', text: res.error });
      return;
    }
    const names = (res.approvers ?? []).map((id) => infoRef.current(id).name);
    setDoor({
      zone: d.zone,
      target: d.target,
      state: 'waiting',
      text: `Você bateu na porta. Esperando ${names.length ? names.join(', ') : 'alguém'} responder…`,
    });
  }

  function answer(k: KnockRequest, allow: boolean) {
    answerKnock(k, allow);
    if (meId) sceneRef.current?.say(meId, allow ? 'Pode entrar!' : 'Agora não dá.');
  }

  const scale = zoom === 'fit' ? fitScale : zoom;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const scene = sceneRef.current;
  const count = Object.keys(people).length;
  const zoomStep = (dir: 1 | -1) => {
    const cur = scale;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) setZoom(next);
  };

  // Câmera pelo mouse. Rodinha: zoom, com o ponto embaixo do cursor parado no lugar.
  const anchor = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const hasCanvas = !!map && !!scene && !error;
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !hasCanvas) return;
    const onWheel = (e: WheelEvent) => {
      const cv = canvasRef.current;
      // Rolagem de lado (touchpad) continua rolando o mapa.
      if (!cv || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const cur = scaleRef.current;
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cur * Math.exp(-px * 0.0015)));
      if (Math.abs(next - cur) < 0.001) return;
      // Vários giros antes de redesenhar: a conta usa o tamanho que está na tela agora.
      const r = cv.getBoundingClientRect();
      const shown = r.width / cv.width;
      anchor.current = { x: e.clientX, y: e.clientY, px: (e.clientX - r.left) / shown, py: (e.clientY - r.top) / shown };
      scaleRef.current = next;
      setZoom(next);
    };
    wrap.addEventListener('wheel', onWheel, { passive: false });
    return () => wrap.removeEventListener('wheel', onWheel);
  }, [hasCanvas]);
  useLayoutEffect(() => {
    const a = anchor.current;
    const wrap = wrapRef.current;
    const cv = canvasRef.current;
    anchor.current = null;
    if (!a || !wrap || !cv) return;
    const r = cv.getBoundingClientRect();
    const shown = r.width / cv.width;
    wrap.scrollLeft += r.left + a.px * shown - a.x;
    wrap.scrollTop += r.top + a.py * shown - a.y;
  }, [scale]);

  // Segurar o botão do meio e arrastar move a câmera (o clique comum continua sendo andar).
  const [dragging, setDragging] = useState(false);
  function onStageMouseDown(e: MouseEvent<HTMLDivElement>) {
    if (e.button !== 1) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    e.preventDefault(); // sem a rolagem automática do navegador
    const start = { x: e.clientX, y: e.clientY, left: wrap.scrollLeft, top: wrap.scrollTop };
    setDragging(true);
    const move = (ev: globalThis.MouseEvent) => {
      wrap.scrollLeft = start.left - (ev.clientX - start.x);
      wrap.scrollTop = start.top - (ev.clientY - start.y);
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  return (
    <div className="office-view">
      <header className="main-header office-header">
        {iconUrl ? <img className="office-logo" src={iconUrl} alt="" /> : <Building2 size={20} className="dim" />}
        <h1>{details.server.name}</h1>
        <span className="office-count" title="Pessoas no escritório agora">
          <Users size={14} /> {count}
        </span>
        <span className="office-header-hint dim" title="Clique no chão ou segure WASD (ou as setas) para andar. Rodinha do mouse: zoom. Segure o botão do meio e arraste para mover a câmera.">
          Clique ou WASD para andar · rodinha: zoom · botão do meio: arrastar
        </span>
        {canEdit && !editing && map && (
          <button
            className="btn ghost sm office-me-btn"
            onClick={() => setEditing(true)}
            title={
              hasStudioDraft(serverId)
                ? 'Você tem um rascunho do escritório guardado: continue de onde parou'
                : 'Montar o escritório com calma: móveis, salas e tamanho. Nada muda para os outros até você aplicar.'
            }
          >
            <Pencil size={15} /> <span>Estúdio</span>
            {hasStudioDraft(serverId) && <i className="office-draft-dot" aria-label="rascunho guardado" />}
          </button>
        )}
        <button className="btn ghost sm office-me-btn" onClick={() => openModal({ type: 'officeAvatar' })} aria-label="Meu boneco" title="Mudar o seu boneco">
          <Shirt size={15} /> <span>Meu boneco</span>
        </button>
        <div className="office-zoom">
          <button className="icon-btn" onClick={() => zoomStep(-1)} aria-label="Afastar" title="Afastar">
            <Minus size={16} />
          </button>
          <button className={cls('icon-btn', zoom === 'fit' && 'on')} onClick={() => setZoom('fit')} aria-label="Caber na tela" title="Caber na tela">
            <Maximize size={15} />
          </button>
          <button className="icon-btn" onClick={() => zoomStep(1)} aria-label="Aproximar" title="Aproximar">
            <Plus size={16} />
          </button>
        </div>
      </header>

      <div className="office-body">
      <div
        className={cls('office-stage', dragging && 'dragging', editing && 'editing')}
        ref={wrapRef}
        tabIndex={0}
        onKeyDown={onKey}
        onKeyUp={onKeyUp}
        onBlur={() => (held.current = [])}
        onMouseDown={onStageMouseDown}
        onAuxClick={(e) => e.button === 1 && e.preventDefault()}
        aria-label="Mapa do escritório. Segure WASD ou as setas para andar."
      >
        {error ? (
          <div className="center-fill dim">
            <p>{error}</p>
            <button className="btn primary" onClick={() => enterOffice(serverId)}>
              Tentar de novo
            </button>
          </div>
        ) : !map || !scene ? (
          <div className="center-fill">
            <LoaderCircle size={24} className="spin dim" />
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            className="office-canvas"
            style={{ width: scene.LW * 2 * scale, height: scene.LH * 2 * scale }}
            onClick={onClick}
            onMouseMove={onMove}
            onMouseLeave={() => scene.setHover(null)}
          />
        )}

        {(door || knocks.length > 0 || message) && (
          <div className="office-cards">
            {message && <div className="office-card">{message}</div>}
            {knocks.map((k) => (
              <div key={`${k.zoneId}:${k.userId}`} className="office-card knock" role="alert">
                <DoorClosed size={18} />
                <span>
                  <b>{infoRef.current(k.userId).name}</b> está batendo na porta de “{k.zoneName}”.
                </span>
                <div className="office-card-actions">
                  <button className="btn ghost sm" onClick={() => answer(k, false)}>
                    Agora não
                  </button>
                  <button className="btn primary sm" onClick={() => answer(k, true)}>
                    Deixar entrar
                  </button>
                </div>
              </div>
            ))}
            {door && <DoorCard door={door} onKnock={() => void knock()} onClose={() => setDoor(null)} />}
          </div>
        )}
      </div>

      {editing && scene && (
        <OfficeEditor
          serverId={serverId}
          scene={scene}
          canvas={canvasRef.current}
          meId={meId}
          onClose={() => {
            setEditing(false);
            const m = useOffice.getState().map;
            if (m) scene.setMap(m);
          }}
        />
      )}
      </div>

      <footer className="office-status">
        <span className={cls('office-zone', status.closed && 'closed')}>{status.zone || '—'}</span>
        <span className="dim">
          {status.closed
            ? status.who.length
              ? `Aqui com ${status.who.join(', ')}`
              : 'Só você nesta sala'
            : status.who.length
              ? `Perto de você: ${status.who.join(', ')}`
              : 'Ninguém por perto'}
        </span>
        <OfficeVoiceControls serverId={serverId} />
      </footer>
    </div>
  );
}

/** Entrar e sair da voz do escritório, e o microfone (o resto fica no painel do usuário, embaixo). */
function OfficeVoiceControls({ serverId }: { serverId: string }) {
  const voiceChannelId = useOffice((s) => s.voiceChannelId);
  const status = useVoice((s) => s.status);
  const muted = useVoice((s) => s.muted || s.deafened || s.serverMuted || s.serverDeafened);
  useVoice((s) => s.channelId);
  const inVoice = inOfficeVoice(serverId);
  if (!voiceChannelId) return <span className="office-soon">Voz indisponível</span>;
  if (!inVoice) {
    return (
      <div className="office-voice">
        <button className="btn primary sm" onClick={() => void joinOfficeVoice()} title="Falar e ouvir quem está perto de você no mapa">
          <Headphones size={15} />
          <span>Entrar na voz</span>
        </button>
      </div>
    );
  }
  if (status === 'connecting') {
    return (
      <div className="office-voice">
        <span className="office-voice-state">
          <LoaderCircle size={14} className="spin" /> Entrando na voz…
        </span>
      </div>
    );
  }
  return (
    <div className="office-voice">
      <span className="office-voice-state on">Na voz</span>
      <button
        className={cls('icon-btn', muted && 'danger')}
        onClick={() => void toggleMute()}
        aria-label={muted ? 'Ligar microfone' : 'Desligar microfone'}
        title={muted ? 'Ligar microfone' : 'Desligar microfone'}
      >
        {muted ? <MicOff size={17} /> : <Mic size={17} />}
      </button>
      <button className="icon-btn" onClick={leaveOfficeVoice} aria-label="Sair da voz" title="Sair da voz">
        <PhoneOff size={17} />
      </button>
    </div>
  );
}

function DoorCard({ door, onKnock, onClose }: { door: Door; onKnock: () => void; onClose: () => void }) {
  const name = door.zone.name;
  let text: string;
  let action: 'knock' | 'again' | null = null;
  if ('text' in door) {
    text = door.text;
    if (door.state === 'refused' || door.state === 'error') action = 'again';
  } else if (door.state === 'ask') {
    text = `“${name}” é privada. Bata na porta para pedir para entrar.`;
    action = 'knock';
  } else if (door.state === 'knocking') text = 'Batendo na porta…';
  else text = `“${name}” é privada. Só entra quem está na lista do dono.`;
  return (
    <div className="office-card door" role="status">
      <Lock size={18} />
      <span>{text}</span>
      <div className="office-card-actions">
        <button className="btn ghost sm" onClick={onClose}>
          Fechar
        </button>
        {action && (
          <button className="btn primary sm" onClick={onKnock}>
            {action === 'knock' ? 'Bater na porta' : 'Bater de novo'}
          </button>
        )}
      </div>
    </div>
  );
}

/** Onde estou e quem está comigo: na sala (todos lá dentro) ou no aberto (quem está a 3 passos). */
function summary(scene: OfficeScene, meId: string | null) {
  const me = meId ? scene.avatars.get(meId) : undefined;
  if (!me) return { zone: '', who: [], closed: false };
  const z = scene.zoneOf(me.a, me.b);
  const others = [...scene.avatars.values()].filter((a) => a !== me);
  const short = (n: string) => n.replace(/ \(você\)$/, '');
  if (z && z.type !== 'open') {
    return { zone: z.name, who: others.filter((a) => scene.zoneOf(a.a, a.b) === z).map((a) => short(a.name)), closed: true };
  }
  const near = others.filter((a) => {
    const oz = scene.zoneOf(a.a, a.b);
    return !(oz && oz.type !== 'open') && Math.hypot(a.a - me.a, a.b - me.b) <= NEAR + 0.01;
  });
  return { zone: z ? z.name : 'Corredor', who: near.map((a) => short(a.name)), closed: false };
}
