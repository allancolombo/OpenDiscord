import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, DoorOpen, Eraser, Minus, Paintbrush, Plus, RotateCw, Save, Trash2, Undo2, X } from 'lucide-react';
import { cls } from '../util';
import { FLOORS, ITEMS } from '../office/catalog';
import { itemThumb, type EditOverlay, type OfficeScene } from '../office/engine';
import {
  canPlace,
  canPlaceGroup,
  clearStudioDraft,
  copyItems,
  deleteSelection,
  EMPTY_SEL,
  itemAt,
  itemTiles,
  LIMITS,
  loadStudioDraft,
  lostByResize,
  moveSelection,
  newId,
  newZone,
  paintZone,
  placeCopy,
  rectTiles,
  resizeMap,
  saveMap,
  saveStudioDraft,
  selectRect,
  setZoneType,
  tileKey,
  zoneTilesIn,
  ZONE_COLORS,
  ZONE_TYPES,
  type Selection,
} from '../office/edit';
import { useOffice } from '../office/store';
import type { OfficeItem, OfficeMap, OfficeZone } from '../office/types';

type Tab = 'moveis' | 'salas' | 'mapa';
type Rot = 0 | 1 | 2 | 3;
type Tile = { i: number; j: number };

const CATS: { id: string; name: string }[] = [
  { id: 'paredes', name: 'Divisórias' },
  { id: 'escritorio', name: 'Escritório' },
  { id: 'reuniao', name: 'Reunião' },
  { id: 'cafe', name: 'Café' },
  { id: 'deco', name: 'Decoração' },
  { id: 'diversao', name: 'Diversão' },
];
const WALLS = ['#528db3', '#3f7396', '#bd7a5e', '#5e4690', '#6b8f71', '#8a8f9c', '#c9b28a', '#2f3640'];
const ARROWS: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };

/** O que foi copiado (Ctrl+C): vale entre aberturas do estúdio e entre servidores. */
let clipboard: OfficeItem[] = [];

/**
 * Estúdio do escritório (para quem gerencia o servidor): monta o escritório numa cópia, desenhada na
 * hora no próprio mapa, que fica guardada neste navegador (dá para fechar e voltar depois) e só vale
 * para todo mundo ao aplicar. Móveis: catálogo, arrastar, girar (R), apagar (Delete); selecionar
 * vários arrastando um retângulo no chão, levar, copiar e colar. Salas: criar, pintar, tipo e cor.
 * Mapa: tamanho, piso, parede, entrada e limpar tudo. Ctrl+Z desfaz.
 */
