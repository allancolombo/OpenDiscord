/**
 * O boneco do escritório virtual.
 *
 * Tudo passa pelo molde da skin: um PNG de 40 × 36 com a frente (x 0–19) e as costas (x 20–39) do
 * boneco, 1 pixel = 1 pixel do desenho. As opções (cabelo, cores, roupa) viram uma skin (paintSkin);
 * a skin que a pessoa envia entra direto. O mapa só desenha skins (AvatarSprite), então o boneco
 * montado e o enviado andam e sentam do mesmo jeito.
 *
 * O servidor guarda as opções e a skin (server/src/office.ts, tabela office_looks).
 */
import { shade } from './catalog';

export const SKIN_W = 40;
export const SKIN_H = 36;
/** cada lado do molde (frente, costas) */
export const CELL_W = 20;
/** linha do quadril: daí para baixo são as pernas, que andam separadas */
export const HIP_ROW = 26;
/** primeira linha dos sapatos */
export const SHOE_ROW = 33;
const OUT = '#1b1726';

export type HairStyle = 'curto' | 'comprido' | 'cacheado' | 'coque' | 'moicano' | 'careca';
export type Sleeves = 'curta' | 'longa';
export type Bottom = 'calca' | 'bermuda' | 'saia';

export interface AvatarLook {
  hair: HairStyle;
  hairColor: string;
  eyes: string;
  skin: string;
  sleeves: Sleeves;
  shirt: string;
  bottom: Bottom;
  bottomColor: string;
  shoes: string;
}

/** Como o servidor manda: as opções (null = sorteadas pelo id) e o endereço da skin enviada. */
export interface LookWire {
  look: AvatarLook | null;
  skin: string | null;
}

export const HAIR_STYLES: { id: HairStyle; name: string }[] = [
  { id: 'curto', name: 'Curto' },
  { id: 'comprido', name: 'Comprido' },
  { id: 'cacheado', name: 'Cacheado' },
  { id: 'coque', name: 'Coque' },
  { id: 'moicano', name: 'Moicano' },
  { id: 'careca', name: 'Careca' },
];
export const SLEEVES: { id: Sleeves; name: string }[] = [
  { id: 'curta', name: 'Manga curta' },
  { id: 'longa', name: 'Manga longa' },
];
export const BOTTOMS: { id: Bottom; name: string }[] = [
  { id: 'calca', name: 'Calça' },
  { id: 'bermuda', name: 'Bermuda' },
  { id: 'saia', name: 'Saia' },
];

/** Cores prontas de cada parte (a pessoa também escolhe qualquer outra). */
export const PALETTE = {
  hair: ['#1b1b1f', '#3a2418', '#6b3f22', '#a0522d', '#e0a43a', '#f0d58a', '#c9c2b8', '#e86aa5', '#4f7cff', '#2fbf71', '#7c5cff'],
  eyes: ['#3b2416', '#6b4226', '#b07a2a', '#3f8f4a', '#3a78c9', '#7d8a96', '#141219'],
  skin: ['#f6d7bd', '#f1c7a1', '#e9b892', '#d9a074', '#c68c5d', '#a8703f', '#8d5a3b', '#5e3a24'],
  clothes: ['#7c5cff', '#4f7cff', '#2b6cb0', '#10807c', '#2fbf71', '#f5b83d', '#e8873a', '#e85d75', '#c0392b', '#9b59b6', '#f2ede4', '#8a8f9c', '#3a3a44', '#2f3e5c', '#4b3a2f', '#1b1b1f'],
};

const HEX = /^#[0-9a-f]{6}$/i;

function hashOf(s: string) {
  let h = 0;
  for (let n = 0; n < s.length; n++) h = (h * 31 + s.charCodeAt(n)) >>> 0;
  return h;
}

