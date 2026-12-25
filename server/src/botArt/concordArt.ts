/**
 * Desenhos do perfil do Concord (concordAccount.ts): o "C" do logo com braços e pernas. Traços copiados
 * de web/src/assets/logo-vivo.svg (e o gorro, de logo-natal.svg), na mesma caixa de 256×256.
 */
const INK = '#0b0413';
const PINK = '#ff3d7f';
const LIME = '#c6ff2e';
const ARC = 'M173.9 83.1A60.87 60.87 0 1 0 173.9 172.8';
const TAIL = 'M70 172 76.7 182 71.3 206.2 98 194.5Z';
const TAU = Math.PI * 2;
const n = (v: number) => Number(v.toFixed(2));

interface Pose {
  /** 0 fechado, 1 aberto */
  eyes?: number;
  /** inclinação do controle, em graus */
  stick?: number;
  /** luzinhas de tocar e pausar: 0 apagadas, 1 acesas */
  lights?: number;
  hat?: { turn: number; pom: number };
}

/** O logo sem fundo. `outline` põe o contorno escuro, para ele se destacar de qualquer cenário. */
function logo({ eyes = 1, stick = 0, lights = 1, hat }: Pose, outline = false): string {
  const line = outline
    ? `<path d="${TAIL}" fill="${INK}" stroke="${INK}" stroke-width="15" stroke-linejoin="round"/><path d="${ARC}" fill="none" stroke="${INK}" stroke-width="46" stroke-linecap="round"/>`
    : '';
  return `${line}
<path d="${TAIL}" fill="${PINK}" stroke="${PINK}" stroke-width="4" stroke-linejoin="round"/>
<path d="${ARC}" fill="none" stroke="${PINK}" stroke-width="35.7" stroke-linecap="round"/>
<g transform="translate(131 72) scale(1 ${n(Math.max(0.08, eyes))}) translate(-131 -72)">
<path fill="#140c24" stroke="#140c24" stroke-width="2.4" stroke-linejoin="round" d="M107.1 67.1 122.3 71.9A7.7 10.2 0 0 1 114.8 79.2 7.7 10.2 0 0 1 107.1 67.1ZM155.1 65.9 139.9 71A7.7 10.2 0 0 0 147.3 78 7.7 10.2 0 0 0 155.1 65.9Z"/>
<path fill="none" stroke="${LIME}" stroke-width="2.1" stroke-linecap="round" d="m109.9 70.25 2.7 3M152.1 69.1 149.6 72"/></g>
<ellipse cx="129.2" cy="146.6" rx="25.5" ry="10.5" fill="#2a1840"/>
<ellipse cx="129.2" cy="145" rx="24.4" ry="9.16" fill="#3b2160" stroke="${LIME}" stroke-width="3.05"/>
<ellipse cx="129.2" cy="145" rx="10.4" ry="4" fill="#2a1840"/>
<g transform="rotate(${n(stick)} 129.2 145)"><path stroke="#5b3a85" stroke-width="7.9" stroke-linecap="round" d="M129.2 145 142 124"/>
<g transform="rotate(33 145 120)"><ellipse cx="145.2" cy="123.4" rx="16.7" ry="6.5" fill="#8ab800"/><ellipse cx="145" cy="120" rx="16.7" ry="6.5" fill="${LIME}"/><ellipse cx="145" cy="120" rx="11.7" ry="4" fill="none" stroke="#8ab800" stroke-width="2.4"/></g></g>
<g fill="${lights > 0.5 ? LIME : '#6f9120'}"><path stroke="${lights > 0.5 ? LIME : '#6f9120'}" stroke-width="3.5" stroke-linejoin="round" d="M191 102.2 204 109.6 191 117.1Z"/><rect x="190.5" y="138.9" width="4.5" height="14.7" rx="1.4"/><rect x="197.7" y="138.9" width="4.6" height="14.7" rx="1.4"/></g>
${hat ? santaHat(hat, outline) : ''}`;
}

