import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { CloudFog, Crosshair, Dices, Ear, Grid3x3, Layers, LoaderCircle, Map as MapIcon, Maximize, Minus, MousePointer2, NotebookPen, Pencil, Plus, Ruler, ScrollText, Send, SlidersHorizontal, Trash, UserRound, Users, X } from 'lucide-react';
import { useAppearance } from '../appearance';
import { pickImageFile, squareImage } from '../image';
import { can, Perm, useAccess } from '../permissions';
import { openModal, toast, useApp } from '../state';
import { drawFace, loadImage, TOKEN_ARTS } from '../table/art';
import { speakingTokens, useTableHearing } from '../table/hearing';
import { pickMapFile, readMapFile } from '../table/mapFile';
import { TableScene, type FogBrush, type Tool } from '../table/scene';
import { BEASTS, beastFields } from '../table/sombras';
import {
  changeTable,
  closeTable,
  markNotesRead,
  onTableEvent,
  openTable,
  ping,
  removeTokenImage,
  roll,
  say,
  sendDrag,
  uploadMap,
  uploadTokenImage,
  useTable,
  type LogEntry,
  type Roll,
  type Sd,
  type TableChange,
  type Token,
  type TokenFields,
} from '../table/store';
import type { Member, ServerDetails } from '../types';
import { cls, errorMessage } from '../util';
import { useVoice } from '../voice/store';
import { Avatar } from './Avatar';
import { MobileMenuButton } from './MobileMenuButton';
import { Handout, NotesPanel } from './TableNotes';
import { FogPanel, PreparingBar, SceneMusic, ScenesPanel } from './TableScenes';
import { MaskBar, SettingsPanel, TokenVoiceRow } from './TableSettings';
import { SheetPanel } from './TableSheet';
import { EyesBar, SidesBar, SombrasLines, SombrasSheet } from './TableSombras';
import './TableView.css';

const HEALTH = ['Caído', 'Quase caindo', 'Ferido', 'Arranhado', 'Inteiro'];
const DICE = [4, 6, 8, 10, 12, 20, 100];
type PanelId = 'map' | 'scenes' | 'notes' | 'sheet' | 'settings';
const SILENT: Record<string, boolean> = {};
const fail = (err: unknown) => toast(errorMessage(err));
const change = (c: TableChange) => changeTable(c).catch(fail);