/** O boneco de quem ainda não escolheu: sempre o mesmo para a mesma pessoa. A camisa usa a cor do perfil. */
export function defaultLook(userId: string, avatarColor?: string | null): AvatarLook {
  const h = hashOf(userId);
  const pick = <T,>(list: readonly T[], salt: number) => list[((h >>> salt) ^ (h % 97)) % list.length];
  return {
    hair: pick(['curto', 'curto', 'comprido', 'cacheado', 'coque', 'careca'] as const, 1),
    hairColor: pick(['#1b1b1f', '#3a2418', '#6b3f22', '#a0522d', '#e0a43a', '#c9c2b8'], 3),
    eyes: pick(['#3b2416', '#6b4226', '#3f8f4a', '#3a78c9', '#141219'], 5),
    skin: pick(PALETTE.skin, 7),
    sleeves: pick(['curta', 'longa'] as const, 9),
    shirt: avatarColor && HEX.test(avatarColor) ? avatarColor : pick(['#7c5cff', '#2b6cb0', '#e85d75', '#2fbf71', '#e8873a', '#10807c'], 0),
    bottom: pick(['calca', 'calca', 'calca', 'bermuda', 'saia'] as const, 11),
    bottomColor: pick(['#2f3e5c', '#3a3a44', '#4b3a2f', '#1f2a3a', '#8a8f9c'], 13),
    shoes: pick(['#2a2633', '#4b3a2f', '#f2ede4', '#c0392b'], 15),
  };
}

/** Um sorteio qualquer (botão "Sortear"). */
export function randomLook(base: AvatarLook): AvatarLook {
  const any = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];
  return {
    ...base,
    hair: any(HAIR_STYLES).id,
    hairColor: any(PALETTE.hair),
    eyes: any(PALETTE.eyes),
    sleeves: any(SLEEVES).id,
    shirt: any(PALETTE.clothes),
    bottom: any(BOTTOMS).id,
    bottomColor: any(PALETTE.clothes),
    shoes: any(PALETTE.clothes),
  };
}

function makeCanvas(w: number, h: number) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

// --- Opções → skin -------------------------------------------------------------------

/** Pinta um retângulo do boneco: x de -10 a 9 (0 é o meio), y a partir do quadril (negativo é para cima). */
type Paint = (x: number, y: number, w: number, h: number, color: string) => void;

/** Monta a skin (o molde de 40 × 36) a partir das opções. */
export function paintSkin(look: AvatarLook): HTMLCanvasElement {
  const cv = makeCanvas(SKIN_W, SKIN_H);
  const c = cv.getContext('2d')!;
  for (const back of [false, true]) {
    const ox = back ? CELL_W : 0;
    const R: Paint = (x, y, w, h, color) => {
      c.fillStyle = color;
      c.fillRect(ox + x + CELL_W / 2, y + HIP_ROW, w, h);
    };
    paintFigure(R, look, back);
  }
  return cv;
}

function paintFigure(R: Paint, l: AvatarLook, back: boolean) {
  const skinDark = shade(l.skin, 0.88);
  const bc = l.bottomColor;
  // Pernas (y 0 a 6) e sapatos (y 7 e 8).
  if (l.bottom === 'calca') {
    R(-4, 0, 3, 7, bc);
    R(1, 0, 3, 7, bc);
  } else {
    R(-4, 0, 3, 7, l.skin);
    R(1, 0, 3, 7, skinDark);
    if (l.bottom === 'bermuda') {
      R(-4, 0, 3, 4, bc);
      R(1, 0, 3, 4, bc);
    } else {
      R(-5, 0, 10, 2, bc);
      R(-6, 2, 12, 2, bc);
    }
  }
  R(-4, 7, 3, 2, l.shoes);
  R(1, 7, 3, 2, l.shoes);
  // Tronco, com o lado da direita na sombra.
  const dark = shade(l.shirt, 0.78);
  R(-5, -10, 10, 10, l.shirt);
  R(3, -10, 2, 10, dark);
  // Braços.
  if (l.sleeves === 'longa') {
    R(-7, -9, 2, 5, l.shirt);
    R(-7, -4, 2, 3, l.skin);
    R(5, -9, 2, 5, dark);
    R(5, -4, 2, 3, skinDark);
  } else {
    R(-7, -9, 2, 2, l.shirt);
    R(-7, -7, 2, 6, l.skin);
    R(5, -9, 2, 2, dark);
    R(5, -7, 2, 6, skinDark);
  }
  // Cabeça. De frente ele olha para a direita: olhos e boca desse lado.
  R(-5, -21, 10, 11, l.skin);
  if (!back) {
    R(-5, -21, 2, 11, skinDark);
    const lid = shade(l.eyes, 0.55);
    R(0, -15, 1, 1, l.eyes);
    R(0, -14, 1, 1, lid);
    R(3, -15, 1, 1, l.eyes);
    R(3, -14, 1, 1, lid);
    R(1, -12, 2, 1, shade(l.skin, 0.7));
  }
  paintHair(R, l.hair, l.hairColor, back);
}