function santaHat({ turn, pom }: { turn: number; pom: number }, outline: boolean): string {
  const cone = 'M168 128Q190 30 290 34 380 40 424 122 372 92 344 98 356 116 358 132Z';
  const [x, y] = [424 + pom, 132 - Math.abs(pom) * 0.4];
  const line = outline
    ? `<path d="${cone}" fill="${INK}" stroke="${INK}" stroke-width="22" stroke-linejoin="round"/><rect x="139" y="101" width="248" height="64" rx="32" fill="${INK}"/><circle cx="${n(x)}" cy="${n(y)}" r="38" fill="${INK}"/>`
    : '';
  return `<g transform="translate(173.9 69.6) scale(.501) translate(-347 -178) rotate(${n(turn)} 262 134)">${line}
<path fill="#e0393f" d="${cone}"/><path fill="#a82a31" d="M344 98Q318 66 280 62 322 88 336 134L358 132Q356 116 344 98Z"/>
<rect x="150" y="112" width="226" height="42" rx="21" fill="#f4f8f6"/><circle cx="${n(x)}" cy="${n(y)}" r="27" fill="#f4f8f6"/></g>`;
}

// --- A dança ----------------------------------------------------------------------------

export const DANCE_FRAME_MS = 50;
const DANCE_FRAMES = 32;
const SIZE = 480;
/** onde os pés pisam, e o tamanho do "C" na cena */
const FLOOR = 402;
const SCALE = 1.18;

const GLOVE = 'M-18 2C-18 15-4 21 10 20C28 19 42 11 43 0C43-7 34-8 31-2C28 2 24 3 19 3H4C-1 3-2-1-4-7C-7-14-17-11-16-4Z';
const NOTE = 'M0 0V-26L18-31V-6';
const LIGHTS = ['#ff3d7f', LIME, '#4de1ff', '#ffc53d'];

const SNOW = Array.from({ length: 26 }, (_, i) => ({
  x: (i * 137.5) % SIZE,
  y: (i * 211.3) % SIZE,
  r: 2 + (i % 3) * 1.3,
  sway: 5 + (i % 4) * 2,
}));

function rays(): string {
  let d = '';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    const b = a + TAU / 24;
    d += `M240 250L${n(240 + Math.cos(a) * 520)} ${n(250 + Math.sin(a) * 520)} ${n(240 + Math.cos(b) * 520)} ${n(250 + Math.sin(b) * 520)}Z`;
  }
  return `<path fill="#2c1147" d="${d}"/>`;
}

function bulbs(beat: number): string {
  let out = '<path d="M-10 26Q60 78 130 36T270 36 410 36 500 30" fill="none" stroke="#0b0413" stroke-width="4"/>';
  const at: [number, number][] = [[24, 47], [66, 57], [108, 47], [156, 27], [200, 18], [246, 27], [292, 47], [340, 57], [386, 47], [434, 28]];
  at.forEach(([x, y], i) => {
    const on = (i + beat) % 2 === 0;
    const color = LIGHTS[i % LIGHTS.length]!;
    out += `${on ? `<circle cx="${x}" cy="${y + 12}" r="17" fill="${color}" opacity=".28"/>` : ''}<rect x="${x - 4}" y="${y - 1}" width="8" height="7" fill="${INK}"/><ellipse cx="${x}" cy="${y + 12}" rx="7" ry="9.5" fill="${color}" opacity="${on ? 1 : 0.42}"/>`;
  });
  return out;
}

const limb = (d: string, width: number) =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width + 10}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${PINK}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

function boot(x: number, y: number, side: -1 | 1, turn: number): string {
  return `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(turn)}) scale(${side} 1)"><path d="M-11-22H11V-8C22-8 31-3 31 4V8H-13V-8Z" fill="#e0393f" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/><rect x="-15" y="-29" width="30" height="12" rx="6" fill="#f4f8f6" stroke="${INK}" stroke-width="4"/></g>`;
}