/** Mesa de RPG: o mapa com as fichinhas, a ordem dos turnos e o chat com dados. */
export function TableView({ details }: { details: ServerDetails }) {
  const serverId = details.server.id;
  const me = useApp((s) => s.me);
  const { state, gm, active, settings, masks, log, people, notes, arrived, read, error } = useTable();
  const ready = useTable((s) => s.serverId === serverId) && !!state;
  const calm = useAppearance((a) => a.reduceMotion);
  const canChat = can(useAccess(serverId), Perm.SEND_MESSAGES);
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<TableScene | null>(null);
  const [tool, setTool] = useState<Tool>('move');
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [panel, setPanel] = useState<PanelId | { token: Token | null } | null>(null);
  const [brush, setBrush] = useState<FogBrush>({ show: true, shape: 'brush', size: 3 });
  const [handout, setHandout] = useState<string | null>(null);
  const [flying, setFlying] = useState<{ key: number; roll: Roll; secret: boolean } | null>(null);

  const token = state?.tokens.find((t) => t.id === selected) ?? null;
  const mine = state?.tokens.find((t) => t.ownerId === me?.id);
  const sombras = settings.system === 'sombras';
  const speaking = useVoice((s) => (s.status !== 'idle' && s.serverId === serverId ? s.speaking : SILENT));
  const gains = useTableHearing((s) => s.gains);
  const mask = me ? masks[me.id] : undefined;
  // O círculo do alcance fica em volta de quem fala por mim; o mestre vê o da fichinha escolhida.
  const from = state?.tokens.find((t) => t.id === mask?.id) ?? mine ?? (gm && token?.ownerId ? token : undefined);
  const preparing = gm && !!state && state.id !== active;
  const unread = !gm && notes.some((n) => !read.includes(n.id));
  // A pista que acabou de chegar abre sozinha; as outras, pela lista.
  const paper = notes.find((n) => n.id === (handout ?? arrived[0]));
  // A cena guarda as funções uma vez só; aqui elas sempre enxergam o que vale agora.
  const live = useRef({ gm, meId: me?.id, canChat, members });
  live.current = { gm, meId: me?.id, canChat, members };

  useEffect(() => {
    openTable(serverId);
    return () => closeTable(serverId);
  }, [serverId]);

  useEffect(() => {
    const s = new TableScene(canvasRef.current!, {
      canMove: (t) => live.current.canChat && (live.current.gm || t.ownerId === live.current.meId),
      onSelect: setSelected,
      onDrop: (id, x, y) => change({ op: 'move', id, x, y }),
      onDrag: sendDrag,
      onPing: (x, y) => void ping(x, y).catch(fail),
      onZoom: setZoom,
      onArrive: (x, y) => {
        setTool('move');
        const id = useTable.getState().state?.id;
        if (id) void change({ op: 'go', id, x, y });
      },
      onPaint: (cells, show) => change({ op: 'paint', cells, show }),
      onArea: (x, y, w, h, show) => void change({ op: 'area', x, y, w, h, show }),
      onDoor: (index, open) => void change({ op: 'door', index, open }),
      home: (s) => (live.current.gm ? undefined : (s.tokens.find((t) => t.ownerId === live.current.meId) ?? s.tokens.find((t) => t.ownerId))),
    });
    setScene(s);
    let key = 0;
    let timer = 0;
    const off = onTableEvent((e) => {
      if (e.type === 'drag') s.dragged(e.id, e.x, e.y);
      else if (e.type === 'ping') {
        const m = live.current.members.get(e.userId);
        s.ping(e.x, e.y, m?.displayName ?? 'Alguém', m?.avatarColor ?? '#ff6a5c');
      } else {
        setFlying({ key: ++key, roll: e.roll, secret: e.secret });
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setFlying(null), 2200);
      }
    });
    return () => {
      off();
      window.clearTimeout(timer);
      s.destroy();
    };
  }, []);

  useEffect(() => {
    if (!scene) return;
    scene.calm = calm || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scene.refresh();
  }, [scene, calm]);
  useEffect(() => {
    if (!scene || !state) return;
    scene.gm = gm;
    scene.set(state);
  }, [scene, state, gm]);
  useEffect(() => void scene?.select(selected), [scene, selected]);
  useEffect(() => {
    if (!scene || !state) return;
    scene.voices(speakingTokens(speaking, state.tokens, masks, gains), settings.voice.on && from ? { id: from.id, r: settings.voice.reach } : null);
  }, [scene, state, speaking, masks, gains, settings.voice, from]);
  useEffect(() => {
    if (!scene) return;
    scene.tool = tool;
    scene.brush = brush;
    scene.refresh();
  }, [scene, tool, brush]);
  // Deixou de ser mestre com um painel ou com a névoa na mão.
  useEffect(() => {
    if (gm) return;
    setPanel(null);
    setTool((t) => (t === 'fog' || t === 'arrive' ? 'move' : t));
  }, [gm]);
  // Mudou de cena: a fichinha escolhida ficou na outra.
  useEffect(() => {
    setSelected(null);
    setTool((t) => (t === 'arrive' ? 'move' : t));
  }, [state?.id]);

  function pickTool(next: Tool) {
    setTool(next);
    if (next === 'fog' || next === 'arrive') setPanel(null);
  }
  const toggle = (id: PanelId) => {
    if (tool === 'fog' || tool === 'arrive') setTool('move');
    setPanel(panel === id ? null : id);
  };
  function pickToken(id: string) {
    setSelected(id);
    scene?.focus(id);
  }
  function closePaper() {
    if (!paper) return;
    if (handout) setHandout(null);
    else useTable.setState({ arrived: arrived.filter((id) => id !== paper.id) });
    markNotesRead();
  }

  function onKey(e: KeyboardEvent) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step && token && (gm || token.ownerId === me?.id)) {
      e.preventDefault();
      void change({ op: 'move', id: token.id, x: token.x + step[0]!, y: token.y + step[1]! });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const next = ({ v: 'move', r: 'ruler', p: 'ping' } as Record<string, Tool>)[e.key.toLowerCase()];
    if (e.key === 'Escape') pickTool('move');
    else if (next) pickTool(next);
    else if (gm && e.key.toLowerCase() === 'n') pickTool('fog');
  }

  const toolButton = (id: Tool, label: string, icon: ReactNode) => (
    <button type="button" className={cls(tool === id && 'on')} aria-pressed={tool === id} aria-label={label} title={label} onClick={() => pickTool(id)}>
      {icon}
    </button>
  );
  const panelButton = (id: PanelId, label: string, icon: ReactNode, dot = false) => (
    <button type="button" className={cls(panel === id && 'on', dot && 'dot')} aria-pressed={panel === id} aria-label={dot ? `${label} (nova)` : label} title={label} onClick={() => toggle(id)}>
      {icon}
    </button>
  );

  return (
    <div className="table-view">
      <header className="main-header">
        <MobileMenuButton />
        <MapIcon size={20} className="dim" />
        <h1 className="truncate">Mesa</h1>
        <span className="table-role">{ready && (gm ? 'Você é o mestre' : 'Você é jogador')}</span>
        <div className="spacer" />
        {ready && settings.voice.on && (
          <span className="table-people" title={`Voz por distância ligada: na chamada, você ouve quem está a até ${settings.voice.reach} quadrados`}>
            <Ear size={14} /> {settings.voice.reach}
          </span>
        )}
        <span className="table-people" title={people.map((id) => members.get(id)?.displayName ?? '?').join(', ')}>
          <Users size={14} /> {people.length}
        </span>
      </header>
      <div className="table-body">
        <section className="table-stage" aria-label="Mapa">
          <canvas ref={canvasRef} tabIndex={0} onKeyDown={onKey} aria-label="Mapa da mesa. Clique numa fichinha e use as setas para mover." />
          {flying && <FlyingDice key={flying.key} roll={flying.roll} secret={flying.secret} />}
          {!ready && (
            <div className="table-wait">
              {error ? (
                <>
                  <p>{error}</p>
                  <button className="btn primary" onClick={() => openTable(serverId)}>
                    Tentar de novo
                  </button>
                </>
              ) : (
                <LoaderCircle size={24} className="spin dim" />
              )}
            </div>
          )}
          {ready && scene && (
            <>
              <div className={cls('table-top', (panel || tool === 'fog') && 'beside')}>
                {preparing && <PreparingBar arriving={tool === 'arrive'} setArriving={(on) => pickTool(on ? 'arrive' : 'move')} />}
                <MaskBar />
                {sombras && <EyesBar gm={gm} />}
                {state!.sides || (sombras && !state!.turn) ? (
                  <SidesBar gm={gm} meId={me?.id} selected={selected} face={(t) => <Face scene={scene} token={t} size={44} />} onPick={pickToken} />
                ) : (
                  <Turns scene={scene} gm={gm} meId={me?.id} onPick={pickToken} />
                )}
              </div>
              <div className={cls('table-panel table-tools', gm && 'many')} role="toolbar" aria-label="Ferramentas">
                {toolButton('move', 'Mover (V)', <MousePointer2 size={18} />)}
                {toolButton('ruler', 'Régua (R)', <Ruler size={18} />)}
                {toolButton('ping', 'Apontar para todos (P)', <Crosshair size={18} />)}
                {gm && toolButton('fog', 'Névoa (N)', <CloudFog size={18} />)}
                <hr />
                {gm ? (
                  <>
                    <button type="button" aria-label="Nova fichinha" title="Nova fichinha" onClick={() => setPanel({ token: null })}>
                      <Plus size={18} />
                    </button>
                    {panelButton('scenes', 'Cenas', <Layers size={18} />)}
                    {panelButton('map', 'Mapa e grade', <Grid3x3 size={18} />)}
                    {panelButton('notes', 'Notas do mestre', <NotebookPen size={18} />)}
                    {panelButton('settings', 'Ajustes da mesa', <SlidersHorizontal size={18} />)}
                  </>
                ) : (
                  <>
                    {mine && (
                      <button
                        type="button"
                        className={cls(panel === 'sheet' && token === mine && 'on')}
                        aria-label="Minha ficha"
                        title="Minha ficha"
                        onClick={() => {
                          setSelected(mine.id);
                          setPanel(panel === 'sheet' && token === mine ? null : 'sheet');
                        }}
                      >
                        <UserRound size={18} />
                      </button>
                    )}
                    {panelButton('notes', 'Pistas', <ScrollText size={18} />, unread)}
                  </>
                )}
              </div>
              {gm && panel === 'map' && <MapPanel serverId={serverId} onClose={() => setPanel(null)} />}
              {gm && panel === 'settings' && <SettingsPanel serverId={serverId} onClose={() => setPanel(null)} />}
              {gm && panel === 'scenes' && <ScenesPanel onTake={() => pickTool('arrive')} onClose={() => setPanel(null)} />}
              {gm && tool === 'fog' && !panel && <FogPanel state={state!} brush={brush} setBrush={setBrush} onClose={() => setTool('move')} />}
              {panel === 'notes' && <NotesPanel serverId={serverId} gm={gm} meId={me?.id} members={members} onOpen={setHandout} onClose={() => setPanel(null)} />}
              {panel === 'sheet' && sombras && token?.sd !== undefined && <SombrasSheet key={token.id} token={token} onClose={() => setPanel(null)} />}
              {panel === 'sheet' && !sombras && token?.sheet !== undefined && <SheetPanel key={token.id} token={token} onClose={() => setPanel(null)} />}
              {gm && panel && typeof panel === 'object' && (
                <TokenEditor
                  key={panel.token?.id ?? 'new'}
                  sombras={sombras}
                  serverId={serverId}
                  token={panel.token}
                  members={details.members}
                  at={() => scene.center()}
                  onClose={(id) => {
                    setPanel(null);
                    if (id) setSelected(id);
                  }}
                />
              )}
              {token && !panel && tool !== 'fog' && (
                <TokenCard
                  serverId={serverId}
                  scene={scene}
                  token={token}
                  gm={gm}
                  sombras={sombras}
                  mine={token.ownerId === me?.id && canChat}
                  members={members}
                  onEdit={() => setPanel({ token })}
                  onSheet={() => setPanel('sheet')}
                />
              )}
              {!state!.tokens.length && !panel && tool !== 'fog' && !(state!.fog.on && !gm) && (
                <div className="table-empty table-panel">
                  {gm ? (
                    <>
                      <p>{preparing ? 'Esta cena está vazia. As fichinhas dos jogadores vêm junto quando você levar todos.' : 'A mesa está vazia. Crie uma fichinha para cada jogador e para os inimigos.'}</p>
                      <button className="btn primary" onClick={() => setPanel({ token: null })}>
                        <Plus size={16} /> Criar fichinha
                      </button>
                    </>
                  ) : (
                    <p>O mestre ainda não colocou fichinhas na mesa.</p>
                  )}
                </div>
              )}
              <div className="table-panel table-zoom">
                <button type="button" onClick={() => scene.zoom(1 / 1.25)} aria-label="Afastar">
                  <Minus size={15} />
                </button>
                <span>{Math.round(zoom * 100)}%</span>
                <button type="button" onClick={() => scene.zoom(1.25)} aria-label="Aproximar">
                  <Plus size={15} />
                </button>
                <button type="button" onClick={() => scene.fit()} aria-label="Caber na tela" title="Caber na tela">
                  <Maximize size={14} />
                </button>
              </div>
            </>
          )}
        </section>
        <TableChat log={ready ? log : []} members={members} gm={gm} disabled={!ready || !canChat}>
          {ready && state!.music && <SceneMusic key={`${state!.music.videoId}:${state!.music.start}`} music={state!.music} />}
        </TableChat>
        {ready && paper && <Handout key={paper.id} note={paper} fresh={!handout} onClose={closePaper} />}
      </div>
    </div>
  );
}

