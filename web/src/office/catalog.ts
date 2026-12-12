/**
 * Catálogo do escritório virtual: móveis (como cada um é desenhado), pisos, cores e as opções da
 * criação. O servidor (server/src/office.ts) guarda só o tamanho de cada móvel, para conferir o mapa.
 *
 * Cada móvel é montado com caixas num retângulo local: u ao longo da largura (w), v da profundidade
 * (d), z para cima em pixels. O motor (engine.ts) gira, projeta e desenha.
 */

export type Face = '+u' | '+v' | '-u' | '-v';
export interface BoxOpts {
  top?: string;
  left?: string;
  right?: string;
  /** null: sem contorno */
  stroke?: string | null;
  /** a face que recebe faceColor (a tela de um monitor, a frente de uma estante) */
  face?: Face;
  faceColor?: string;
}
export type BoxFn = (u0: number, v0: number, wu: number, wv: number, z0: number, h: number, color: string, o?: BoxOpts) => void;
export type FoliageFn = (u: number, v: number, z: number, tall: boolean) => void;
/** Lugar para sentar: quadradinho (tu, tv), altura do assento e para onde a pessoa olha. */
export type SeatFn = (tu: number, tv: number, z: number, dir: Face) => void;

export interface ItemDef {
  name: string;
  cat: 'paredes' | 'escritorio' | 'reuniao' | 'cafe' | 'deco' | 'diversao';
  /** largura e profundidade em quadradinhos (antes de girar) */
  w: number;
  d: number;
  /** dá para pisar (cadeiras, sofás) */
  walk?: boolean;
  /** desenhado no chão, por baixo de tudo (tapete) */
  decal?: boolean;
  /** dá para colocar em fila, arrastando (divisórias): a fila segue a direção do arraste */
  line?: boolean;
  colors: string[];
  build: (B: BoxFn, color: string, F: FoliageFn, seat: SeatFn) => void;
}

/** Multiplica o brilho de uma cor (#rrggbb). */
export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

const GLASS = { left: 'rgba(170,215,235,0.45)', right: 'rgba(140,195,220,0.45)', top: 'rgba(205,236,250,0.7)', stroke: 'rgba(27,23,38,0.35)' };

