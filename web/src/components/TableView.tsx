import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Crosshair, Dices, Grid3x3, LoaderCircle, Map as MapIcon, Maximize, Minus, MousePointer2, Pencil, Plus, Ruler, Send, Trash, Users, X } from 'lucide-react';
import { useAppearance } from '../appearance';
import { openImage, pickImageFile, squareImage } from '../image';
import { can, Perm, useAccess } from '../permissions';
import { openModal, toast, useApp } from '../state';
import { drawFace, loadImage, TOKEN_ARTS } from '../table/art';
import { TableScene, type Tool } from '../table/scene';
import {
  changeTable,
  closeTable,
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
  type TableChange,
  type Token,
  type TokenFields,
} from '../table/store';
import type { Member, ServerDetails } from '../types';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { MobileMenuButton } from './MobileMenuButton';
import './TableView.css';

const HEALTH = ['Caído', 'Quase caindo', 'Ferido', 'Arranhado', 'Inteiro'];
const DICE = [4, 6, 8, 10, 12, 20, 100];
const fail = (err: unknown) => toast(errorMessage(err));
const change = (c: TableChange) => changeTable(c).catch(fail);

/** Mesa de RPG: o mapa com as fichinhas, a ordem dos turnos e o chat com dados. */
export function TableView({ details }: { details: ServerDetails }) {
  const serverId = details.server.id;
  const me = useApp((s) => s.me);
  const { state, gm, log, people, error } = useTable();
  const ready = useTable((s) => s.serverId === serverId) && !!state;
  const calm = useAppearance((a) => a.reduceMotion);
  const canChat = can(useAccess(serverId), Perm.SEND_MESSAGES);
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<TableScene | null>(null);
  const [tool, setTool] = useState<Tool>('move');
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [panel, setPanel] = useState<'map' | { token: Token | null } | null>(null);
  const [flying, setFlying] = useState<{ key: number; roll: Roll; secret: boolean } | null>(null);

  const token = state?.tokens.find((t) => t.id === selected) ?? null;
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
  useEffect(() => void (scene && state && scene.set(state)), [scene, state]);
  useEffect(() => void scene?.select(selected), [scene, selected]);
  useEffect(() => void (scene && (scene.tool = tool)), [scene, tool]);
  // Deixou de ser mestre com um painel aberto.
  useEffect(() => void (!gm && setPanel(null)), [gm]);

  function onKey(e: KeyboardEvent) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step && token && (gm || token.ownerId === me?.id)) {
      e.preventDefault();
      void change({ op: 'move', id: token.id, x: token.x + step[0]!, y: token.y + step[1]! });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const next = ({ v: 'move', r: 'ruler', p: 'ping' } as Record<string, Tool>)[e.key.toLowerCase()];
    if (next) setTool(next);
  }

  const toolButton = (id: Tool, label: string, icon: ReactNode) => (
    <button type="button" className={cls(tool === id && 'on')} aria-pressed={tool === id} aria-label={label} title={label} onClick={() => setTool(id)}>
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
              <Turns
                scene={scene}
                gm={gm}
                meId={me?.id}
                onPick={(id) => {
                  setSelected(id);
                  scene.focus(id);
                }}
              />
              <div className="table-panel table-tools" role="toolbar" aria-label="Ferramentas">
                {toolButton('move', 'Mover (V)', <MousePointer2 size={18} />)}
                {toolButton('ruler', 'Régua (R)', <Ruler size={18} />)}
                {toolButton('ping', 'Apontar para todos (P)', <Crosshair size={18} />)}
                {gm && (
                  <>
                    <hr />
                    <button type="button" aria-label="Nova fichinha" title="Nova fichinha" onClick={() => setPanel({ token: null })}>
                      <Plus size={18} />
                    </button>
                    <button
                      type="button"
                      className={cls(panel === 'map' && 'on')}
                      aria-pressed={panel === 'map'}
                      aria-label="Mapa e grade"
                      title="Mapa e grade"
                      onClick={() => setPanel(panel === 'map' ? null : 'map')}
                    >
                      <Grid3x3 size={18} />
                    </button>
                  </>
                )}
              </div>
              {gm && panel === 'map' && <MapPanel serverId={serverId} onClose={() => setPanel(null)} />}
              {gm && panel && panel !== 'map' && (
                <TokenEditor
                  key={panel.token?.id ?? 'new'}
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
              {token && !panel && <TokenCard scene={scene} token={token} gm={gm} mine={token.ownerId === me?.id && canChat} members={members} onEdit={() => setPanel({ token })} />}
              {!state!.tokens.length && !panel && (
                <div className="table-empty table-panel">
                  {gm ? (
                    <>
                      <p>A mesa está vazia. Crie uma fichinha para cada jogador e para os inimigos.</p>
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
        <TableChat log={ready ? log : []} members={members} gm={gm} disabled={!ready || !canChat} />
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

function TokenCard({ scene, token: t, gm, mine, members, onEdit }: { scene: TableScene; token: Token; gm: boolean; mine: boolean; members: Map<string, Member>; onEdit: () => void }) {
  const owner = t.ownerId ? members.get(t.ownerId)?.displayName : null;
  const sub = [t.info, owner].filter(Boolean).join(' · ');
  const inTurns = useTable((s) => !!s.state?.turn);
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
            <b className="table-hp">{t.hp !== null ? `Vida ${t.hp}/${t.maxHp}` : HEALTH[t.health]}</b>
            {(gm || mine) &&
              [-5, -1, 1, 5].map((delta) => (
                <button
                  key={delta}
                  className="btn ghost"
                  aria-label={`${delta < 0 ? 'Tirar' : 'Curar'} ${Math.abs(delta)} de vida`}
                  onClick={() => void change({ op: 'hp', id: t.id, delta })}
                >
                  {delta > 0 ? `+${delta}` : `−${-delta}`}
                </button>
              ))}
          </div>
        </>
      )}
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
  token,
  members,
  at,
  onClose,
}: {
  serverId: string;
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
        id = (await changeTable({ op: 'create', token: f, x: x - f.size / 2, y: y - f.size / 2 })).id!;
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
        {number('Iniciativa +', 'bonus', -50, 50)}
      </div>
      <div className="table-fields two">
        {number('Vida', 'hp', 0, 9999)}
        {number('Vida máxima', 'maxHp', 0, 9999)}
      </div>
      <p className="field-note">Vida máxima 0: objeto, como uma porta ou um baú.</p>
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

/** Lado máximo do mapa enviado; maior que isso só pesa, sem ganho na tela. */
const MAP_MAX_SIDE = 4096;
const MAP_MAX_BYTES = 8 * 1024 * 1024;

async function mapBlob(file: File): Promise<{ blob: Blob; w: number; h: number }> {
  const img = await openImage(file);
  const k = Math.min(1, MAP_MAX_SIDE / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  // Um palpite: 70 pixels por quadrado é o mais comum. O mestre acerta no controle.
  let w = Math.round(img.width / 70);
  const ratio = img.height / img.width;
  img.close();
  w = Math.max(ratio < 1 ? 4 / ratio : 4, Math.min(ratio > 1 ? 200 / ratio : 200, Math.max(10, Math.min(60, w))));
  if (ratio > 50 || ratio < 0.02) throw new Error('Essa imagem é comprida demais para ser um mapa.');
  for (const quality of [0.88, 0.7, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', quality));
    if (blob && blob.size <= MAP_MAX_BYTES) return { blob, w, h: w * ratio };
  }
  throw new Error('O mapa ficou grande demais. Tente uma imagem menor.');
}

function MapPanel({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const { map, grid } = useTable((s) => s.state!);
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
      const file = await pickImageFile();
      if (!file) return;
      setBusy(true);
      const { blob, w, h } = await mapBlob(file);
      await uploadMap(serverId, blob, w, h);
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
        <button className="btn ghost grow" onClick={() => void change({ op: 'preset', preset: 'pergaminho' })}>
          Em branco
        </button>
      </div>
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

function TableChat({ log, members, gm, disabled }: { log: LogEntry[]; members: Map<string, Member>; gm: boolean; disabled: boolean }) {
  const [text, setText] = useState('');
  const [secret, setSecret] = useState(false);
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
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Escondido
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
  const nat = natural(r);
  return (
    <div className={cls('table-roll', secret && 'secret')}>
      <div className="table-roll-head">
        <span>{formulaName(r.formula)}</span>
        {secret && <span>Só o mestre vê</span>}
      </div>
      <div className="table-roll-dice">
        {r.dice.map((d, i) => (
          <span key={i} className={cls(d.drop ? 'drop' : d.v === d.f ? 'max' : d.v === 1 && 'min')}>
            {d.v}
          </span>
        ))}
        <strong className={cls(nat === 20 && 'crit', nat === 1 && 'miss')}>{r.total}</strong>
      </div>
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
