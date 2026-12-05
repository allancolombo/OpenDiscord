/**
 * Gera todos os ícones do Concord a partir de uma imagem só: scripts/logo-source.png (o "C" rosa
 * em forma de balão de conversa, com o controle de jogo dentro, sobre fundo roxo-escuro). Rode
 * depois de trocar a imagem:
 *
 *   node scripts/make-icons.mjs
 *
 * Saída:
 * - web/src/assets/logo.png: o logo usado dentro do app (componente Logo.tsx).
 * - web/public: favicon.png, icon-192/512, maskable, apple-touch.
 * - desktop/src-tauri/icons: PNGs, icon.ico e overlay.png (ícone flutuante sobre o jogo).
 * - desktop/src-tauri/gen/android: ícones do app Android (mipmaps e cor de fundo do adaptativo).
 *
 * A imagem original vem com o quadrado de cantos arredondados já desenhado e cantos cinza-claros.
 * Aqui os cantos viram fundo (quadro cheio) e cada saída escolhe se arredonda, recorta em círculo
 * ou encolhe o desenho para caber na área segura (ícones adaptativos do Android e "maskable").
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.join(root, 'server/package.json'))('sharp');

/** Fundo do logo (roxo quase preto). Também é a cor de fundo do ícone adaptativo no Android. */
export const BG = '#140c24';
const BG_RGB = [0x14, 0x0c, 0x24];
const SIZE = 1024;
/** Raio dos cantos do ícone arredondado, proporcional ao lado (igual ao da imagem original). */
const RADIUS = 0.22;

/** Quadro cheio (sem cantos): os cantos da imagem original (sem desenho até 260 px) viram fundo. */
async function fullBleed() {
  const { data, info } = await sharp(path.join(root, 'scripts/logo-source.png'))
    .resize(SIZE, SIZE)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const corner = Math.round(SIZE * 0.25);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if ((x < corner || x >= SIZE - corner) && (y < corner || y >= SIZE - corner)) {
        const i = (y * SIZE + x) * info.channels;
        data[i] = BG_RGB[0];
        data[i + 1] = BG_RGB[1];
        data[i + 2] = BG_RGB[2];
        data[i + 3] = 255;
      }
    }
  }
  return sharp(data, { raw: { width: SIZE, height: SIZE, channels: info.channels } }).png().toBuffer();
}

/** O desenho encolhido (`scale`) no centro do quadro cheio, para caber numa área segura. */
async function shrunk(full, scale) {
  const inner = Math.round(SIZE * scale);
  const art = await sharp(full).resize(inner, inner).toBuffer();
  return sharp({ create: { width: SIZE, height: SIZE, channels: 4, background: BG } })
    .composite([{ input: art, gravity: 'center' }])
    .png()
    .toBuffer();
}

/** Recorta com uma máscara SVG (cantos arredondados ou círculo); fora dela fica transparente. */
async function masked(source, shape) {
  const mask =
    shape === 'circle'
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><circle cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2}"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect width="${SIZE}" height="${SIZE}" rx="${SIZE * RADIUS}"/></svg>`;
  return sharp(source)
    .composite([{ input: Buffer.from(mask), blend: 'dest-in' }])
    .png()
    .toBuffer();
}

/**
 * Silhueta branca do balão rosa, sobre fundo transparente: o ícone pequeno das notificações na
 * barra de status do Android (que só usa o canal alfa da imagem).
 */
async function badge() {
  const S = 512;
  const { data, info } = await sharp(path.join(root, 'scripts/logo-source.png')).resize(S, S).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alpha = Buffer.alloc(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const [r, g, b] = [data[i * info.channels], data[i * info.channels + 1], data[i * info.channels + 2]];
    const clamp = (v) => Math.max(0, Math.min(1, v));
    // Rosa do logo: vermelho alto e verde baixo. Os cantos cinza-claros da imagem ficam de fora.
    const pink = r > 180 && g > 180 && b > 180 ? 0 : clamp((r - g - 60) / 60) * clamp((r - 120) / 60);
    alpha.set([255, 255, 255, Math.round(pink * 255)], i * 4);
  }
  const art = await sharp(await sharp(alpha, { raw: { width: S, height: S, channels: 4 } }).png().toBuffer())
    .trim({ threshold: 1 })
    .toBuffer({ resolveWithObject: true });
  const side = Math.round(Math.max(art.info.width, art.info.height) * 1.12);
  return sharp({ create: { width: side, height: side, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: art.data, gravity: 'center' }])
    .png()
    .toBuffer();
}

const png = (source, size) => sharp(source).resize(size, size, { kernel: 'lanczos3' }).png({ compressionLevel: 9 }).toBuffer();

/** .ico com PNGs dentro (aceito pelo Windows Vista em diante). */
async function ico(source, sizes) {
  const images = await Promise.all(sizes.map((s) => png(source, s)));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(s >= 256 ? 0 : s, e);
    header.writeUInt8(s >= 256 ? 0 : s, e + 1);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(images[i].length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += images[i].length;
  });
  return Buffer.concat([header, ...images]);
}

const out = (p, data) => {
  const file = path.join(root, p);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log('✓', p);
};

const full = await fullBleed();
const rounded = await masked(full, 'rounded');
// Áreas seguras: "maskable" garante um círculo de 80% do lado; o adaptativo do Android, 66 de 108 dp.
// O desenho (balão + botões) vai até ~39% do lado a partir do centro, então encolhe para caber.
const maskable = await shrunk(full, 0.8);
const adaptive = await shrunk(full, 0.74);
const roundLegacy = await masked(await shrunk(full, 0.86), 'circle');

// App (web e desktop usam o mesmo bundle).
out('web/src/assets/logo.png', await png(full, 256));

// Web
out('web/public/favicon.png', await png(rounded, 96));
out('web/public/icon-192.png', await png(rounded, 192));
out('web/public/icon-512.png', await png(rounded, 512));
out('web/public/icon-maskable-512.png', await png(maskable, 512));
out('web/public/apple-touch-icon.png', await png(full, 180));
out('web/public/badge-96.png', await png(await badge(), 96));

// Desktop (Tauri): janela, barra de tarefas, bandeja (usa o ícone da janela), instalador e overlay.
out('desktop/src-tauri/icons/32x32.png', await png(rounded, 32));
out('desktop/src-tauri/icons/128x128.png', await png(rounded, 128));
out('desktop/src-tauri/icons/128x128@2x.png', await png(rounded, 256));
out('desktop/src-tauri/icons/icon.png', await png(rounded, 512));
out('desktop/src-tauri/icons/icon.ico', await ico(rounded, [16, 24, 32, 48, 64, 128, 256]));
out('desktop/src-tauri/icons/overlay.png', await png(full, 128));

// Android: legado (quadrado arredondado e redondo) e adaptativo (frente + cor de fundo).
const res = 'desktop/src-tauri/gen/android/app/src/main/res';
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(densities)) {
  out(`${res}/mipmap-${d}/ic_launcher.png`, await png(rounded, 48 * k));
  out(`${res}/mipmap-${d}/ic_launcher_round.png`, await png(roundLegacy, 48 * k));
  out(`${res}/mipmap-${d}/ic_launcher_foreground.png`, await png(adaptive, 108 * k));
}
out(
  `${res}/values/ic_launcher_background.xml`,
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="ic_launcher_background">${BG.toUpperCase()}</color>\n</resources>\n`,
);