function paintHair(R: Paint, style: HairStyle, hc: string, back: boolean) {
  switch (style) {
    case 'curto':
      if (back) R(-5, -22, 10, 9, hc);
      else {
        R(-5, -22, 10, 4, hc);
        R(-5, -18, 2, 4, hc);
      }
      break;
    case 'comprido':
      if (back) {
        R(-6, -22, 12, 13, hc);
        R(-5, -9, 10, 1, hc);
      } else {
        R(-5, -22, 10, 4, hc);
        R(-6, -21, 1, 12, hc);
        R(-5, -18, 3, 10, hc);
        R(4, -19, 1, 3, hc);
      }
      break;
    case 'cacheado':
      if (back) {
        R(-5, -25, 10, 1, hc);
        R(-6, -24, 12, 1, hc);
        R(-7, -23, 14, 9, hc);
        R(-6, -14, 12, 2, hc);
        R(-5, -12, 10, 1, hc);
      } else {
        R(-5, -25, 8, 1, hc);
        R(-6, -24, 11, 1, hc);
        R(-7, -23, 13, 3, hc);
        R(-7, -20, 5, 7, hc);
        R(-6, -13, 4, 2, hc);
        R(4, -20, 2, 2, hc);
      }
      break;
    case 'coque':
      if (back) {
        R(-5, -22, 10, 8, hc);
        R(-2, -25, 4, 3, hc);
      } else {
        R(-5, -22, 10, 3, hc);
        R(-5, -19, 2, 3, hc);
        R(-6, -25, 4, 3, hc);
      }
      break;
    case 'moicano':
      if (back) R(-1, -25, 2, 12, hc);
      else {
        R(-4, -25, 6, 1, hc);
        R(-5, -24, 9, 3, hc);
      }
      break;
    case 'careca':
      break;
  }
}

// --- Skin → quadros do mapa ----------------------------------------------------------

/** stand: parado; stepL/stepR: andando, com a perna da esquerda (ou da direita) no ar; sitN: sentado, pernas de N pixels. */
export type Pose = 'stand' | 'stepL' | 'stepR' | `sit${number}`;

/**
 * Os quadros de um boneco, montados da skin e guardados: cada um tem 1 pixel de margem em volta do
 * lado do molde (para o contorno), e o meio do boneco fica entre as colunas 10 e 11.
 */
export class AvatarSprite {
  private frames = new Map<string, HTMLCanvasElement>();
  constructor(private skin: CanvasImageSource) {}

  setSkin(skin: CanvasImageSource) {
    this.skin = skin;
    this.frames.clear();
  }

  frame(back: boolean, flip: boolean, pose: Pose): HTMLCanvasElement {
    const key = `${back ? 'b' : 'f'}${flip ? 'w' : 'e'}${pose}`;
    let fr = this.frames.get(key);
    if (!fr) {
      fr = this.build(back, flip, pose);
      this.frames.set(key, fr);
    }
    return fr;
  }