export const ITEMS: Record<string, ItemDef> = {
  // Divisórias: meia parede no meio do quadradinho, ao longo da largura. Encostadas, viram uma parede só.
  divisoria: {
    name: 'Divisória', cat: 'paredes', w: 1, d: 1, line: true, colors: ['#e8ebf0', '#9aa4b4', '#d4a06a', '#528db3', '#6b8f71', '#3a3f4b'],
    build: (B, c) => {
      B(0, 0.4, 1, 0.2, 0, 30, c);
    },
  },
  divisoriaVidro: {
    name: 'Divisória de vidro', cat: 'paredes', w: 1, d: 1, line: true, colors: ['#9aa4b4', '#3a3f4b', '#e8ebf0', '#d4a06a'],
    build: (B, c) => {
      B(0, 0.42, 1, 0.16, 0, 4, c);
      B(0.02, 0.46, 0.96, 0.08, 4, 24, '#bfe3f2', GLASS);
      B(0, 0.42, 1, 0.16, 28, 2, c);
    },
  },
  divisoriaCanto: {
    name: 'Canto da divisória', cat: 'paredes', w: 1, d: 1, colors: ['#e8ebf0', '#9aa4b4', '#d4a06a', '#528db3', '#6b8f71', '#3a3f4b'],
    build: (B, c) => {
      B(0, 0.4, 0.6, 0.2, 0, 30, c);
      B(0.4, 0.6, 0.2, 0.4, 0, 30, c);
    },
  },
  divisoriaPorta: {
    name: 'Porta da divisória', cat: 'paredes', w: 1, d: 1, walk: true, colors: ['#e8ebf0', '#9aa4b4', '#d4a06a', '#528db3', '#6b8f71', '#3a3f4b'],
    build: (B, c) => {
      B(0, 0.4, 0.12, 0.2, 0, 30, c);
      B(0.88, 0.4, 0.12, 0.2, 0, 30, c);
      B(0.12, 0.4, 0.76, 0.2, 25, 5, c);
    },
  },
  mesa: {
    name: 'Mesa de trabalho', cat: 'escritorio', w: 2, d: 1, colors: ['#e8ebf0', '#d4a06a', '#3a3f4b'],
    build: (B, c) => {
      B(0.05, 0.1, 0.12, 0.8, 0, 12, '#9aa4b4');
      B(1.83, 0.1, 0.12, 0.8, 0, 12, '#9aa4b4');
      B(0.02, 0.08, 1.96, 0.86, 12, 3, c);
      for (const k of [0, 1]) {
        B(k + 0.45, 0.28, 0.1, 0.1, 15, 4, '#2b2f3a');
        B(k + 0.18, 0.22, 0.64, 0.1, 19, 12, '#2b2f3a', { face: '+v', faceColor: k ? '#7aa7ff' : '#5fd6d2' });
        B(k + 0.28, 0.58, 0.44, 0.16, 15, 1, '#cfd5de');
      }
    },
  },
  cadeira: {
    name: 'Cadeira', cat: 'escritorio', w: 1, d: 1, walk: true, colors: ['#10807c', '#4b5a78', '#e85d75', '#e8873a'],
    build: (B, c, _F, seat) => {
      B(0.44, 0.44, 0.12, 0.12, 0, 8, '#4b5160');
      B(0.2, 0.2, 0.6, 0.6, 8, 3, c);
      B(0.2, 0.78, 0.6, 0.1, 11, 12, c);
      seat(0, 0, 11, '-v');
    },
  },
  estante: {
    name: 'Estante', cat: 'escritorio', w: 1, d: 1, colors: ['#8a5a3b', '#e8ebf0', '#3a3f4b'],
    build: (B, c) => {
      B(0.08, 0.1, 0.84, 0.78, 0, 36, c, { face: '+v', faceColor: shade(c, 0.5) });
      const books: [number, number, number, number, string][] = [
        [0.14, 0.2, 4, 9, '#2fbf71'], [0.38, 0.18, 4, 8, '#7c5cff'], [0.6, 0.24, 4, 9, '#e85d75'],
        [0.14, 0.3, 15, 8, '#10b4af'], [0.5, 0.16, 15, 9, '#f5b83d'], [0.7, 0.14, 15, 7, '#4f7cff'],
        [0.14, 0.22, 26, 8, '#f5b83d'], [0.4, 0.3, 26, 8, '#e85d75'],
      ];
      for (const [u, w, z, h, col] of books) B(u, 0.88, w, 0.06, z, h, col);
    },
  },
  lousa: {
    name: 'Quadro branco', cat: 'escritorio', w: 2, d: 1, colors: ['#cfd6e0', '#3a3f4b', '#2f4f3a'],
    build: (B, c) => {
      B(0.15, 0.42, 0.08, 0.1, 0, 14, '#6b7686');
      B(1.77, 0.42, 0.08, 0.1, 0, 14, '#6b7686');
      B(0.08, 0.44, 1.84, 0.08, 14, 22, c, { face: '+v', faceColor: c === '#2f4f3a' ? '#3d6b4c' : '#f7f9fc' });
    },
  },
  bebedouro: {
    name: 'Bebedouro', cat: 'escritorio', w: 1, d: 1, colors: ['#dfe6ee', '#3a3f4b'],
    build: (B, c) => {
      B(0.28, 0.28, 0.44, 0.44, 0, 16, c);
      B(0.33, 0.33, 0.34, 0.34, 16, 10, '#9fd3f0', { left: '#86c3e6', right: '#6fb2da', top: '#c4e7f8' });
    },
  },
  mesaReuniao: {
    name: 'Mesa de reunião', cat: 'reuniao', w: 3, d: 2, colors: ['#d4a06a', '#e8ebf0', '#3a3f4b'],
    build: (B, c) => {
      for (const [u, v] of [[0.15, 0.15], [2.7, 0.15], [0.15, 1.7], [2.7, 1.7]]) B(u, v, 0.15, 0.15, 0, 11, '#6b4a33');
      B(0.05, 0.08, 2.9, 1.84, 11, 3, c);
    },
  },
  poltrona: {
    name: 'Poltrona', cat: 'reuniao', w: 1, d: 1, walk: true, colors: ['#7c5cff', '#e8873a', '#2fbf71', '#8a5a3b', '#10807c'],
    build: (B, c, _F, seat) => {
      B(0.12, 0.12, 0.76, 0.76, 0, 8, c);
      B(0.12, 0.7, 0.76, 0.18, 8, 13, c);
      B(0.12, 0.12, 0.14, 0.58, 8, 5, c);
      B(0.74, 0.12, 0.14, 0.58, 8, 5, c);
      seat(0, 0, 8, '-v');
    },
  },
  tv: {
    name: 'TV no pedestal', cat: 'reuniao', w: 2, d: 1, colors: ['#20232b', '#e8ebf0'],
    build: (B, c) => {
      B(0.6, 0.3, 0.8, 0.4, 0, 2, '#3a3f4b');
      B(0.9, 0.4, 0.2, 0.2, 2, 9, '#3a3f4b');
      B(0.05, 0.46, 1.9, 0.08, 11, 22, c, { face: '+v', faceColor: '#1f6f86' });
    },
  },
  sofa: {
    name: 'Sofá', cat: 'cafe', w: 3, d: 1, walk: true, colors: ['#e8873a', '#7c5cff', '#10807c', '#c0392b'],
    build: (B, c, _F, seat) => {
      B(0.05, 0.05, 2.9, 0.9, 0, 7, c);
      B(0.05, 0.67, 2.9, 0.28, 7, 10, c);
      B(0.05, 0.05, 0.25, 0.62, 7, 5, c);
      B(2.7, 0.05, 0.25, 0.62, 7, 5, c);
      for (const u of [0, 1, 2]) seat(u, 0, 7, '-v');
    },
  },
  mesinha: {
    name: 'Mesa de centro', cat: 'cafe', w: 1, d: 1, colors: ['#d4a06a', '#e8ebf0', '#e85d75'],
    build: (B, c) => {
      B(0.42, 0.42, 0.16, 0.16, 0, 8, '#6b4a33');
      B(0.12, 0.12, 0.76, 0.76, 8, 2, c);
    },
  },
  banquinho: {
    name: 'Banquinho', cat: 'cafe', w: 1, d: 1, walk: true, colors: ['#e85d75', '#10b4af', '#f5b83d'],
    build: (B, c, _F, seat) => {
      B(0.44, 0.44, 0.12, 0.12, 0, 8, '#4b5160');
      B(0.25, 0.25, 0.5, 0.5, 8, 3, c);
      seat(0, 0, 11, '-v');
    },
  },
  balcao: {
    name: 'Balcão', cat: 'cafe', w: 3, d: 1, colors: ['#b77b4a', '#10807c', '#3a3f4b'],
    build: (B, c) => {
      B(0.1, 0.1, 2.8, 0.8, 0, 15, c);
      B(0.02, 0.02, 2.96, 0.96, 15, 2, '#efe6d6');
    },
  },
  cafeteira: {
    name: 'Máquina de café', cat: 'cafe', w: 1, d: 1, colors: ['#c0392b', '#3a3f4b', '#e8ebf0'],
    build: (B, c) => {
      B(0.1, 0.1, 0.8, 0.8, 0, 15, '#b77b4a');
      B(0.02, 0.02, 0.96, 0.96, 15, 2, '#efe6d6');
      B(0.22, 0.22, 0.56, 0.5, 17, 13, c, { face: '+v', faceColor: '#2b2f3a' });
      B(0.62, 0.8, 0.14, 0.12, 17, 4, '#ffffff');
    },
  },
  planta: {
    name: 'Planta', cat: 'deco', w: 1, d: 1, colors: ['#c8693a', '#e8ebf0', '#3a3f4b'],
    build: (B, c, F) => {
      B(0.3, 0.3, 0.4, 0.4, 0, 9, c);
      F(0.5, 0.5, 16, false);
    },
  },
  plantaGrande: {
    name: 'Planta grande', cat: 'deco', w: 1, d: 1, colors: ['#c8693a', '#e8ebf0', '#3a3f4b'],
    build: (B, c, F) => {
      B(0.3, 0.3, 0.4, 0.4, 0, 9, c);
      B(0.46, 0.46, 0.08, 0.08, 9, 10, '#5a3d22');
      F(0.5, 0.5, 26, true);
    },
  },
  tapete: {
    name: 'Tapete', cat: 'deco', w: 2, d: 2, decal: true, colors: ['#10b4af', '#e85d75', '#7c5cff', '#f5b83d'],
    build: (B, c) => {
      B(0.06, 0.06, 1.88, 1.88, 0, 0, shade(c, 0.7));
      B(0.26, 0.26, 1.48, 1.48, 0, 0, c, { stroke: null });
      B(0.76, 0.76, 0.48, 0.48, 0, 0, '#f7f1e3', { stroke: null });
    },
  },
  luminaria: {
    name: 'Luminária', cat: 'deco', w: 1, d: 1, colors: ['#f5e27a', '#e85d75', '#e8ebf0'],
    build: (B, c) => {
      B(0.3, 0.3, 0.4, 0.4, 0, 2, '#6b7686');
      B(0.44, 0.44, 0.12, 0.12, 2, 28, '#8a93a3');
      B(0.26, 0.26, 0.48, 0.48, 30, 8, c, { top: '#fff6c2' });
    },
  },
  fliperama: {
    name: 'Fliperama', cat: 'diversao', w: 1, d: 1, colors: ['#5a3f7a', '#c0392b', '#2b6cb0'],
    build: (B, c) => {
      B(0.15, 0.15, 0.7, 0.7, 0, 30, c);
      B(0.15, 0.15, 0.7, 0.7, 30, 4, '#e85d75');
      B(0.2, 0.85, 0.6, 0.14, 11, 2, '#2b2f3a');
      B(0.25, 0.85, 0.5, 0.03, 14, 11, '#111111', { face: '+v', faceColor: '#7cf2c8' });
    },
  },
  jukebox: {
    name: 'Jukebox', cat: 'diversao', w: 1, d: 1, colors: ['#c0392b', '#7c5cff', '#2b6cb0'],
    build: (B, c) => {
      B(0.15, 0.2, 0.7, 0.6, 0, 24, c);
      B(0.15, 0.2, 0.7, 0.6, 24, 5, '#f5b83d');
      B(0.25, 0.8, 0.5, 0.03, 5, 16, '#111111', { face: '+v', faceColor: '#ff9fb2' });
    },
  },
  sinuca: {
    name: 'Mesa de sinuca', cat: 'diversao', w: 2, d: 1, colors: ['#6b4a33', '#3a3f4b'],
    build: (B, c) => {
      for (const [u, v] of [[0.2, 0.25], [1.68, 0.25], [0.2, 0.63], [1.68, 0.63]]) B(u, v, 0.12, 0.12, 0, 5, '#4a3020');
      B(0.08, 0.12, 1.84, 0.76, 5, 6, c, { top: '#2f8f5a' });
    },
  },
};