export function OfficeEditor({
  serverId,
  scene,
  canvas,
  meId,
  onClose,
}: {
  serverId: string;
  scene: OfficeScene;
  canvas: HTMLCanvasElement | null;
  meId: string | null;
  onClose: () => void;
}) {
  const [start] = useState(() => {
    const live = useOffice.getState();
    const stored = loadStudioDraft(serverId);
    return { stored, live: live.version };
  });
  const [draft, setDraft] = useState<OfficeMap>(() => start.stored?.map ?? structuredClone(useOffice.getState().map!));
  const base = useRef(start.stored?.base ?? start.live);
  const [dirty, setDirty] = useState(!!start.stored);
  const [stale, setStale] = useState(!!start.stored && start.stored.base !== start.live);
  const history = useRef<OfficeMap[]>([]);
  const [tab, setTab] = useState<Tab>('moveis');
  const [sel, setSel] = useState<Selection>(EMPTY_SEL);
  const [selZone, setSelZone] = useState<string | null>(null);
  const [placing, setPlacing] = useState<{ type: string; rot: Rot; color: string } | null>(null);
  const [pasting, setPasting] = useState<OfficeItem[] | null>(null);
  const [erase, setErase] = useState(false);
  const [pickSpawn, setPickSpawn] = useState(false);
  const [hover, setHover] = useState<Tile | null>(null);
  const [drag, setDrag] = useState<{ from: Tile; to: Tile } | null>(null);
  const [box, setBox] = useState<{ from: Tile; to: Tile; add: boolean } | null>(null);
  const [stroke, setStroke] = useState<{ tiles: Map<string, [number, number]>; erase: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(
    start.stored ? { text: 'Você voltou ao seu rascunho. Ele fica guardado neste navegador até você aplicar.' } : null,
  );
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Fila de divisórias sendo puxada com o mouse: vira um passo só no Ctrl+Z.
  const line = useRef<{ start: Tile; last: Tile; axis: 'i' | 'j' | null; first: string | null; map: OfficeMap; pushed: boolean } | null>(null);

  const change = (next: OfficeMap) => {
    history.current.push(draft);
    if (history.current.length > 100) history.current.shift();
    setDraft(next);
    setDirty(true);
    setConfirmDiscard(false);
  };
  const undo = () => {
    const prev = history.current.pop();
    if (prev) {
      setDraft(prev);
      setSel(EMPTY_SEL);
    }
  };

  // A cópia é o que aparece no mapa enquanto o estúdio está aberto.
  useEffect(() => {
    scene.setMap(draft);
  }, [draft, scene]);

  // O rascunho fica guardado neste navegador (dá para fechar e voltar depois).
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const persist = () => saveStudioDraft(serverId, { map: draftRef.current, base: base.current, at: Date.now() });
  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(persist, 400);
    return () => clearTimeout(t);
  }, [draft, dirty]);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

  const selSet = useMemo(() => new Set(sel.ids), [sel]);
  const selItems = draft.items.filter((it) => selSet.has(it.id));
  const item = selItems.length === 1 && !sel.area.length ? selItems[0] : null;
  const zone = draft.zones.find((z) => z.id === selZone) ?? null;
  const selZoneTiles = sel.area.length ? zoneTilesIn(draft, sel.area) : 0;
  const hasSel = selItems.length > 0 || selZoneTiles > 0;

  // O que o mapa desenha por cima.
  useEffect(() => {
    const o: EditOverlay = { marks: [], spawn: draft.spawn };
    if (tab === 'salas') {
      for (const z of draft.zones) if (z.id !== selZone) o.marks.push({ tiles: z.tiles, fill: 'rgba(255,255,255,0.08)' });
      if (zone) o.marks.push({ tiles: zone.tiles, fill: 'rgba(255,255,255,0.3)', stroke: 'rgba(255,255,255,0.9)' });
      if (stroke) o.marks.push({ tiles: [...stroke.tiles.values()], fill: stroke.erase ? 'rgba(232,93,117,0.55)' : 'rgba(47,191,113,0.5)' });
    }
    if (drag) {
      const di = drag.to.i - drag.from.i;
      const dj = drag.to.j - drag.from.j;
      const ok = moveSelection(draft, sel, di, dj).ok;
      if (sel.area.length) o.marks.push({ tiles: sel.area.map(([i, j]) => [i + di, j + dj]), fill: ok ? 'rgba(47,191,113,0.25)' : 'rgba(232,93,117,0.35)' });
      o.ghost = { items: selItems.map((it) => ({ ...it, i: it.i + di, j: it.j + dj })), ok };
    } else {
      if (sel.area.length) o.marks.push({ tiles: sel.area, fill: 'rgba(95,214,210,0.14)', stroke: 'rgba(95,214,210,0.7)' });
      for (const it of selItems) o.marks.push({ tiles: itemTiles(it), fill: 'rgba(95,214,210,0.3)', stroke: '#5fd6d2' });
    }
    if (box) o.marks.push({ tiles: rectTiles(box.from, box.to), fill: 'rgba(95,214,210,0.2)', stroke: '#5fd6d2' });
    if (placing && hover && !drag) {
      const ghost: OfficeItem = { id: '', type: placing.type, i: hover.i, j: hover.j, rot: placing.rot, color: placing.color };
      o.ghost = { items: [ghost], ok: canPlace(draft, ghost) };
    }
    if (pasting && hover) {
      const items = placeCopy(pasting, hover.i, hover.j);
      o.ghost = { items, ok: canPlaceGroup(draft, items) };
    }
    if (pickSpawn && hover) o.marks.push({ tiles: [[hover.i, hover.j]], fill: 'rgba(245,184,61,0.6)' });
    scene.setEditOverlay(o);
  });
  useEffect(() => () => scene.setEditOverlay(null), [scene]);

  function rotate() {
    if (placing) {
      setPlacing({ ...placing, rot: ((placing.rot + 1) % 4) as Rot });
      return;
    }
    if (!item) {
      if (selItems.length > 1) setNote({ text: 'Para girar, escolha um móvel só.' });
      return;
    }
    const next: OfficeItem = { ...item, rot: ((item.rot + 1) % 4) as Rot };
    if (!canPlace(draft, next, item.id)) {
      setNote({ text: 'Girado assim ele não cabe aí.', bad: true });
      return;
    }
    change({ ...draft, items: draft.items.map((x) => (x.id === item.id ? next : x)) });
  }

  function removeSelection() {
    if (!hasSel) return;
    change(deleteSelection(draft, sel));
    setSel(EMPTY_SEL);
  }

  function copySelection(paste: boolean) {
    const c = copyItems(draft, sel);
    if (!c.length) {
      setNote({ text: 'Escolha os móveis para copiar.' });
      return;
    }
    clipboard = c;
    if (paste) startPaste();
    else setNote({ text: `${c.length === 1 ? '1 móvel copiado' : `${c.length} móveis copiados`}. Ctrl+V cola.` });
  }

  function startPaste() {
    if (!clipboard.length) {
      setNote({ text: 'Nada copiado ainda: selecione móveis e aperte Ctrl+C.' });
      return;
    }
    setTab('moveis');
    setPlacing(null);
    setPickSpawn(false);
    setPasting(clipboard);
    setNote({ text: 'Clique no chão para colar. Esc cancela.' });
  }

  function nudge(di: number, dj: number) {
    const r = moveSelection(draft, sel, di, dj);
    if (!r.ok) {
      setNote({ text: 'Não dá para levar para lá.', bad: true });
      return;
    }
    change(r.map);
    setSel(r.sel);
  }

  function setItemColor(color: string) {
    if (!selItems.length) return;
    change({ ...draft, items: draft.items.map((x) => (selSet.has(x.id) && ITEMS[x.type]?.colors.includes(color) ? { ...x, color } : x)) });
  }

  function updateZone(z: OfficeZone) {
    change({ ...draft, zones: draft.zones.map((x) => (x.id === z.id ? z : x)) });
  }

  function addZone() {
    if (draft.zones.length >= LIMITS.maxZones) {
      setNote({ text: `O mapa pode ter no máximo ${LIMITS.maxZones} salas.`, bad: true });
      return;
    }
    const z = newZone(draft);
    change({ ...draft, zones: [...draft.zones, z] });
    setSelZone(z.id);
    setErase(false);
    setNote({ text: 'Agora pinte os quadradinhos da sala no mapa: clique e arraste.' });
  }

  function resize(w: number, d: number) {
    const lost = lostByResize(draft, w, d);
    change(resizeMap(draft, w, d));
    if (lost) setNote({ text: `${lost === 1 ? '1 móvel saiu' : `${lost} móveis saíram`} do mapa. Ctrl+Z desfaz.`, bad: true });
  }

  function clear(what: 'items' | 'zones' | 'all') {
    change({ ...draft, items: what === 'zones' ? draft.items : [], zones: what === 'items' ? draft.zones : [] });
    setSel(EMPTY_SEL);
    setSelZone(null);
    setNote({ text: 'Pronto. Ctrl+Z desfaz, e nada muda para os outros até você aplicar.' });
  }

  /** Volta a montar a partir do escritório como está agora (larga o rascunho). */
  function restartFromLive() {
    const live = useOffice.getState();
    if (!live.map) return;
    history.current = [];
    base.current = live.version;
    clearStudioDraft(serverId);
    setDraft(structuredClone(live.map));
    setDirty(false);
    setStale(false);
    setSel(EMPTY_SEL);
    setNote({ text: 'Começando de novo a partir do escritório atual.' });
  }

  async function apply() {
    setSaving(true);
    try {
      const res = await saveMap(serverId, draft);
      clearStudioDraft(serverId);
      onClose();
      useOffice.setState({ map: res.map, version: res.version });
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : 'Não deu para aplicar o rascunho.', bad: true });
      setSaving(false);
    }
  }

  function close() {
    if (dirty) persist();
    onClose();
  }

  function discard() {
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    clearStudioDraft(serverId);
    onClose();
  }

  /**
   * Puxa a fila de divisórias até o quadradinho t: a direção sai do primeiro movimento (ao longo de
   * i ou de j), e as peças giram para seguir a fila. Pula os quadradinhos ocupados.
   */
  function extendLine(l: NonNullable<typeof line.current>, t: Tile) {
    if (!placing) return;
    if (!l.axis) {
      if (t.i === l.start.i && t.j === l.start.j) return;
      l.axis = Math.abs(t.i - l.start.i) >= Math.abs(t.j - l.start.j) ? 'i' : 'j';
    }
    const rot: Rot = l.axis === 'i' ? (placing.rot % 2 ? 0 : placing.rot) : placing.rot % 2 ? placing.rot : 1;
    let map = l.map;
    // a primeira peça foi posta antes de saber a direção
    if (l.first) {
      const f = map.items.find((x) => x.id === l.first);
      if (f && f.rot !== rot && canPlace(map, { ...f, rot }, f.id)) map = { ...map, items: map.items.map((x) => (x.id === f.id ? { ...f, rot } : x)) };
      l.first = null;
    }
    const target = l.axis === 'i' ? { i: t.i, j: l.start.j } : { i: l.start.i, j: t.j };
    const k = l.axis;
    const step = Math.sign(target[k] - l.last[k]);
    while (step && l.last[k] !== target[k]) {
      const at = { ...l.last, [k]: l.last[k] + step };
      l.last = at;
      if (map.items.length >= LIMITS.maxItems) break;
      const it: OfficeItem = { id: newId('m'), type: placing.type, i: at.i, j: at.j, rot, color: placing.color };
      if (canPlace(map, it)) map = { ...map, items: [...map.items, it] };
    }
    if (map === l.map) return;
    l.map = map;
    if (l.pushed) setDraft(map);
    else {
      l.pushed = true;
      change(map);
    }
  }

  // Mouse e teclado no mapa. As funções mudam a cada render; os ouvintes chamam a versão atual.
  const live = {
    down(t: Tile, add: boolean) {
      if (pickSpawn) {
        const it = itemAt(draft, t.i, t.j);
        if (it && !ITEMS[it.type]?.walk && !ITEMS[it.type]?.decal) {
          setNote({ text: 'A entrada precisa ficar num lugar livre.', bad: true });
          return;
        }
        change({ ...draft, spawn: { i: t.i, j: t.j } });
        setPickSpawn(false);
        return;
      }
      if (pasting) {
        const items = placeCopy(pasting, t.i, t.j);
        if (draft.items.length + items.length > LIMITS.maxItems) setNote({ text: `O mapa pode ter no máximo ${LIMITS.maxItems} móveis.`, bad: true });
        else if (!canPlaceGroup(draft, items)) setNote({ text: 'Não cabe aí: tem móvel, parede ou a entrada no caminho.', bad: true });
        else {
          change({ ...draft, items: [...draft.items, ...items] });
          setSel({ ids: items.map((x) => x.id), area: [] });
          setPasting(null);
        }
        return;
      }
      if (placing) {
        const it: OfficeItem = { id: newId('m'), type: placing.type, i: t.i, j: t.j, rot: placing.rot, color: placing.color };
        if (draft.items.length >= LIMITS.maxItems) setNote({ text: `O mapa pode ter no máximo ${LIMITS.maxItems} móveis.`, bad: true });
        else if (canPlace(draft, it)) {
          const next = { ...draft, items: [...draft.items, it] };
          change(next);
          if (ITEMS[placing.type].line) line.current = { start: t, last: t, axis: null, first: it.id, map: next, pushed: true };
        } else if (ITEMS[placing.type].line) line.current = { start: t, last: t, axis: null, first: null, map: draft, pushed: false };
        else setNote({ text: 'Não cabe aí: tem outro móvel, a parede ou a entrada no caminho.', bad: true });
        return;
      }
      if (tab === 'salas') {
        if (zone) setStroke({ tiles: new Map([[tileKey(t.i, t.j), [t.i, t.j]]]), erase: erase || add });
        else setSelZone(draft.zones.find((x) => x.tiles.some(([i, j]) => i === t.i && j === t.j))?.id ?? null);
        return;
      }
      if (tab !== 'moveis') return;
      const it = itemAt(draft, t.i, t.j);
      if (it) {
        if (add) {
          // Ctrl (ou Shift) + clique: põe ou tira da seleção
          setSel({ ids: selSet.has(it.id) ? sel.ids.filter((x) => x !== it.id) : [...sel.ids, it.id], area: sel.area });
          return;
        }
        if (!selSet.has(it.id)) setSel({ ids: [it.id], area: [] });
        setDrag({ from: t, to: t });
        return;
      }
      // chão vazio: dentro da área escolhida leva a área; fora começa um retângulo de seleção
      if (!add && sel.area.some(([i, j]) => i === t.i && j === t.j)) {
        setDrag({ from: t, to: t });
        return;
      }
      setBox({ from: t, to: t, add });
    },
    move(t: Tile | null) {
      setHover((h) => (h?.i === t?.i && h?.j === t?.j ? h : t));
      if (!t) return;
      if (drag && (drag.to.i !== t.i || drag.to.j !== t.j)) setDrag({ ...drag, to: t });
      if (box && (box.to.i !== t.i || box.to.j !== t.j)) setBox({ ...box, to: t });
      if (line.current && placing) extendLine(line.current, t);
      if (stroke && !stroke.tiles.has(tileKey(t.i, t.j))) {
        const tiles = new Map(stroke.tiles);
        tiles.set(tileKey(t.i, t.j), [t.i, t.j]);
        setStroke({ ...stroke, tiles });
      }
    },
    up() {
      line.current = null;
      if (drag) {
        const di = drag.to.i - drag.from.i;
        const dj = drag.to.j - drag.from.j;
        if (di || dj) {
          const r = moveSelection(draft, sel, di, dj);
          if (r.ok) {
            change(r.map);
            setSel(r.sel);
          } else setNote({ text: 'Não cabe aí.', bad: true });
        }
        setDrag(null);
      }
      if (box) {
        const single = box.from.i === box.to.i && box.from.j === box.to.j;
        const s = single ? EMPTY_SEL : selectRect(draft, rectTiles(box.from, box.to));
        if (box.add) {
          const keys = new Set(sel.area.map(([i, j]) => tileKey(i, j)));
          setSel({ ids: [...new Set([...sel.ids, ...s.ids])], area: [...sel.area, ...s.area.filter(([i, j]) => !keys.has(tileKey(i, j)))] });
        } else setSel(s);
        setBox(null);
      }
      if (stroke && zone) {
        change(paintZone(draft, zone.id, [...stroke.tiles.values()], stroke.erase));
        setStroke(null);
      }
    },
    key(e: KeyboardEvent) {
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z') {
        e.preventDefault();
        undo();
      } else if (ctrl && k === 'c') {
        e.preventDefault();
        copySelection(false);
      } else if (ctrl && k === 'v') {
        e.preventDefault();
        startPaste();
      } else if (ctrl && k === 'd') {
        e.preventDefault();
        copySelection(true);
      } else if (ctrl && k === 'a') {
        e.preventDefault();
        setTab('moveis');
        setSel({ ids: draft.items.map((x) => x.id), area: [] });
      } else if (!ctrl && k === 'r') rotate();
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (hasSel) {
          e.preventDefault();
          removeSelection();
        }
      } else if (ARROWS[e.key] && hasSel && tab === 'moveis') {
        e.preventDefault();
        nudge(...ARROWS[e.key]);
      } else if (e.key === 'Escape') {
        if (pasting) setPasting(null);
        else if (placing) setPlacing(null);
        else if (pickSpawn) setPickSpawn(false);
        else setSel(EMPTY_SEL);
      }
    },
  };
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => {
    if (!canvas) return;
    const tile = (e: MouseEvent) => scene.tileAt(e.clientX, e.clientY, canvas.getBoundingClientRect());
    const down = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const t = tile(e);
      if (t) liveRef.current.down(t, e.shiftKey || e.ctrlKey || e.metaKey);
    };
    const move = (e: MouseEvent) => liveRef.current.move(tile(e));
    const leave = () => liveRef.current.move(null);
    const up = () => liveRef.current.up();
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      liveRef.current.key(e);
    };
    canvas.addEventListener('mousedown', down);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseleave', leave);
    window.addEventListener('mouseup', up);
    window.addEventListener('keydown', key);
    return () => {
      canvas.removeEventListener('mousedown', down);
      canvas.removeEventListener('mousemove', move);
      canvas.removeEventListener('mouseleave', leave);
      window.removeEventListener('mouseup', up);
      window.removeEventListener('keydown', key);
    };
  }, [canvas, scene]);

  const byCat = useMemo(() => CATS.map((c) => ({ ...c, items: Object.entries(ITEMS).filter(([, d]) => d.cat === c.id) })), []);
  const hint = pickSpawn
    ? 'Clique no chão onde quem chega deve aparecer.'
    : pasting
      ? 'Clique no chão para colar. Esc cancela.'
      : placing
        ? ITEMS[placing.type].line
          ? 'Clique e arraste para fazer uma fila de divisórias. R gira, Esc para de colocar.'
          : 'Clique no chão para colocar. R gira, Esc para de colocar.'
        : tab === 'salas'
          ? zone
            ? erase
              ? 'Clique e arraste para tirar quadradinhos da sala.'
              : 'Clique e arraste para pintar a sala (Shift apaga).'
            : 'Escolha uma sala ou crie uma nova.'
          : tab === 'moveis'
            ? 'Arraste no chão para selecionar vários (Ctrl soma). Arraste a seleção para levar, com as salas junto.'
            : 'Mudanças no tamanho e no piso aparecem na hora no mapa.';

  // cores que servem para todos os móveis selecionados
  const commonColors = selItems.length
    ? (ITEMS[selItems[0].type]?.colors ?? []).filter((c) => selItems.every((it) => ITEMS[it.type]?.colors.includes(c)))
    : [];

  return (
    <aside className="office-editor" aria-label="Estúdio do escritório">
      <div className="office-editor-head">
        <b>Estúdio</b>
        {dirty && <span className="office-editor-draft">rascunho</span>}
        <button className="icon-btn" onClick={undo} disabled={!history.current.length} title="Desfazer (Ctrl+Z)" aria-label="Desfazer">
          <Undo2 size={16} />
        </button>
      </div>
      <div className="office-editor-tabs" role="tablist">
        {(
          [
            ['moveis', 'Móveis'],
            ['salas', 'Salas'],
            ['mapa', 'Mapa'],
          ] as [Tab, string][]
        ).map(([id, name]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={cls(tab === id && 'on')}
            onClick={() => {
              setTab(id);
              setNote(null);
              setPlacing(null);
              setPasting(null);
              setPickSpawn(false);
              if (id !== 'moveis') setSel(EMPTY_SEL);
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <p className="office-editor-hint dim">{hint}</p>
      {stale && (
        <div className="office-editor-note bad">
          O escritório foi mudado depois que você começou este rascunho. Ao aplicar, o rascunho substitui o que está lá.
          <button className="btn ghost sm" onClick={restartFromLive}>
            Começar do escritório atual
          </button>
        </div>
      )}
      {note && <p className={cls('office-editor-note', note.bad && 'bad')}>{note.text}</p>}

      <div className="office-editor-body">
        {tab === 'moveis' && (
          <>
            {hasSel && (
              <div className="office-editor-card">
                {item && ITEMS[item.type] ? (
                  <div className="office-editor-sel">
                    <img src={itemThumb(item.type, item.color)} alt="" />
                    <b>{ITEMS[item.type].name}</b>
                  </div>
                ) : (
                  <div className="office-editor-sel">
                    <b>
                      {selItems.length === 1 ? '1 móvel' : `${selItems.length} móveis`}
                      {selZoneTiles > 0 && ` e ${selZoneTiles} quadradinhos de sala`}
                    </b>
                  </div>
                )}
                {commonColors.length > 0 && (
                  <Swatches colors={commonColors} value={item?.color ?? ''} onPick={setItemColor} />
                )}
                <div className="office-editor-row">
                  {item && (
                    <button className="btn ghost sm" onClick={rotate} title="Girar (R)">
                      <RotateCw size={14} /> Girar
                    </button>
                  )}
                  {selItems.length > 0 && (
                    <button className="btn ghost sm" onClick={() => copySelection(true)} title="Duplicar (Ctrl+D). Ctrl+C copia e Ctrl+V cola.">
                      <Copy size={14} /> Duplicar
                    </button>
                  )}
                  <button className="btn ghost sm danger" onClick={removeSelection} title="Apagar (Delete)">
                    <Trash2 size={14} /> Apagar
                  </button>
                  <button className="btn ghost sm" onClick={() => setSel(EMPTY_SEL)}>
                    <Check size={14} /> Pronto
                  </button>
                </div>
                {!item && <small className="dim">As setas do teclado levam a seleção de 1 em 1 quadradinho.</small>}
              </div>
            )}
            {placing && (
              <div className="office-editor-card">
                <div className="office-editor-sel">
                  <img src={itemThumb(placing.type, placing.color)} alt="" />
                  <b>{ITEMS[placing.type].name}</b>
                </div>
                <Swatches colors={ITEMS[placing.type].colors} value={placing.color} onPick={(color) => setPlacing({ ...placing, color })} />
                <div className="office-editor-row">
                  <button className="btn ghost sm" onClick={rotate}>
                    <RotateCw size={14} /> Girar
                  </button>
                  <button className="btn ghost sm" onClick={() => setPlacing(null)}>
                    <X size={14} /> Parar
                  </button>
                </div>
              </div>
            )}
            {pasting && (
              <div className="office-editor-card">
                <div className="office-editor-sel">
                  <b>Colando {pasting.length === 1 ? '1 móvel' : `${pasting.length} móveis`}</b>
                </div>
                <div className="office-editor-row">
                  <button className="btn ghost sm" onClick={() => setPasting(null)}>
                    <X size={14} /> Cancelar
                  </button>
                </div>
              </div>
            )}
            {byCat.map((c) => (
              <section key={c.id} className="office-editor-cat">
                <h4>{c.name}</h4>
                <div className="office-catalog">
                  {c.items.map(([type, d]) => (
                    <button
                      key={type}
                      className={cls('office-catalog-item', placing?.type === type && 'on')}
                      title={d.name}
                      onClick={() => {
                        setSel(EMPTY_SEL);
                        setPasting(null);
                        setPlacing(placing?.type === type ? null : { type, rot: 0, color: d.colors[0] });
                      }}
                    >
                      <img src={itemThumb(type, d.colors[0])} alt="" />
                      <span>{d.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </>
        )}

        {tab === 'salas' && (
          <>
            <button className="btn primary sm office-editor-add" onClick={addZone}>
              <Plus size={14} /> Nova sala
            </button>
            <div className="office-zone-list">
              {draft.zones.map((z) => (
                <button key={z.id} className={cls('office-zone-item', z.id === selZone && 'on')} onClick={() => setSelZone(z.id === selZone ? null : z.id)}>
                  <i style={{ background: z.color }} />
                  <span>{z.name}</span>
                  <small className="dim">
                    {ZONE_TYPES.find((t) => t.id === z.type)?.name} · {z.tiles.length ? `${z.tiles.length} quadr.` : 'vazia'}
                  </small>
                </button>
              ))}
            </div>
            {zone && (
              <div className="office-editor-card">
                <label className="office-editor-field">
                  <span>Nome</span>
                  <input className="input" value={zone.name} maxLength={40} onChange={(e) => updateZone({ ...zone, name: e.target.value })} />
                </label>
                <div className="office-editor-field">
                  <span>Tipo</span>
                  <div className="office-seg">
                    {ZONE_TYPES.map((t) => (
                      <button key={t.id} className={cls(zone.type === t.id && 'on')} title={t.hint} onClick={() => updateZone(setZoneType(zone, t.id, meId))}>
                        {t.name}
                      </button>
                    ))}
                  </div>
                  <small className="dim">{ZONE_TYPES.find((t) => t.id === zone.type)?.hint}</small>
                </div>
                <div className="office-editor-field">
                  <span>Cor</span>
                  <Swatches colors={ZONE_COLORS} value={zone.color} onPick={(color) => updateZone({ ...zone, color })} />
                </div>
                {zone.type !== 'open' && (
                  <label className="office-editor-field">
                    <span>Lotação (0 = sem limite)</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      max={500}
                      value={zone.capacity ?? 0}
                      onChange={(e) => updateZone({ ...zone, capacity: Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0))) })}
                    />
                  </label>
                )}
                {zone.type === 'private' && (
                  <small className="dim">
                    {zone.ownerId === meId ? 'O dono da sala é você.' : 'A sala tem dono.'} Quem pode entrar sem bater continua como estava.
                  </small>
                )}
                <div className="office-editor-row">
                  <button className={cls('btn ghost sm', !erase && 'on')} onClick={() => setErase(false)}>
                    <Paintbrush size={14} /> Pintar
                  </button>
                  <button className={cls('btn ghost sm', erase && 'on')} onClick={() => setErase(true)}>
                    <Eraser size={14} /> Tirar
                  </button>
                  <button
                    className="btn ghost sm danger"
                    onClick={() => {
                      change({ ...draft, zones: draft.zones.filter((x) => x.id !== zone.id) });
                      setSelZone(null);
                    }}
                  >
                    <Trash2 size={14} /> Apagar sala
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'mapa' && (
          <>
            <div className="office-editor-card">
              <Stepper label="Largura" value={draft.width} min={LIMITS.minWidth} max={LIMITS.maxWidth} onChange={(w) => resize(w, draft.depth)} />
              <Stepper label="Profundidade" value={draft.depth} min={LIMITS.minDepth} max={LIMITS.maxDepth} onChange={(d) => resize(draft.width, d)} />
              <div className="office-editor-field">
                <span>Piso</span>
                <div className="office-seg wrap">
                  {Object.entries(FLOORS).map(([id, f]) => (
                    <button key={id} className={cls(draft.floor === id && 'on')} onClick={() => change({ ...draft, floor: id as OfficeMap['floor'] })}>
                      <i style={{ background: f.a }} /> {f.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="office-editor-field">
                <span>Parede</span>
                <Swatches colors={WALLS} value={draft.wall} onPick={(wall) => change({ ...draft, wall })} />
              </div>
              <div className="office-editor-field">
                <span>Entrada</span>
                <button className={cls('btn ghost sm', pickSpawn && 'on')} onClick={() => setPickSpawn(!pickSpawn)}>
                  <DoorOpen size={14} /> {pickSpawn ? 'Clique no mapa…' : 'Mudar onde quem chega aparece'}
                </button>
              </div>
            </div>
            <div className="office-editor-card">
              <div className="office-editor-field">
                <span>Começar do zero</span>
                <div className="office-editor-row">
                  <button className="btn ghost sm" onClick={() => clear('items')} disabled={!draft.items.length}>
                    Tirar os móveis
                  </button>
                  <button className="btn ghost sm" onClick={() => clear('zones')} disabled={!draft.zones.length}>
                    Tirar as salas
                  </button>
                  <button className="btn ghost sm danger" onClick={() => clear('all')} disabled={!draft.items.length && !draft.zones.length}>
                    <Trash2 size={14} /> Limpar tudo
                  </button>
                </div>
                <small className="dim">O tamanho, o piso, a parede e a entrada ficam. Ctrl+Z desfaz.</small>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="office-editor-foot">
        {dirty && (
          <button className={cls('btn ghost sm', confirmDiscard && 'danger')} onClick={discard} disabled={saving} title="Larga o rascunho e volta ao escritório como está">
            <Trash2 size={14} /> {confirmDiscard ? 'Jogar fora o rascunho?' : 'Jogar fora'}
          </button>
        )}
        <button className="btn ghost sm" onClick={close} disabled={saving} title={dirty ? 'O rascunho fica guardado neste navegador' : undefined}>
          <X size={14} /> Fechar
        </button>
        <button className="btn primary sm" onClick={() => void apply()} disabled={!dirty || saving} title="Vale para todo mundo na hora">
          <Save size={14} /> {saving ? 'Aplicando…' : 'Aplicar'}
        </button>
      </div>
    </aside>
  );
}

function Swatches({ colors, value, onPick }: { colors: readonly string[]; value: string; onPick: (c: string) => void }) {
  return (
    <div className="office-swatches">
      {colors.map((c) => (
        <button key={c} className={cls(c.toLowerCase() === value.toLowerCase() && 'on')} style={{ background: c }} onClick={() => onPick(c)} aria-label={`Cor ${c}`} />
      ))}
    </div>
  );
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="office-editor-field office-stepper">
      <span>{label}</span>
      <div>
        <button className="icon-btn" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Diminuir ${label.toLowerCase()}`}>
          <Minus size={14} />
        </button>
        <input
          type="number"
          className="input office-stepper-input"
          key={value}
          defaultValue={value}
          min={min}
          max={max}
          aria-label={label}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={(e) => {
            const v = Math.round(Number(e.currentTarget.value));
            if (!Number.isFinite(v)) e.currentTarget.value = String(value);
            else if (Math.min(max, Math.max(min, v)) !== value) onChange(Math.min(max, Math.max(min, v)));
            else e.currentTarget.value = String(value);
          }}
        />
        <button className="icon-btn" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`Aumentar ${label.toLowerCase()}`}>
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
}
