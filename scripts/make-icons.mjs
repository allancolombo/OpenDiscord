/**
 * Gera todos os ícones do Concord a partir de um desenho só: o fone de ouvido virado de lado,
 * formando um "C". Rode depois de mexer no desenho (MARK):
 *
 *   node scripts/make-icons.mjs
 *
 * Saída: web/public (favicon.svg, icon-192/512, maskable, apple-touch) e desktop/src-tauri/icons
 * (PNGs e icon.ico). O componente web/src/components/Logo.tsx usa o mesmo desenho.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(path.join(root, 'server/package.json'))('sharp');

const BG = '#10b4af';
/** O fone em "C" no quadro de 1536 px (cabe em x 314–1222, y 240–1295). */
const MARK = `
  <path d="M 1017 439 A 400 400 0 1 0 1017 1097" fill="none" stroke="#fff" stroke-width="150" stroke-linecap="round"/>
  <rect x="-150" y="-230" width="300" height="460" rx="130" fill="#fff" transform="translate(1008 455) rotate(-45)"/>
  <rect x="-150" y="-230" width="300" height="460" rx="130" fill="#fff" transform="translate(1008 1081) rotate(45)"/>`;

/** Fundo de cantos arredondados (ícone normal) ou cheio com o fone menor (maskable/iOS). */
const svg = ({ rounded, scale = 1 }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1536 1536">
  <rect width="1536" height="1536" ${rounded ? 'rx="333"' : ''} fill="${BG}"/>
  <g transform="translate(768 768) scale(${scale}) translate(-768 -768)">${MARK}
  </g>
</svg>
`;

const png = (source, size) => sharp(Buffer.from(source)).resize(size, size).png().toBuffer();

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

const normal = svg({ rounded: true, scale: 0.78 });
const full = svg({ rounded: false, scale: 0.6 });
const out = (p, data) => {
  writeFileSync(path.join(root, p), data);
  console.log('✓', p);
};

out('web/public/favicon.svg', normal);
out('web/public/icon-192.png', await png(normal, 192));
out('web/public/icon-512.png', await png(normal, 512));
out('web/public/icon-maskable-512.png', await png(full, 512));
out('web/public/apple-touch-icon.png', await png(svg({ rounded: false, scale: 0.72 }), 180));
out('desktop/src-tauri/icons/32x32.png', await png(normal, 32));
out('desktop/src-tauri/icons/128x128.png', await png(normal, 128));
out('desktop/src-tauri/icons/128x128@2x.png', await png(normal, 256));
out('desktop/src-tauri/icons/icon.png', await png(normal, 512));
out('desktop/src-tauri/icons/icon.ico', await ico(normal, [16, 24, 32, 48, 64, 128, 256]));