  private build(back: boolean, flip: boolean, pose: Pose): HTMLCanvasElement {
    const sx = back ? CELL_W : 0;
    const legRows = SKIN_H - HIP_ROW;
    const shoeRows = SKIN_H - SHOE_ROW;
    const sit = pose.startsWith('sit') ? Math.max(1, Number(pose.slice(3)) || 1) : 0;
    const h = sit ? HIP_ROW + sit + shoeRows : SKIN_H;
    const w = CELL_W + 2;
    const body = makeCanvas(w, h + 2);
    const c = body.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    const skin = this.skin;
    // Pernas primeiro: quando uma sobe, a ponta de cima fica atrás do tronco.
    if (sit) {
      const pants = SHOE_ROW - HIP_ROW;
      const n = Math.min(sit, pants);
      c.drawImage(skin, sx, HIP_ROW, CELL_W, n, 1, 1 + HIP_ROW, CELL_W, n);
      for (let k = n; k < sit; k++) c.drawImage(skin, sx, SHOE_ROW - 1, CELL_W, 1, 1, 1 + HIP_ROW + k, CELL_W, 1);
      c.drawImage(skin, sx, SHOE_ROW, CELL_W, shoeRows, 1, 1 + HIP_ROW + sit, CELL_W, shoeRows);
    } else {
      const half = CELL_W / 2;
      for (const side of [0, 1]) {
        const up = (pose === 'stepL' && side === 0) || (pose === 'stepR' && side === 1) ? 1 : 0;
        c.drawImage(skin, sx + side * half, HIP_ROW, half, legRows, 1 + side * half, 1 + HIP_ROW - up, half, legRows);
      }
    }
    c.drawImage(skin, sx, 0, CELL_W, HIP_ROW, 1, 1, CELL_W, HIP_ROW);
    let fig = body;
    if (flip) {
      fig = makeCanvas(w, body.height);
      const f = fig.getContext('2d')!;
      f.translate(w, 0);
      f.scale(-1, 1);
      f.drawImage(body, 0, 0);
    }
    // Contorno: a silhueta em escuro, 1 pixel para cada lado (e nas diagonais).
    const sil = makeCanvas(w, fig.height);
    const s = sil.getContext('2d')!;
    s.drawImage(fig, 0, 0);
    s.globalCompositeOperation = 'source-in';
    s.fillStyle = OUT;
    s.fillRect(0, 0, w, fig.height);
    const out = makeCanvas(w, fig.height);
    const o = out.getContext('2d')!;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) o.drawImage(sil, dx, dy);
    o.drawImage(fig, 0, 0);
    return out;
  }
}

// --- Bonecos de cada pessoa (com a skin enviada carregando à parte) ---------------------

const skins = new Map<string, Promise<HTMLCanvasElement>>();

/** Baixa a skin enviada por alguém (/api/media/…) e põe no tamanho do molde. */
export function loadSkin(url: string): Promise<HTMLCanvasElement> {
  let p = skins.get(url);
  if (!p) {
    p = new Promise<HTMLCanvasElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const cv = makeCanvas(SKIN_W, SKIN_H);
        cv.getContext('2d')!.drawImage(img, 0, 0, SKIN_W, SKIN_H);
        resolve(cv);
      };
      img.onerror = () => reject(new Error('Não foi possível carregar a skin.'));
      img.src = url;
    });
    skins.set(url, p);
    p.catch(() => skins.delete(url));
  }
  return p;
}

const sprites = new Map<string, AvatarSprite>();
const changed = new Set<() => void>();

/** Uma skin enviada terminou de carregar (o mapa desenha de novo). */
export function onSpritesChanged(fn: () => void) {
  changed.add(fn);
  return () => {
    changed.delete(fn);
  };
}