/** Um quadro da dança; `t` vai de 0 a 1 e a volta fecha sozinha. */
function danceFrame(t: number): string {
  // Dois passos por volta: o corpo cai para um lado, depois para o outro, e quica em cada um.
  const swing = Math.sin(t * TAU);
  const hop = Math.abs(Math.sin(t * TAU));
  const land = Math.pow(1 - hop, 3);
  const turn = swing * 13;
  const sx = SCALE * (1 + land * 0.1 - hop * 0.03);
  const sy = SCALE * (1 - land * 0.12 + hop * 0.05);
  const px = 240 + swing * 26;
  const py = FLOOR - 44 - hop * 30;
  const rad = (turn * Math.PI) / 180;
  /** ponto do desenho do logo → ponto da cena */
  const at = (x: number, y: number): [number, number] => {
    const [lx, ly] = [(x - 128) * sx, (y - 196) * sy];
    return [px + lx * Math.cos(rad) - ly * Math.sin(rad), py + lx * Math.sin(rad) + ly * Math.cos(rad)];
  };

  const legs = ([-1, 1] as const).map((side) => {
    const [hx, hy] = at(128 + side * 24, 184);
    // O pé do lado de fora do balanço sai do chão.
    const lift = Math.max(0, -swing * side) * 34;
    const fx = 240 + side * 44 + swing * 10 + side * lift * 0.5;
    const fy = FLOOR - lift;
    const knee: [number, number] = [(hx + fx) / 2 + side * 16, (hy + fy) / 2];
    return `${limb(`M${n(hx)} ${n(hy)}Q${n(knee[0])} ${n(knee[1])} ${n(fx)} ${n(fy - 20)}`, 13)}${boot(fx, fy, side, side * lift * 0.5)}`;
  });

  const arms = ([-1, 1] as const).map((side) => {
    const [x, y] = side < 0 ? at(74, 140) : at(176, 168);
    // Um braço sobe enquanto o outro desce: o "6, 7".
    const up = Math.sin(t * TAU * 2 + (side < 0 ? 0 : Math.PI));
    const hx = x + side * (74 - Math.abs(up) * 6);
    const hy = y - 26 - up * 46;
    const d = `M${n(x)} ${n(y)}Q${n(x + side * 40)} ${n(y + 34 - up * 10)} ${n(hx)} ${n(hy)}`;
    return `${limb(d, 13)}<g transform="translate(${n(hx + side * 6)} ${n(hy - 6)}) rotate(${n(side * up * -16)}) scale(${side * 0.95} .95)"><path d="${GLOVE}" fill="#fff" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/></g>`;
  });

  const snow = SNOW.map(({ x, y, r, sway }) => {
    const fy = (y + t * SIZE) % SIZE;
    return `<circle cx="${n(x + Math.sin((t + x) * TAU) * sway)}" cy="${n(fy)}" r="${r}"/>`;
  }).join('');

  const notes = [
    { x: 74, from: 0, color: LIME },
    { x: 404, from: 0.5, color: '#4de1ff' },
    { x: 428, from: 0.05, color: '#ffc53d' },
    { x: 44, from: 0.55, color: PINK },
  ].map(({ x, from, color }) => {
    const p = (t + from) % 1;
    const size = Math.sin(p * Math.PI);
    if (size < 0.08) return '';
    return `<g transform="translate(${n(x + Math.sin(p * TAU) * 9)} ${n(250 - p * 130)}) rotate(${n(Math.sin(p * TAU) * 14)}) scale(${n(size * 1.05)})"><g stroke="${INK}" stroke-width="13" stroke-linejoin="round" stroke-linecap="round" fill="${INK}"><path d="${NOTE}" fill="none"/><ellipse cx="-6" cy="1" rx="7" ry="5.4"/><ellipse cx="12" cy="-5" rx="7" ry="5.4"/></g><path d="${NOTE}" fill="none" stroke="${color}" stroke-width="5" stroke-linejoin="round"/><g fill="${color}"><ellipse cx="-6" cy="1" rx="7" ry="5.4"/><ellipse cx="12" cy="-5" rx="7" ry="5.4"/></g></g>`;
  });

  const beat = Math.floor(t * 4) % 2;
  const blink = t > 0.44 && t < 0.53 ? 0.1 : 1;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}">