export const FLOORS: Record<string, { name: string; a: string; b: string; plank?: boolean }> = {
  creme: { name: 'Ladrilho creme', a: '#dccdac', b: '#d3c3a1' },
  madeira: { name: 'Madeira', a: '#c08f5e', b: '#b5844f', plank: true },
  cinza: { name: 'Carpete cinza', a: '#aab0bc', b: '#a1a7b3' },
  noite: { name: 'Noite', a: '#433c5a', b: '#3b3550' },
};

/** Modelos de mapa da criação (o servidor monta o mapa: server/src/office.ts). */
export const OFFICE_TEMPLATES = [
  { id: 'escritorio', name: 'Escritório', desc: 'Mesas, salas de reunião, café e uma sala privada.', floor: '#dccdac', rug: '#666abb', wallL: '#3f7396', wallR: '#528db3', desk: '#e8ebf0' },
  { id: 'escola', name: 'Sala de aula', desc: 'Lousa, carteiras, sala dos professores e pátio.', floor: '#c08f5e', rug: '#5aa469', wallL: '#a35f4a', wallR: '#bd7a5e', desk: '#d4a06a' },
  { id: 'lounge', name: 'Lounge', desc: 'Palco, sofás, fliperamas e um camarim.', floor: '#433c5a', rug: '#d96b8f', wallL: '#4a3570', wallR: '#5e4690', desk: '#e8873a' },
] as const;

export const OFFICE_SIZES = [
  { id: 'p', name: 'Pequeno', dims: '14 × 12', cap: 'até 25 pessoas' },
  { id: 'm', name: 'Médio', dims: '20 × 16', cap: 'até 60 pessoas' },
  { id: 'g', name: 'Grande', dims: '28 × 20', cap: 'até 120 pessoas' },
] as const;