/** O boneco de alguém: a skin enviada (enquanto ela carrega, o montado pelas opções) ou o montado. */
export function spriteFor(userId: string, wire: LookWire | undefined, avatarColor?: string | null): AvatarSprite {
  const look = wire?.look ?? defaultLook(userId, avatarColor);
  const key = wire?.skin ? `skin:${wire.skin}` : `look:${JSON.stringify(look)}`;
  let sp = sprites.get(key);
  if (!sp) {
    if (sprites.size > 400) sprites.clear();
    const sprite = new AvatarSprite(paintSkin(look));
    sprites.set(key, sprite);
    if (wire?.skin) {
      loadSkin(wire.skin)
        .then((cv) => {
          sprite.setSkin(cv);
          for (const fn of changed) fn();
        })
        .catch(() => {});
    }
    sp = sprite;
  }
  return sp;
}

// --- Enviar e baixar a skin ---------------------------------------------------------------

/**
 * Lê o PNG que a pessoa enviou: 40 × 36 ou um múltiplo exato (400 × 360, por exemplo). Volta no
 * tamanho do molde, cada pixel totalmente opaco ou totalmente transparente.
 */
export async function readSkinFile(file: Blob): Promise<HTMLCanvasElement> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error('Não deu para abrir essa imagem. Envie a skin em PNG.');
  }
  const f = bmp.width / SKIN_W;
  if (!Number.isInteger(f) || f < 1 || f > 32 || bmp.height !== SKIN_H * f) {
    const { width, height } = bmp;
    bmp.close();
    throw new Error(
      `A skin precisa ter ${SKIN_W} × ${SKIN_H} pixels, ou um múltiplo exato (como ${SKIN_W * 10} × ${SKIN_H * 10}). Essa tem ${width} × ${height}.`,
    );
  }
  const big = makeCanvas(bmp.width, bmp.height);
  const bc = big.getContext('2d', { willReadFrequently: true })!;
  bc.drawImage(bmp, 0, 0);
  bmp.close();
  const src = bc.getImageData(0, 0, big.width, big.height).data;
  const out = makeCanvas(SKIN_W, SKIN_H);
  const oc = out.getContext('2d')!;
  const img = oc.createImageData(SKIN_W, SKIN_H);
  let solid = 0;
  const mid = Math.floor(f / 2);
  for (let y = 0; y < SKIN_H; y++) {
    for (let x = 0; x < SKIN_W; x++) {
      const si = ((y * f + mid) * big.width + (x * f + mid)) * 4;
      const di = (y * SKIN_W + x) * 4;
      if (src[si + 3] >= 128) {
        img.data[di] = src[si];
        img.data[di + 1] = src[si + 1];
        img.data[di + 2] = src[si + 2];
        img.data[di + 3] = 255;
        solid++;
      }
    }
  }
  if (!solid) throw new Error('Essa skin está vazia (toda transparente).');
  oc.putImageData(img, 0, 0);
  return out;
}

export function skinBlob(cv: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Não foi possível gerar o PNG da skin.'))), 'image/png'),
  );
}