<rect width="${SIZE}" height="${SIZE}" fill="#1b0a30"/>${rays()}
<g fill="#cfc4ee">${snow}</g>${bulbs(beat)}
<path fill="#f4f8f6" d="M0 402Q90 372 190 392T372 388 480 396V480H0Z"/><path fill="#cfd9ee" d="M0 436Q120 412 236 430T480 424V480H0Z"/>
<ellipse cx="${n(240 + swing * 16)}" cy="${FLOOR + 10}" rx="${n(98 - hop * 14)}" ry="11" fill="#9fb0d6"/>
${notes.join('')}${legs.join('')}${arms.join('')}
<g transform="translate(${n(px)} ${n(py)}) rotate(${n(turn)}) scale(${n(sx)} ${n(sy)}) translate(-128 -196)">${logo({ eyes: blink, stick: -swing * 24, lights: beat, hat: { turn: -swing * 5, pom: -Math.cos(t * TAU) * 12 } }, true)}</g>
</svg>`;
}

export const concordDanceFrames = () => Array.from({ length: DANCE_FRAMES }, (_, i) => danceFrame(i / DANCE_FRAMES));

// --- O perfil -----------------------------------------------------------------------------

export const AVATAR_FRAME_MS = 70;

/** Foto: o logo respira, mexe o controle e pisca. */
export function concordAvatarFrames(): string[] {
  const count = 36;
  return Array.from({ length: count }, (_, i) => {
    const t = i / count;
    const wave = Math.sin(t * TAU);
    const eyes = i === 26 || i === 28 ? 0.45 : i === 27 ? 0.08 : 1;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256"><rect width="256" height="256" fill="#140c24"/><g transform="translate(128 206) rotate(${n(wave * 3.5)}) scale(${n(1 - Math.cos(t * TAU * 2) * 0.012)} ${n(1 + Math.cos(t * TAU * 2) * 0.016)}) translate(-128 -206)">${logo({ eyes, stick: Math.sin(t * TAU * 2) * 16, lights: Math.floor(t * 6) % 2 === 0 ? 1 : 0 })}</g></svg>`;
  });
}

const scene = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#1b0a30"/>${body}</svg>`;

/** Controles e balõezinhos espalhados, para o banner e o fundo do cartão. */
function pattern(w: number, h: number, step: number): string {
  let out = '';
  for (let y = 0, row = 0; y < h + step; y += step, row++) {
    for (let x = row % 2 ? step / 2 : 0, col = 0; x < w + step; x += step, col++) {
      const kind = (row + col * 2) % 3;
      const shape =
        kind === 0
          ? `<path d="M-9-14 15 0-9 14Z" fill="#3a175c"/>`
          : kind === 1
            ? `<path d="M-10-13V13M8-13V13" stroke="#3a175c" stroke-width="9" stroke-linecap="round"/>`
            : `<path d="M12-11A16 16 0 1 0 12 11" fill="none" stroke="#3a175c" stroke-width="9" stroke-linecap="round"/>`;
      out += `<g transform="translate(${x} ${y}) rotate(-14)">${shape}</g>`;
    }
  }
  return out;
}

export const concordBanner = () =>
  scene(
    1014,
    315,
    `${pattern(1014, 315, 92)}<g transform="translate(640 22) rotate(8) scale(1.12)">${logo({ stick: -10 }, true)}</g>`,
  );

export const concordBackground = () => scene(600, 900, pattern(600, 900, 104));
