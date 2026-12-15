/**
 * Fotos dos bots que vêm com todo servidor, desenhadas aqui mesmo em SVG. Ao subir, o servidor
 * transforma o desenho em PNG (sharp) e coloca como foto do bot. Para trocar um desenho, mude o SVG
 * e aumente a versão dele (lorito.ts, groove.ts): na próxima partida a foto nova entra no lugar.
 *
 * Este arquivo tem o papagaio do Lorito; o do Groove está em grooveAvatar.ts.
 */
import sharp from 'sharp';
import { q, tx } from './db.js';
import { deleteMedia, storeImage } from './media.js';

export const LORITO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="32%" r="78%">
      <stop offset="0" stop-color="#d8f6ff"/>
      <stop offset="1" stop-color="#58b4ee"/>
    </radialGradient>
    <radialGradient id="green" cx="38%" cy="28%" r="85%">
      <stop offset="0" stop-color="#7af5bb"/>
      <stop offset="0.55" stop-color="#3ecf8e"/>
      <stop offset="1" stop-color="#1c9762"/>
    </radialGradient>
    <linearGradient id="wing" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#25a96f"/>
      <stop offset="1" stop-color="#16784f"/>
    </linearGradient>
    <linearGradient id="chest" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffe066"/>
      <stop offset="1" stop-color="#ff8f3d"/>
    </linearGradient>
    <linearGradient id="beak" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffc94d"/>
      <stop offset="1" stop-color="#f28c1c"/>
    </linearGradient>
  </defs>

  <rect width="512" height="512" fill="url(#bg)"/>

  <!-- brilhinhos -->
  <g fill="#ffffff">
    <path d="M78 96 Q78 110 92 110 Q78 110 78 124 Q78 110 64 110 Q78 110 78 96 Z" opacity="0.9"/>
    <path d="M440 70 Q440 80 450 80 Q440 80 440 90 Q440 80 430 80 Q440 80 440 70 Z" opacity="0.8"/>
    <path d="M430 168 Q430 180 442 180 Q430 180 430 192 Q430 180 418 180 Q430 180 430 168 Z" opacity="0.7"/>
    <circle cx="112" cy="168" r="5" opacity="0.6"/>
  </g>

  <!-- corpo e asas -->
  <ellipse cx="256" cy="530" rx="205" ry="175" fill="url(#green)"/>
  <g transform="rotate(18 112 452)">
    <ellipse cx="112" cy="452" rx="62" ry="118" fill="url(#wing)"/>
    <path d="M70 500 Q112 540 154 500 L154 560 L70 560 Z" fill="#2f7df0"/>
  </g>
  <g transform="rotate(-18 400 452)">
    <ellipse cx="400" cy="452" rx="62" ry="118" fill="url(#wing)"/>
    <path d="M358 500 Q400 540 442 500 L442 560 L358 560 Z" fill="#2f7df0"/>
  </g>
  <ellipse cx="256" cy="500" rx="112" ry="118" fill="url(#chest)"/>

  <!-- topete -->
  <path d="M240 128 C232 86 240 52 256 28 C272 52 280 86 272 128 Z" fill="#ff5a5f" transform="rotate(-30 256 128)"/>
  <path d="M240 128 C232 86 240 52 256 28 C272 52 280 86 272 128 Z" fill="#ffd23f" transform="rotate(30 256 128)"/>
  <path d="M238 128 C230 80 238 40 256 14 C274 40 282 80 274 128 Z" fill="#ff9f1c"/>

  <!-- cabeça -->
  <circle cx="256" cy="250" r="150" fill="url(#green)"/>

  <!-- olhos -->
  <circle cx="198" cy="236" r="46" fill="#f4fff9"/>
  <circle cx="314" cy="236" r="46" fill="#f4fff9"/>
  <circle cx="204" cy="242" r="30" fill="#1b2040"/>
  <circle cx="308" cy="242" r="30" fill="#1b2040"/>
  <circle cx="214" cy="230" r="11" fill="#ffffff"/>
  <circle cx="318" cy="230" r="11" fill="#ffffff"/>
  <circle cx="195" cy="255" r="5" fill="#ffffff"/>
  <circle cx="299" cy="255" r="5" fill="#ffffff"/>

  <!-- bochechas -->
  <ellipse cx="158" cy="306" rx="24" ry="14" fill="#ff6f91" opacity="0.8"/>
  <ellipse cx="354" cy="306" rx="24" ry="14" fill="#ff6f91" opacity="0.8"/>

  <!-- bico de papagaio, sorrindo -->
  <ellipse cx="256" cy="330" rx="46" ry="20" fill="#d96f12"/>
  <ellipse cx="256" cy="324" rx="40" ry="15" fill="#8a1c2b"/>
  <ellipse cx="256" cy="330" rx="18" ry="7" fill="#ff7a8a"/>
  <path d="M212 282 C212 254 300 254 300 282 C300 314 280 338 256 360 C232 338 212 314 212 282 Z" fill="url(#beak)"/>
  <path d="M228 274 C240 264 272 264 284 274" stroke="#ffe29a" stroke-width="6" stroke-linecap="round" fill="none" opacity="0.8"/>
  <circle cx="242" cy="284" r="4" fill="#c86a10" opacity="0.7"/>
  <circle cx="270" cy="284" r="4" fill="#c86a10" opacity="0.7"/>
</svg>`;

/** PNG 512×512 de um desenho em SVG. */
export const svgToPng = (svg: string) => sharp(Buffer.from(svg)).resize(512, 512).png().toBuffer();

/**
 * Coloca a foto do bot se ele ainda não tem a versão `version` do desenho (a versão em uso fica em
 * app_settings, na chave `settingKey`). Devolve se trocou.
 */
export async function ensureBotAvatar(botId: string, settingKey: string, version: string, svg: string): Promise<boolean> {
  const saved = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', settingKey);
  const user = await q.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1', botId);
  if (saved?.value === version && user?.avatar_id) return false;
  const png = await svgToPng(svg);
  await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1 FOR UPDATE', botId);
    const mediaId = await storeImage(t, png, botId);
    await t.run('UPDATE users SET avatar_id = $2 WHERE id = $1', botId, mediaId);
    await deleteMedia(t, old?.avatar_id ?? null);
    await t.run(
      'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      settingKey,
      version,
    );
  });
  return true;
}
