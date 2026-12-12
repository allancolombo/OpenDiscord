import { useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Building2, DoorClosed, LoaderCircle, Lock, Maximize, Minus, Plus, Shirt, Users } from 'lucide-react';
import { openModal, useApp } from '../state';
import type { Member, ServerDetails } from '../types';
import { cls } from '../util';
import { onSpritesChanged, spriteFor } from '../office/avatar';
import { OfficeScene, type AvatarInfo } from '../office/engine';
import {
  answerKnock,
  enterOffice,
  knockDoor,
  leaveOffice,
  onOfficeEvent,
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
const NEAR = 3;

/**
 * Escritório virtual: o mapa em pixel art do servidor, com o boneco de cada pessoa que está com ele
 * aberto. Clique no chão (ou use as setas) para andar. Sala privada: bate na porta e o dono decide.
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

  // Abrir a tela = entrar no escritório; fechar = sair.
  useEffect(() => {
    enterOffice(serverId);
    return () => {
      leaveOffice(serverId);
      sceneRef.current = null;
    };
  }, [serverId]);

  // Mapa novo (entrou ou alguém editou): monta a cena.
  useEffect(() => {
    if (!map) return;
    if (sceneRef.current) sceneRef.current.setMap(map);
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
      setFitScale(Math.max(0.35, Math.min(2, s)));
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
      let resized = false;
      if (cv.width !== scene.LW * 2 || cv.height !== scene.LH * 2) {
        cv.width = scene.LW * 2;
        cv.height = scene.LH * 2;
        resized = true;
      }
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

  function goTo(i: number, j: number) {
    const scene = sceneRef.current;
    if (!scene || !meId) return;
    const av = scene.avatars.get(meId);
    if (!av) return;
    const z = scene.zoneOf(i, j);
    const mine = scene.zoneOf(av.a, av.b);
    if (z && z.type === 'private' && z !== mine && !canEnter(z)) {
      // Anda até a porta e mostra o cartão para bater.
      const spot = scene.nearestOutside(av, z, i, j);
      if (spot) scene.walkMe(meId, spot[0], spot[1]);
      setDoor({ zone: z, target: [i, j], state: z.outsiders === 'deny' ? 'deny' : 'ask' });
      return;
    }
    if (!scene.walkable(i, j)) return;
    if (scene.walkMe(meId, i, j)) setDoor(null);
    else setMessage('Não tem caminho até aí.');
  }

  function onClick(e: MouseEvent<HTMLCanvasElement>) {
    const scene = sceneRef.current;
    if (!scene) return;
    const t = scene.tileAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    if (t) goTo(t.i, t.j);
    wrapRef.current?.focus({ preventScroll: true });
  }

  function onMove(e: MouseEvent<HTMLCanvasElement>) {
    const scene = sceneRef.current;
    if (scene) scene.setHover(scene.tileAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect()));
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const d = ({ ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] } as Record<string, [number, number]>)[e.key];
    const scene = sceneRef.current;
    if (!d || !scene || !meId) return;
    const av = scene.avatars.get(meId);
    if (!av) return;
    e.preventDefault();
    const from = av.path[av.path.length - 1] ?? { a: Math.round(av.a), b: Math.round(av.b) };
    goTo(from.a + d[0], from.b + d[1]);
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
  const scene = sceneRef.current;
  const count = Object.keys(people).length;
  const zoomStep = (dir: 1 | -1) => {
    const cur = scale;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) setZoom(next);
  };

  return (
    <div className="office-view">
      <header className="main-header office-header">
        {iconUrl ? <img className="office-logo" src={iconUrl} alt="" /> : <Building2 size={20} className="dim" />}
        <h1>{details.server.name}</h1>
        <span className="office-count" title="Pessoas no escritório agora">
          <Users size={14} /> {count}
        </span>
        <span className="office-header-hint dim">Clique no chão para andar · setas também</span>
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

      <div className="office-stage" ref={wrapRef} tabIndex={0} onKeyDown={onKey} aria-label="Mapa do escritório. Use as setas para andar.">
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
        <span className="office-soon">Voz no mapa: em breve</span>
      </footer>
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