function Face({ scene, token, size }: { scene: TableScene; token: Pick<Token, 'imageUrl' | 'art' | 'color'>; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { imageUrl, art, color } = token;
  useEffect(() => {
    const draw = () => {
      const g = ref.current?.getContext('2d');
      if (!g) return;
      g.clearRect(0, 0, 100, 100);
      g.drawImage(scene.face({ imageUrl, art, color }), 0, 0, 100, 100);
    };
    draw();
    if (!imageUrl) return;
    // A foto pode chegar um pouco depois do primeiro desenho.
    let alive = true;
    void loadImage(imageUrl).then(() => alive && draw());
    return () => {
      alive = false;
    };
  }, [scene, imageUrl, art, color]);
  return <canvas ref={ref} width={100} height={100} style={{ width: size, height: size }} aria-hidden />;
}

// ---------------------------------------------------------------------------
// Turnos
// ---------------------------------------------------------------------------

function Turns({ scene, gm, meId, onPick }: { scene: TableScene; gm: boolean; meId?: string; onPick: (id: string) => void }) {
  const { tokens, turn } = useTable((s) => s.state!);
  const listRef = useRef<HTMLDivElement>(null);
  const order = tokens.filter((t) => t.init !== null).sort((a, b) => b.init! - a.init!);
  const current = tokens.find((t) => t.id === turn?.tokenId);
  useEffect(() => {
    listRef.current?.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [turn?.tokenId]);

  if (!turn) {
    return gm && tokens.length ? (
      <div className="table-panel table-turns">
        <button className="btn primary" onClick={() => void change({ op: 'initiative' })}>
          <Dices size={16} /> Rolar iniciativa
        </button>
      </div>
    ) : null;
  }
  return (
    <div className="table-panel table-turns">
      <div className="table-round">
        Rodada <b>{turn.round}</b>
      </div>
      <div className="table-order" ref={listRef}>
        {order.map((t) => (
          <button
            key={t.id}
            type="button"
            className={cls('table-turn', t.id === turn.tokenId && 'on', (t.hidden || t.health === 0) && 'dim')}
            aria-current={t.id === turn.tokenId ? 'step' : undefined}
            title={t.name}
            onClick={() => onPick(t.id)}
          >
            <Face scene={scene} token={t} size={44} />
            <b>{t.init}</b>
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      {!turn.tokenId && !gm && <span className="table-other">Vez do mestre</span>}
      {(gm || current?.ownerId === meId) && (
        <button className="btn primary" onClick={() => void change({ op: 'next' })}>
          {gm ? 'Próximo turno' : 'Encerrar meu turno'}
        </button>
      )}
      {gm && (
        <button className="icon-btn" title="Encerrar o combate" aria-label="Encerrar o combate" onClick={() => void change({ op: 'end' })}>
          <X size={18} />
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fichinhas
// ---------------------------------------------------------------------------

function TokenCard({
  serverId,
  scene,
  token: t,
  gm,
  sombras,
  mine,
  members,
  onEdit,
  onSheet,
}: {
  serverId: string;
  scene: TableScene;
  token: Token;
  gm: boolean;
  sombras: boolean;
  mine: boolean;
  members: Map<string, Member>;
  onEdit: () => void;
  onSheet: () => void;
}) {
  const owner = t.ownerId ? members.get(t.ownerId)?.displayName : null;
  const sub = [t.info, owner].filter(Boolean).join(' · ');
  const inTurns = useTable((s) => !!s.state?.turn);
  const sheet = sombras ? t.sd : t.sheet;
  return (
    <div className="table-panel table-card">
      <div className="table-card-head">
        <Face scene={scene} token={t} size={46} />
        <div>
          <strong className="truncate">{t.name}</strong>
          {sub && <small className="truncate">{sub}</small>}
        </div>
        {gm && (
          <button className="icon-btn" onClick={onEdit} aria-label="Editar fichinha" title="Editar fichinha">
            <Pencil size={16} />
          </button>
        )}
      </div>
      {t.health !== null && (
        <>
          {t.hp !== null && (
            <div className={cls('table-bar', `h${t.health}`)}>
              <i style={{ width: `${(t.hp / Math.max(1, t.maxHp!)) * 100}%` }} />
            </div>
          )}
          <div className="table-row">
            <b className="table-hp">{t.hp !== null ? `${sombras ? 'Saúde' : 'Vida'} ${t.hp}/${t.maxHp}` : HEALTH[t.health]}</b>
            {(gm || mine) &&
              [-5, -1, 1, 5].map((delta) => (
                <button
                  key={delta}
                  className="btn ghost"
                  aria-label={`${delta < 0 ? 'Tirar' : 'Curar'} ${Math.abs(delta)} de vida`}
                  onClick={() => void change(delta < 0 && t.sd ? { op: 'hit', id: t.id, amount: -delta } : { op: 'hp', id: t.id, delta })}
                >
                  {delta > 0 ? `+${delta}` : `−${-delta}`}
                </button>
              ))}
          </div>
        </>
      )}
      {sombras && <SombrasLines token={t} />}
      {sheet !== undefined && (
        <button className="btn ghost" onClick={onSheet}>
          <ScrollText size={15} /> {sheet ? 'Ficha' : 'Criar ficha'}
        </button>
      )}
      {gm && <TokenVoiceRow serverId={serverId} token={t} />}
      {gm && (
        <div className="table-row">
          {!t.ownerId && (
            <button className="btn ghost grow" title="O que está escondido só o mestre vê" onClick={() => void change({ op: 'hide', id: t.id, hidden: !t.hidden })}>
              {t.hidden ? 'Revelar' : 'Esconder'}
            </button>
          )}
          {inTurns && (
            <button className="btn ghost grow" onClick={() => void change({ op: 'init', id: t.id, value: t.init === null ? 10 : null })}>
              {t.init === null ? 'Entrar no combate' : 'Tirar do combate'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const BLANK: TokenFields = { name: '', info: '', art: 'nomade', color: '#3a9be8', size: 1, ownerId: null, hp: 10, maxHp: 10, bonus: 0, hidden: false };

function TokenEditor({
  serverId,
  sombras,
  token,
  members,
  at,
  onClose,
}: {
  serverId: string;
  sombras: boolean;
  token: Token | null;
  members: Member[];
  at: () => [number, number];
  onClose: (id?: string) => void;
}) {
  const [f, setF] = useState<TokenFields>(() => {
    if (!token) return BLANK;
    const { name, info, art, color, size, ownerId, hidden } = token;
    return { name, info, art, color, size, ownerId, hidden, hp: token.hp ?? 0, maxHp: token.maxHp ?? 0, bonus: token.bonus ?? 0 };
  });
  /** ficha da ameaça pronta escolhida */
  const [sd, setSd] = useState<Sd | null>(null);
  const hero = sombras && !!f.ownerId;
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [noPhoto, setNoPhoto] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<TokenFields>) => setF((v) => ({ ...v, ...patch }));
  const shown = photo?.url ?? (noPhoto ? null : token?.imageUrl) ?? null;
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);

  async function pickPhoto() {
    try {
      const file = await pickImageFile();
      if (!file) return;
      const blob = await squareImage(file, 256);
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      fail(err);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      let id = token?.id;
      if (id) {
        // A vida pode ter mudado no combate com o editor aberto: só vai a do formulário se ela foi mexida.
        const now = useTable.getState().state?.tokens.find((t) => t.id === id);
        const hp = f.hp === token!.hp ? (now?.hp ?? f.hp) : f.hp;
        await changeTable({ op: 'update', id, token: { ...f, hp } });
      } else {
        const [x, y] = at();
        // No Sombras do Deserto a Saúde é 8 para todo personagem.
        const fields = hero ? { ...f, hp: 8, maxHp: 8 } : f;
        id = (await changeTable({ op: 'create', token: fields, x: x - f.size / 2, y: y - f.size / 2, ...(sd && !f.ownerId ? { sd } : {}) })).id!;
      }
      try {
        if (photo) await uploadTokenImage(serverId, id, photo.blob);
        else if (noPhoto && token?.imageUrl) await removeTokenImage(serverId, id);
      } catch (err) {
        toast(`A fichinha foi salva, mas a foto não: ${errorMessage(err)}`);
      }
      onClose(id);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }
  const number = (label: string, key: 'hp' | 'maxHp' | 'bonus', min: number, max: number) => (
    <label className="field">
      <span>{label}</span>
      <input type="number" min={min} max={max} value={f[key]} onChange={(e) => set({ [key]: Math.trunc(Number(e.target.value) || 0) })} />
    </label>
  );

  return (
    <form className="table-panel table-editor" onSubmit={submit} aria-label={token ? 'Editar fichinha' : 'Nova fichinha'}>
      <div className="table-editor-head">
        <strong>{token ? 'Editar fichinha' : 'Nova fichinha'}</strong>
        <button type="button" className="icon-btn" onClick={() => onClose()} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>
      {sombras && !token && (
        <label className="field">
          <span>Ameaça pronta</span>
          <select
            className="select"
            value={sd ? BEASTS.findIndex((b) => b.sd === sd) : ''}
            onChange={(e) => {
              const b = e.target.value === '' ? undefined : BEASTS[Number(e.target.value)];
              setSd(b?.sd ?? null);
              setF(b ? beastFields(b) : BLANK);
            }}
          >
            <option value="">Nenhuma</option>
            {BEASTS.map((b, i) => (
              <option key={b.art} value={i}>
                {b.name} ({b.info})
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>Nome</span>
        <input autoFocus value={f.name} maxLength={40} required onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="field">
        <span>Descrição</span>
        <input value={f.info} maxLength={60} placeholder="Ex.: Batedora" onChange={(e) => set({ info: e.target.value })} />
      </label>
      <label className="field">
        <span>Quem controla</span>
        <select className="select" value={f.ownerId ?? ''} onChange={(e) => set({ ownerId: e.target.value || null, ...(e.target.value ? { hidden: false } : {}) })}>
          <option value="">Mestre</option>
          {members
            .filter((m) => !m.bot)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
        </select>
      </label>
      <div className="field" role="radiogroup" aria-label="Desenho">
        <span>Desenho</span>
        <div className="table-arts">
          {shown ? (
            <>
              <img src={shown} alt="Foto da fichinha" />
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setPhoto(null);
                  setNoPhoto(true);
                }}
              >
                Tirar foto
              </button>
            </>
          ) : (
            TOKEN_ARTS.map((a) => (
              <button key={a.id} type="button" role="radio" aria-checked={f.art === a.id} aria-label={a.label} title={a.label} className={cls(f.art === a.id && 'on')} onClick={() => set({ art: a.id })}>
                <ArtFace art={a.id} color={f.color} />
              </button>
            ))
          )}
          <button type="button" className="btn ghost" onClick={() => void pickPhoto()}>
            {shown ? 'Trocar' : 'Usar foto'}
          </button>
        </div>
      </div>
      <div className="table-fields">
        <label className="field">
          <span>Tamanho</span>
          <select className="select" value={f.size} onChange={(e) => set({ size: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} × {n}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Cor</span>
          <input type="color" value={f.color} onChange={(e) => set({ color: e.target.value })} />
        </label>
        {!sombras && number('Iniciativa +', 'bonus', -50, 50)}
      </div>
      {hero ? (
        <p className="field-note">A Saúde é 8. O resto fica na ficha, que quem controla também pode preencher.</p>
      ) : (
        <>
          <div className="table-fields two">
            {number('Vida', 'hp', 0, 9999)}
            {number('Vida máxima', 'maxHp', 0, 9999)}
          </div>
          <p className="field-note">Vida máxima 0: objeto, como uma porta ou um baú.</p>
        </>
      )}
      {!f.ownerId && (
        <label className="table-check">
          <input type="checkbox" checked={f.hidden} onChange={(e) => set({ hidden: e.target.checked })} /> Escondida dos jogadores
        </label>
      )}
      <div className="table-row">
        {token && (
          <button
            type="button"
            className="btn danger"
            aria-label="Excluir fichinha"
            title="Excluir fichinha"
            onClick={() =>
              openModal({
                type: 'confirm',
                title: `Excluir "${token.name}"`,
                message: 'A fichinha sai da mesa para todos. Isso não pode ser desfeito.',
                confirmLabel: 'Excluir',
                danger: true,
                onConfirm: async () => {
                  await changeTable({ op: 'remove', id: token.id });
                  onClose();
                },
              })
            }
          >
            <Trash size={16} />
          </button>
        )}
        <button className="btn primary grow" disabled={busy || !f.name.trim()}>
          {busy && <LoaderCircle size={16} className="spin" />} {token ? 'Salvar' : 'Criar fichinha'}
        </button>
      </div>
    </form>
  );
}

function ArtFace({ art, color }: { art: TokenFields['art']; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => drawFace(ref.current!, art, color, null), [art, color]);
  return <canvas ref={ref} width={200} height={200} aria-hidden />;
}

// ---------------------------------------------------------------------------
// Mapa e grade
// ---------------------------------------------------------------------------

function MapPanel({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const { id: sceneId, map, grid, hasWalls } = useTable((s) => s.state!);
  const [busy, setBusy] = useState(false);
  // Os controles andam na hora; o servidor recebe só quando a pessoa solta.
  const [cols, setCols] = useState(map.w);
  const [lines, setLines] = useState(grid.opacity);
  const [meters, setMeters] = useState(String(grid.meters));
  useEffect(() => setCols(map.w), [map.w]);
  useEffect(() => setLines(grid.opacity), [grid.opacity]);
  useEffect(() => setMeters(String(grid.meters)), [grid.meters]);
  const ratio = map.h / map.w;
  const canSize = !!map.imageUrl || map.preset === 'pergaminho';
  const saveCols = () => cols !== map.w && void change({ op: 'size', w: cols, h: cols * ratio });
  const saveGrid = (patch: Partial<typeof grid>) => void change({ op: 'grid', ...grid, ...patch });

  async function upload() {
    try {
      const file = await pickMapFile();
      if (!file) return;
      setBusy(true);
      const { blob, w, h, extra, note } = await readMapFile(file);
      await uploadMap(serverId, sceneId, blob, w, h);
      if (extra) await changeTable({ op: 'walls', ...extra }, sceneId);
      if (note) toast(note);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="table-panel table-map" role="group" aria-label="Mapa e grade">
      <div className="table-editor-head">
        <strong>Mapa e grade</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>
      <button className="btn primary" disabled={busy} onClick={() => void upload()}>
        {busy && <LoaderCircle size={16} className="spin" />} {map.imageUrl ? 'Trocar o mapa' : 'Usar um mapa seu'}
      </button>
      <div className="table-row">
        <button className="btn ghost grow" onClick={() => void change({ op: 'preset', preset: 'ruinas' })}>
          Ruínas
        </button>
        <button className="btn ghost grow" onClick={() => void change({ op: 'preset', preset: 'dunas' })}>
          Deserto
        </button>
        <button className="btn ghost grow" onClick={() => void change({ op: 'preset', preset: 'pergaminho' })}>
          Em branco
        </button>
      </div>
      <p className="field-note">
        {hasWalls ? 'Este mapa tem paredes: a névoa não atravessa.' : 'Aceita imagem ou arquivo .dd2vtt (Dungeondraft), que já traz grade, paredes, portas e luzes.'}
      </p>
      {canSize && (
        <label>
          Quadrados na largura: {Math.round(cols)}
          <input
            type="range"
            min={Math.ceil(ratio < 1 ? 4 / ratio : 4)}
            max={Math.floor(Math.min(100, ratio > 1 ? 200 / ratio : 100))}
            value={cols}
            onChange={(e) => setCols(Number(e.target.value))}
            onPointerUp={saveCols}
            onKeyUp={saveCols}
          />
        </label>
      )}
      <label>
        Força das linhas
        <input
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={lines}
          onChange={(e) => setLines(Number(e.target.value))}
          onPointerUp={() => saveGrid({ opacity: lines })}
          onKeyUp={() => saveGrid({ opacity: lines })}
        />
      </label>
      <label>
        Metros por quadrado
        <input
          type="number"
          min={0.1}
          max={1000}
          step={0.1}
          value={meters}
          onChange={(e) => setMeters(e.target.value)}
          onBlur={() => (Number(meters) >= 0.1 && Number(meters) <= 1000 ? Number(meters) !== grid.meters && saveGrid({ meters: Number(meters) }) : setMeters(String(grid.meters)))}
        />
      </label>
      <label className="table-check">
        <input type="checkbox" checked={grid.snap} onChange={(e) => saveGrid({ snap: e.target.checked })} /> Fichinhas encaixam na grade
      </label>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat e dados
// ---------------------------------------------------------------------------

const formulaName = (f: string) => (f === '2d20kh1' ? 'd20 com vantagem' : f === '2d20kl1' ? 'd20 com desvantagem' : f);
/** O d20 que valeu, para comemorar o 20 e lamentar o 1. */
const natural = (r: Roll) => {
  const kept = r.dice.filter((d) => d.f === 20 && !d.drop);
  return kept.length === 1 ? kept[0]!.v : 0;
};

function TableChat({ log, members, gm, disabled, children }: { log: LogEntry[]; members: Map<string, Member>; gm: boolean; disabled: boolean; children: ReactNode }) {
  const [text, setText] = useState('');
  const secret = useTable((s) => s.secret);
  const boxRef = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const last = log.at(-1)?.id;
  useEffect(() => {
    const box = boxRef.current;
    if (box && atEnd.current) box.scrollTop = box.scrollHeight;
  }, [last]);

  const throwDice = (formula: string) => roll(formula, secret && gm);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value || disabled) return;
    const command = value.match(/^\/(?:r|roll|rolar)(?:\s+(.+))?$/i);
    setText('');
    atEnd.current = true;
    try {
      await (command ? throwDice(command[1] ?? '1d20') : say(value));
    } catch (err) {
      setText((now) => now || value);
      fail(err);
    }
  }

  return (
    <aside className="table-chat" aria-label="Chat da mesa">
      {children}
      <h2>Chat da mesa</h2>
      <div
        className="table-log"
        role="log"
        ref={boxRef}
        onScroll={(e) => {
          const b = e.currentTarget;
          atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
        }}
      >
        {!log.length && <p className="dim">Role um dado ou escreva para a mesa.</p>}
        {log.map((l) => {
          const m = l.userId ? members.get(l.userId) : undefined;
          return (
            <div className="table-msg" key={l.id}>
              <Avatar user={m ?? { displayName: '?', avatarColor: '#5b6475', avatarUrl: null }} size={34} />
              <div>
                <b>{m?.displayName ?? 'Alguém que saiu'}</b>
                <time>{new Date(l.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>
                {l.text && <p>{l.text}</p>}
                {l.roll && <RollCard roll={l.roll} secret={l.secret} />}
                {l.secret && !l.roll && <p className="dim">rolou dados escondidos.</p>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="table-dice">
        {DICE.map((f) => (
          <button key={f} type="button" disabled={disabled} onClick={() => void throwDice(`1d${f}`).catch(fail)} aria-label={`Rolar um d${f}`}>
            d{f}
          </button>
        ))}
      </div>
      <div className="table-dice-opts">
        <button type="button" disabled={disabled} title="Rola dois d20 e fica com o maior" onClick={() => void throwDice('2d20kh1').catch(fail)}>
          Vantagem
        </button>
        <button type="button" disabled={disabled} title="Rola dois d20 e fica com o menor" onClick={() => void throwDice('2d20kl1').catch(fail)}>
          Desvantagem
        </button>
        {gm && (
          <label title="Só o mestre vê o resultado">
            <input type="checkbox" checked={secret} onChange={(e) => useTable.setState({ secret: e.target.checked })} /> Escondido
          </label>
        )}
      </div>
      <form onSubmit={submit}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} disabled={disabled} placeholder="Mensagem ou /r 2d6+3" aria-label="Mensagem ou rolagem" autoComplete="off" />
        <button className="icon-btn" disabled={disabled || !text.trim()} aria-label="Enviar">
          <Send size={18} />
        </button>
      </form>
    </aside>
  );
}

function RollCard({ roll: r, secret }: { roll: Roll; secret: boolean }) {
  // Com resultado pelas regras (Sombras do Deserto), o 20 natural não quer dizer nada a mais.
  const nat = r.outcome ? 0 : natural(r);
  return (
    <div className={cls('table-roll', secret && 'secret')}>
      <div className="table-roll-head">
        <span>{r.label ? <b>{r.label}</b> : formulaName(r.formula)}</span>
        {secret ? <span>Só o mestre vê</span> : r.label && r.dice.length > 0 && <span>{r.formula}</span>}
      </div>
      <div className="table-roll-dice">
        {r.dice.map((d, i) => (
          <span key={i} className={cls(d.drop ? 'drop' : d.v === d.f ? 'max' : d.v === 1 && 'min')}>
            {d.v}
          </span>
        ))}
        <strong className={cls(nat === 20 && 'crit', nat === 1 && 'miss')}>{r.total}</strong>
      </div>
      {r.outcome && <small className={r.outcome.good ? 'crit' : 'miss'}>{r.outcome.text}</small>}
      {nat === 20 && <small className="crit">20 natural!</small>}
      {nat === 1 && <small className="miss">1 natural...</small>}
    </div>
  );
}

/** Os dados caindo em cima do mapa (só enfeite: o resultado também vai para o chat). */
function FlyingDice({ roll: r, secret }: { roll: Roll; secret: boolean }) {
  return (
    <div className="table-fly" aria-hidden>
      {r.dice.slice(0, 8).map((d, i) => (
        <span key={i} className={cls(`d${d.f}`, secret && 'secret', d.drop && 'drop')} style={{ animationDelay: `${i * 60}ms` }}>
          {d.v}
        </span>
      ))}
    </div>
  );
}
