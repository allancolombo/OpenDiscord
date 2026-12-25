/** As ameaças do Sombras do Deserto, desenhadas por código em 200 × 200 (o quadro redondo é de art.ts). */
import { bola, forma, INK, olho, risco, TAU, type Ctx } from './brush';

export type BeastArt = 'verme' | 'saqueador' | 'aracnideo' | 'cultista' | 'cacador' | 'ceifador' | 'colosso';

const glow = (x: Ctx, a: number, b: number, r: number, rgb: string) => {
  const g = x.createRadialGradient(a, b, 0, a, b, r);
  g.addColorStop(0, `rgba(${rgb},.95)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g;
  x.fillRect(a - r, b - r, r * 2, r * 2);
};

export const BEASTS: Record<BeastArt, (x: Ctx) => void> = {
  /** Verme das Areias: só boca, em anéis de dentes. */
  verme(x) {
    forma(x, 'M10 210C0 130 30 24 100 22S200 130 190 210Z', '#a8603a');
    for (const [d, c] of [['M20 170Q30 60 100 48T180 170', '#7d3f28'], ['M34 196Q40 92 100 78T166 196', '#7d3f28']] as const) risco(x, d, c, 9);
    forma(x, bola(100, 104, 74, 70), '#c98052');
    forma(x, bola(100, 106, 60, 56), '#5a1420', 4);
    const teeth = (r: number, n: number, size: number, turn: number) => {
      for (let i = 0; i < n; i++) {
        x.save();
        x.translate(100, 106);
        x.rotate((i / n) * TAU + turn);
        forma(x, `M${-size * 0.45} ${-r}L0 ${-r + size}L${size * 0.45} ${-r}Z`, '#f0dfba', 2);
        x.restore();
      }
    };
    teeth(56, 16, 22, 0);
    forma(x, bola(100, 106, 33, 31), '#38070f', 3);
    teeth(31, 11, 15, 0.2);
    glow(x, 100, 106, 16, '255,120,40');
    for (const [a, b, r] of [[42, 44, 9], [158, 44, 9], [100, 25, 10], [20, 84, 7], [180, 84, 7]] as const) olho(x, a, b, r, '#ff9d2e');
  },
  /** Saqueador do Deserto: óculos de aviador e pano no rosto. */
  saqueador(x) {
    forma(x, 'M34 210C38 156 66 138 100 138S162 156 166 210Z', '#5b2b20');
    forma(x, 'M52 150L30 178 60 184ZM148 150L170 178 140 184Z', '#8a8378', 4);
    forma(x, 'M100 26C54 28 44 76 52 118 66 152 134 152 148 118 156 76 146 28 100 26Z', '#a5662f');
    forma(x, 'M44 70Q100 40 156 70L150 50Q134 20 100 20T50 50Z', '#7a2418');
    risco(x, 'M58 44Q98 26 142 44', '#a83a26', 5);
    forma(x, 'M50 106Q100 92 150 106L140 144Q100 170 60 144Z', '#d8c39a', 4);
    risco(x, 'M66 118Q100 110 134 118M70 132Q100 126 130 132', '#8f7347', 3);
    forma(x, 'M46 78H154V88H46Z', '#33241c', 3);
    for (const a of [76, 124]) {
      forma(x, bola(a, 84, 20, 18), '#7d5a2c', 4);
      forma(x, bola(a, 84, 13, 12), '#ff7a32', 3);
      x.fillStyle = 'rgba(255,240,200,.85)';
      x.beginPath();
      x.ellipse(a - 5, 78, 5, 3, -0.5, 0, TAU);
      x.fill();
    }
  },
  /** Aracnídeo Cristalino: as costas são cristal de Asa de Deus. */
  aracnideo(x) {
    x.lineCap = 'round';
    for (const s of [-1, 1])
      for (let i = 0; i < 4; i++)
        for (const [w, c] of [[14, INK], [7, '#3a5f86']] as const) {
          x.strokeStyle = c;
          x.lineWidth = w;
          x.beginPath();
          x.moveTo(100 + s * 26, 112 + i * 8);
          x.lineTo(100 + s * (66 + i * 5), 60 + i * 30);
          x.lineTo(100 + s * (90 - i * 3), 104 + i * 32);
          x.stroke();
        }
    for (const [d, a] of [
      ['M64 92L50 34 82 74Z', '#1f8fc4'], ['M136 92L150 34 118 74Z', '#1f8fc4'], ['M82 82L88 8 104 70Z', '#8df1ff'], ['M112 80L124 20 128 78Z', '#4fc6ee'],
    ] as const) forma(x, d, a, 4);
    forma(x, 'M100 66C58 68 50 104 58 132 70 168 130 168 142 132 150 104 142 68 100 66Z', '#274a70');
    risco(x, 'M72 92Q84 78 102 78', '#6fc3ec', 6);
    forma(x, 'M78 150Q70 176 86 186 88 168 94 158ZM122 150Q130 176 114 186 112 168 106 158Z', '#d9ecf5', 3);
    olho(x, 82, 118, 15, '#5ff2ff');
    olho(x, 118, 118, 15, '#5ff2ff');
    for (const [a, b, r] of [[100, 98, 8], [70, 98, 6], [130, 98, 6], [100, 140, 7]] as const) olho(x, a, b, r, '#5ff2ff');
  },
  /** Cultista da Convergência: capuz, auréola de espinhos e um olho só no escuro. */
  cultista(x) {
    x.save();
    x.translate(100, 82);
    for (let i = 0; i < 18; i++) {
      x.rotate(TAU / 18);
      forma(x, `M-6 -70L0 ${i % 2 ? -96 : -84}L6 -70Z`, '#b8892f', 3);
    }
    x.restore();
    x.lineWidth = 15;
    x.strokeStyle = INK;
    x.beginPath();
    x.arc(100, 82, 68, 0, TAU);
    x.stroke();
    x.lineWidth = 7;
    x.strokeStyle = '#e0b04a';
    x.stroke();
    forma(x, 'M22 210C30 150 52 120 100 118S170 150 178 210Z', '#3d1830');
    forma(x, 'M100 18C52 30 40 92 46 142 62 168 138 168 154 142 160 92 148 30 100 18Z', '#5a2246');
    risco(x, 'M62 66Q74 38 98 30', '#8a3f6c', 6);
    forma(x, 'M100 54C70 58 64 96 70 130 84 148 116 148 130 130 136 96 130 58 100 54Z', '#0d070c', 3);
    olho(x, 100, 98, 25, '#ff4a4a');
    risco(x, 'M100 122L96 146M108 118L112 136', '#c3263a', 4);
    forma(x, 'M86 176L100 162 114 176 100 196Z', '#59d6ff', 4);
  },
  /** Caçador de Recompensas: chapéu, lenço e um olho que não é dele. */
  cacador(x) {
    forma(x, 'M30 210C36 158 62 144 100 144S164 158 170 210Z', '#2b3a3a');
    forma(x, 'M62 150L100 186 138 150 146 168 100 208 54 168Z', '#8c2618', 4);
    forma(x, 'M100 52C64 54 60 90 66 116 76 146 124 146 134 116 140 90 136 54 100 52Z', '#b97a4e');
    forma(x, 'M66 112Q100 100 134 112L124 142Q100 158 76 142Z', '#3b3130', 4);
    risco(x, 'M78 122H122M82 132H118', '#6a5a52', 3);
    forma(x, 'M12 74Q56 54 100 56T188 74Q144 90 100 84T12 74Z', '#4a3222');
    forma(x, 'M58 66Q56 20 78 20 100 30 122 20 144 20 142 66 100 58 58 66Z', '#5f422c');
    risco(x, 'M60 58Q100 48 140 58', '#c3922f', 7);
    x.fillStyle = INK;
    x.beginPath();
    x.ellipse(80, 98, 7, 5, 0, 0, TAU);
    x.fill();
    risco(x, 'M66 88L92 92', INK, 4);
    forma(x, bola(121, 98, 16), '#77808a', 4);
    forma(x, bola(121, 98, 9), '#ff3b30', 3);
    glow(x, 121, 98, 24, '255,70,50');
    risco(x, 'M136 104L148 122', '#77808a', 5);
  },
  /** Ceifador das Sombras: osso, fumaça e nada por dentro. */
  ceifador(x) {
    x.save();
    x.globalAlpha = 0.7;
    for (const [a, b, r] of [[40, 150, 46], [160, 150, 46], [30, 90, 30], [172, 96, 30], [100, 180, 70]] as const) glow(x, a, b, r, '92,44,150');
    x.restore();
    risco(x, 'M170 206L150 26', INK, 15);
    risco(x, 'M170 206L150 26', '#6b4a34', 7);
    forma(x, 'M154 34Q104 -8 34 22 92 18 142 58Z', '#c9d2d6', 4);
    forma(x, 'M30 210C20 150 44 66 100 52S180 150 170 210L150 190 132 208 112 190 92 208 72 190 52 208Z', '#15101d');
    risco(x, 'M56 180Q52 110 86 76', '#43305e', 6);
    forma(x, 'M100 66C70 68 64 98 70 122L80 128 84 150H116L120 128 130 122C136 98 130 68 100 66Z', '#eadfc6', 4);
    x.fillStyle = '#100810';
    for (const a of [84, 116]) {
      x.beginPath();
      x.ellipse(a, 102, 11, 14, a < 100 ? 0.2 : -0.2, 0, TAU);
      x.fill();
      glow(x, a, 104, 9, '190,110,255');
    }
    x.fillStyle = '#100810';
    x.fill(new Path2D('M100 114L94 126H106Z'));
    risco(x, 'M90 134V148M100 134V149M110 134V148', '#100810', 3);
  },
  /** Colosso de Areia: rocha empilhada em volta de um coração de Asa de Deus. */
  colosso(x) {
    forma(x, 'M6 120L30 70 66 66 60 130 40 176 12 168Z', '#9b5a38');
    forma(x, 'M194 120L170 70 134 66 140 130 160 176 188 168Z', '#8a4d31');
    forma(x, 'M48 78L74 58 128 58 154 78 164 150 138 210H62L36 150Z', '#b56d42');
    risco(x, 'M56 98L78 112 70 140M146 92L128 108 140 146M74 176L96 186', '#6f3824', 5);
    forma(x, 'M68 58L74 18 104 8 130 20 134 58 100 72Z', '#c98252');
    risco(x, 'M80 26L98 20M120 28L126 44', '#7d4328', 4);
    x.fillStyle = '#1a0c0c';
    x.fill(new Path2D('M76 36L96 42 94 50 78 46ZM124 36L106 42 108 50 122 46Z'));
    glow(x, 87, 44, 12, '255,150,50');
    glow(x, 115, 44, 12, '255,150,50');
    glow(x, 100, 124, 46, '70,205,255');
    forma(x, 'M100 92L118 112 112 148 100 160 88 148 82 112Z', '#1f9fd8', 4);
    forma(x, 'M100 96L112 113 108 146 100 154Z', '#a5f5ff', 1);
  },
};

export const BEAST_LABELS: { id: BeastArt; label: string }[] = [
  { id: 'verme', label: 'Verme das Areias' },
  { id: 'saqueador', label: 'Saqueador' },
  { id: 'aracnideo', label: 'Aracnídeo Cristalino' },
  { id: 'cultista', label: 'Cultista' },
  { id: 'cacador', label: 'Caçador de Recompensas' },
  { id: 'ceifador', label: 'Ceifador das Sombras' },
  { id: 'colosso', label: 'Colosso de Areia' },
];
