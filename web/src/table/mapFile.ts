/** O mapa que o mestre escolhe: uma imagem comum ou um .dd2vtt (Dungeondraft e outros), que já traz grade, paredes, portas e luzes. */
import type { Door, Lamp } from './store';

/** Lado máximo do mapa enviado; maior que isso só pesa, sem ganho na tela. */
const MAX_SIDE = 4096;
const MAX_BYTES = 8 * 1024 * 1024;
/** Os limites do servidor (server/src/table.ts, op "walls"). */
const MAX_WALLS = 3000;
const MAX_DOORS = 300;
const MAX_LAMPS = 150;

export interface MapFile {
  blob: Blob;
  w: number;
  h: number;
  /** só no .dd2vtt */
  extra: { walls: number[]; doors: Door[]; lamps: Lamp[] } | null;
  /** o que ficou de fora, para avisar o mestre */
  note: string | null;
}

export function pickMapFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif,.dd2vtt,.df2vtt,.uvtt';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Encolhe e comprime a imagem até caber no envio. */
async function shrink(file: Blob): Promise<{ blob: Blob; width: number; height: number }> {
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Não foi possível abrir a imagem do mapa.');
  }
  const { width, height } = img;
  const k = Math.min(1, MAX_SIDE / Math.max(width, height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width * k));
  c.height = Math.max(1, Math.round(height * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  for (const quality of [0.88, 0.7, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', quality));
    if (blob && blob.size <= MAX_BYTES) return { blob, width, height };
  }
  throw new Error('O mapa ficou grande demais. Tente uma imagem menor.');
}

export async function readMapFile(file: File): Promise<MapFile> {
  if (/\.(dd2vtt|df2vtt|uvtt)$/i.test(file.name)) return readVtt(file);
  if (!file.type.startsWith('image/')) throw new Error('Escolha uma imagem ou um arquivo .dd2vtt.');
  if (file.size > 40 * 1024 * 1024) throw new Error('Imagem grande demais (máximo de 40 MB).');
  const { blob, width, height } = await shrink(file);
  const ratio = height / width;
  if (ratio > 50 || ratio < 0.02) throw new Error('Essa imagem é comprida demais para ser um mapa.');
  // Um palpite: 70 pixels por quadrado é o mais comum. O mestre acerta no controle.
  const guess = Math.max(10, Math.min(60, Math.round(width / 70)));
  const w = Math.max(ratio < 1 ? 4 / ratio : 4, Math.min(ratio > 1 ? 200 / ratio : 200, guess));
  return { blob, w, h: w * ratio, extra: null, note: null };
}

// --- .dd2vtt -----------------------------------------------------------------------

interface Point {
  x: number;
  y: number;
}
interface VttFile {
  resolution?: { map_origin?: Point; map_size?: Point };
  line_of_sight?: Point[][];
  objects_line_of_sight?: Point[][];
  portals?: { bounds?: Point[]; closed?: boolean }[];
  lights?: { position?: Point; range?: number; color?: string }[];
  image?: string;
}
const isPoint = (p: unknown): p is Point => !!p && Number.isFinite((p as Point).x) && Number.isFinite((p as Point).y);
const round = (v: number) => Math.round(v * 1000) / 1000;

/** As paredes, portas e luzes, em quadrados a partir do canto do mapa. */
export function readVttData(data: VttFile): { w: number; h: number; extra: NonNullable<MapFile['extra']>; note: string | null } {
  const size = data.resolution?.map_size;
  if (!isPoint(size)) throw new Error('Esse arquivo não diz o tamanho do mapa.');
  if (size.x < 4 || size.y < 4 || size.x > 200 || size.y > 200) throw new Error('O mapa precisa ter entre 4 e 200 quadrados de lado.');
  const o = isPoint(data.resolution?.map_origin) ? data.resolution.map_origin : { x: 0, y: 0 };
  const inside = (p: Point) => p.x >= o.x - 50 && p.y >= o.y - 50 && p.x <= o.x + size.x + 50 && p.y <= o.y + size.y + 50;

  let walls: number[] = [];
  const lines = [...(Array.isArray(data.line_of_sight) ? data.line_of_sight : []), ...(Array.isArray(data.objects_line_of_sight) ? data.objects_line_of_sight : [])];
  for (const line of lines) {
    if (!Array.isArray(line)) continue;
    let from: Point | null = null;
    for (const [i, p] of line.entries()) {
      if (!isPoint(p) || !inside(p)) {
        from = null;
        continue;
      }
      if (!from) from = p;
      // Curvas vêm em pedacinhos: junta os menores que um décimo de quadrado.
      else if (Math.hypot(p.x - from.x, p.y - from.y) >= 0.1 || i === line.length - 1) {
        walls.push(round(from.x - o.x), round(from.y - o.y), round(p.x - o.x), round(p.y - o.y));
        from = p;
      }
    }
  }
  let note: string | null = null;
  if (walls.length > MAX_WALLS * 4) {
    walls = [];
    note = 'Esse mapa tem paredes demais: ele entrou sem elas, e a névoa vai passar direto pelas paredes.';
  }

  const doors: Door[] = [];
  for (const p of Array.isArray(data.portals) ? data.portals : []) {
    const [a, b] = Array.isArray(p?.bounds) ? p.bounds : [];
    if (isPoint(a) && isPoint(b) && inside(a) && inside(b)) {
      doors.push({ x1: round(a.x - o.x), y1: round(a.y - o.y), x2: round(b.x - o.x), y2: round(b.y - o.y), open: p.closed === false });
    }
  }
  const lamps: Lamp[] = [];
  for (const l of Array.isArray(data.lights) ? data.lights : []) {
    if (!isPoint(l?.position) || !inside(l.position)) continue;
    // A cor vem como "aarrggbb".
    const hex = /^#?(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(l.color ?? '')?.[1] ?? 'ffc27a';
    const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
    lamps.push([round(l.position.x - o.x), round(l.position.y - o.y), round(Math.max(0.5, Math.min(40, Number(l.range) || 4))), rgb]);
  }
  return { w: size.x, h: size.y, extra: { walls, doors: doors.slice(0, MAX_DOORS), lamps: lamps.slice(0, MAX_LAMPS) }, note };
}

async function readVtt(file: File): Promise<MapFile> {
  if (file.size > 150 * 1024 * 1024) throw new Error('Arquivo grande demais (máximo de 150 MB).');
  let data: VttFile;
  try {
    data = JSON.parse(await file.text()) as VttFile;
  } catch {
    throw new Error('Não foi possível ler esse arquivo .dd2vtt.');
  }
  if (!data || typeof data.image !== 'string' || !data.image) throw new Error('Esse arquivo não tem a imagem do mapa.');
  const { w, h, extra, note } = readVttData(data);
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(data.image.replace(/^data:[^,]*,/, '')), (ch) => ch.charCodeAt(0));
  } catch {
    throw new Error('A imagem dentro desse arquivo está quebrada.');
  }
  return { blob: (await shrink(new Blob([bytes]))).blob, w, h, extra, note };
}
