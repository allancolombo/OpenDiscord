/**
 * Perfil dos bots que vêm com todo servidor (Lorito, Groove): foto, banner, foto do tema (o fundo do
 * cartão), cores, moldura, efeito, nome estilizado e "sobre mim". Os desenhos ficam em botArt/, em
 * SVG; ao subir, o servidor transforma em imagem (sharp) e grava no perfil do bot. Para trocar
 * qualquer coisa, mude o desenho ou o estilo e aumente `version` (lorito.ts, groove.ts): na próxima
 * partida o perfil novo entra no lugar.
 */
import sharp from 'sharp';
import { q, tx } from './db.js';
import { deleteMedia, storeImage } from './media.js';
import { profileStyleSchema, type ProfileStyle } from './profileStyle.js';

export interface BotProfileSpec {
  /** aumente para refazer o perfil na próxima partida */
  version: string;
  /** foto (PNG ou GIF animado) */
  avatar(): Promise<Buffer>;
  /** banner (1014×315, a proporção do cartão) */
  banner(): Promise<Buffer>;
  /** foto do tema: o fundo do cartão inteiro, por baixo das cores do tema */
  background(): Promise<Buffer>;
  /** "sobre mim" (até 190 caracteres) */
  bio: string;
  /** cores do tema, moldura, efeito, fonte e cor do nome */
  style: Partial<ProfileStyle>;
}

/** PNG de um desenho em SVG, no tamanho dele ou em `size`×`size`. */
export const svgToPng = (svg: string, size?: number) => {
  const img = sharp(Buffer.from(svg));
  return (size ? img.resize(size, size) : img).png().toBuffer();
};

/** WebP de um desenho em SVG (banner e fundo: bem menores que PNG). */
export const svgToWebp = (svg: string) => sharp(Buffer.from(svg)).webp({ quality: 88 }).toBuffer();

/** GIF animado com os quadros (SVG), cada um `delay` ms, em `size`×`size`, repetindo para sempre. */
export async function svgFramesToGif(frames: string[], size: number, delay: number): Promise<Buffer> {
  const pngs = await Promise.all(frames.map((svg) => svgToPng(svg, size)));
  return sharp(pngs, { join: { animated: true } })
    .gif({ delay: frames.map(() => delay), loop: 0, effort: 7 })
    .toBuffer();
}

/**
 * Coloca o perfil do bot se ele ainda não tem a versão `spec.version` (a versão em uso fica em
 * app_settings, na chave `<key>_profile`). `color` é a cor de quando a foto não carrega. Devolve se
 * trocou.
 */
export async function ensureBotProfile(botId: string, key: string, spec: BotProfileSpec, color: string): Promise<boolean> {
  const settingKey = `${key}_profile`;
  const saved = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', settingKey);
  const user = await q.one<{ avatar_id: string | null }>('SELECT avatar_id FROM users WHERE id = $1', botId);
  if (saved?.value === spec.version && user?.avatar_id) return false;
  const style = profileStyleSchema.parse(spec.style);
  const [avatar, banner, background] = await Promise.all([spec.avatar(), spec.banner(), spec.background()]);
  await tx(async (t) => {
    const old = await t.one<{ avatar_id: string | null; banner_id: string | null; profile_bg_id: string | null }>(
      'SELECT avatar_id, banner_id, profile_bg_id FROM users WHERE id = $1 FOR UPDATE',
      botId,
    );
    const avatarId = await storeImage(t, avatar, botId);
    const bannerId = await storeImage(t, banner, botId);
    const backgroundId = await storeImage(t, background, botId);
    await t.run(
      `UPDATE users SET avatar_id = $2, banner_id = $3, profile_bg_id = $4, banner_color = NULL, bio = $5, profile_style = $6,
              avatar_color = $7
        WHERE id = $1`,
      botId,
      avatarId,
      bannerId,
      backgroundId,
      spec.bio,
      JSON.stringify(style),
      color,
    );
    for (const id of [old?.avatar_id, old?.banner_id, old?.profile_bg_id]) await deleteMedia(t, id ?? null);
    await t.run(
      'INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
      settingKey,
      spec.version,
    );
    // a chave antiga, de quando só a foto era do código
    await t.run('DELETE FROM app_settings WHERE key = $1', `${key}_avatar`);
  });
  return true;
}