/** O molde ampliado, com as linhas que separam cada parte e os nomes delas (tela "Skin"). */
export function drawSkinGuide(cv: HTMLCanvasElement, skin: CanvasImageSource, scale: number) {
  const left = 64;
  const top = 20;
  const w = SKIN_W * scale;
  const h = SKIN_H * scale;
  cv.width = left + w;
  cv.height = top + h;
  const c = cv.getContext('2d')!;
  const text = getComputedStyle(cv).color || '#c9ccd6';
  c.clearRect(0, 0, cv.width, cv.height);
  // Xadrez = transparente.
  for (let y = 0; y < SKIN_H; y++) {
    for (let x = 0; x < SKIN_W; x++) {
      c.fillStyle = (x + y) % 2 ? 'rgba(127,127,140,0.22)' : 'rgba(127,127,140,0.12)';
      c.fillRect(left + x * scale, top + y * scale, scale, scale);
    }
  }
  c.imageSmoothingEnabled = false;
  c.drawImage(skin, left, top, w, h);
  // Partes do corpo.
  c.strokeStyle = 'rgba(16,180,175,0.9)';
  c.lineWidth = 1;
  c.setLineDash([4, 3]);
  for (const row of [4, 16, HIP_ROW, SHOE_ROW]) {
    c.beginPath();
    c.moveTo(left, top + row * scale + 0.5);
    c.lineTo(left + w, top + row * scale + 0.5);
    c.stroke();
  }
  for (const col of [CELL_W / 2, CELL_W + CELL_W / 2]) {
    c.beginPath();
    c.moveTo(left + col * scale + 0.5, top + HIP_ROW * scale);
    c.lineTo(left + col * scale + 0.5, top + h);
    c.stroke();
  }
  c.setLineDash([]);
  c.strokeStyle = 'rgba(245,184,61,0.95)';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(left + CELL_W * scale, top);
  c.lineTo(left + CELL_W * scale, top + h);
  c.stroke();
  c.strokeRect(left + 1, top + 1, w - 2, h - 2);
  // Nomes.
  c.fillStyle = text;
  c.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
  c.textBaseline = 'middle';
  c.textAlign = 'center';
  c.fillText('FRENTE', left + (CELL_W * scale) / 2, top / 2);
  c.fillText('COSTAS', left + CELL_W * scale + (CELL_W * scale) / 2, top / 2);
  c.textAlign = 'right';
  const parts: [string, number, number][] = [
    ['extra', 0, 4],
    ['cabeça', 4, 16],
    ['tronco', 16, HIP_ROW],
    ['pernas', HIP_ROW, SHOE_ROW],
    ['sapatos', SHOE_ROW, SKIN_H],
  ];
  for (const [name, a, b] of parts) c.fillText(name, left - 8, top + ((a + b) / 2) * scale);
}

/** Texto para a pessoa colar no Claude junto com a skin. */
export const SKIN_PROMPT = `Quero personalizar a skin do meu boneco no escritório virtual do Concord. Vou te mandar o PNG da skin: edite a imagem do jeito que eu pedir e me devolva um PNG novo, seguindo estas regras.

Formato
- O PNG tem ${SKIN_W} × ${SKIN_H} pixels e cada pixel é um pixel do boneco. Devolva exatamente nesse tamanho (ou num múltiplo exato, como ${SKIN_W * 10} × ${SKIN_H * 10}, sem suavizar).
- Pixel transparente é vazio. Use só pixels totalmente opacos ou totalmente transparentes: nada de anti-aliasing, degradê na borda ou sombra suave.
- Não desenhe contorno em volta da figura: o jogo põe uma borda escura sozinho.

Molde (x da esquerda para a direita, y de cima para baixo, contando do 0)
- Frente: x de 0 a 19. O boneco olha para a direita da imagem; quando ele anda para o outro lado, o jogo espelha.
- Costas: x de 20 a 39. O mesmo boneco visto de trás, sem rosto.
- Nos dois lados, de cima para baixo:
  - y 0 a 3: espaço livre para chapéu, laço ou cabelo alto.
  - y 4 a 15: cabeça. Na frente, os olhos ficam em y 11 e 12 (x 10 e 13) e a boca em y 14.
  - y 16 a 25: tronco e braços.
  - y 26 a 32: pernas. y 33 e 34: sapatos. y 35: livre.
- As pernas andam separadas: a metade esquerda de cada lado (x 0 a 9 e x 20 a 29) é uma perna e a metade direita (x 10 a 19 e x 30 a 39) é a outra. Andando, o jogo levanta uma metade de cada vez em 1 pixel; sentado, ele encurta as pernas tirando as últimas linhas da calça.
- Dá para desenhar fora do corpo de hoje (cabelo comprido, chapéu, capa, asas), desde que fique dentro do lado certo do molde.

Quando terminar, me mande o PNG pronto para eu enviar em "Meu boneco" > "Skin" > "Enviar skin".`;
