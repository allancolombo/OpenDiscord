/**
 * Autoplay: quando a fila acaba, o Groove continua com uma música no mesmo estilo.
 *
 * As sugestões vêm do "Mix" que o próprio YouTube monta a partir de uma música (a playlist
 * `RD<id>`: artistas e ritmos parecidos com a que tocou). Daqui sai só a escolha: nada repetido,
 * nada que seja a mesma música em outro vídeo, sem ao vivo, sem vídeos de horas ("mix", "álbum
 * completo") e sem coisa curta demais. Sorteia entre as primeiras boas para não tocar sempre a
 * mesma sequência. Sem dependências (os testes importam este arquivo direto).
 */

export interface Candidate {
  videoId: string;
  title: string;
  duration: number | null;
}

/** Mais curta que isso não é música (vinheta, short); mais longa costuma ser compilação. */
export const AUTOPLAY_MIN_SECONDS = 60;
export const AUTOPLAY_MAX_SECONDS = 10 * 60;
/** Sorteia entre as N primeiras sugestões boas. */
const POOL = 3;

const NOISE =
  /\b(official|oficial|music|video|vídeo|videoclipe|clipe|clip|audio|áudio|lyrics?|letra|legendado|tradução|traducao|visualizer|hd|hq|4k|remaster(ed)?|ao vivo|live)\b/g;
const COMPILATION = /\b(mix|megamix|playlist|full album|álbum completo|album completo|compilation|coletânea|coletanea|1 hour|1 hora|horas? de|hours?)\b/i;

/** "Daft Punk - Get Lucky (Official Video) ft. Pharrell" e "Get Lucky [Audio]" viram a mesma chave. */
export function songKey(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[([{][^)\]}]*[)\]}]/g, ' ')
    .replace(/\b(ft|feat|featuring)\b.*$/, ' ')
    .replace(NOISE, ' ');
  // Sem o artista ("Artista - Música"): o mesmo nome em canais diferentes é a mesma música.
  const parts = base.split(/\s[-–—|]\s/);
  const song = parts.length > 1 ? parts.slice(1).join(' ') : base;
  return song.replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Escolhe a próxima. `playedIds`/`playedSongs`: o que já tocou nesta sessão (ids do YouTube e
 * `songKey` dos títulos). null = nenhuma sugestão serve.
 */
export function pickAutoplay(
  candidates: Candidate[],
  playedIds: ReadonlySet<string>,
  playedSongs: ReadonlySet<string>,
  random: () => number = Math.random,
): Candidate | null {
  const good: Candidate[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (playedIds.has(c.videoId)) continue;
    if (c.duration == null || c.duration < AUTOPLAY_MIN_SECONDS || c.duration > AUTOPLAY_MAX_SECONDS) continue;
    if (COMPILATION.test(c.title)) continue;
    const key = songKey(c.title);
    if (!key || playedSongs.has(key) || seen.has(key)) continue;
    seen.add(key);
    good.push(c);
    if (good.length >= POOL) break;
  }
  if (!good.length) return null;
  return good[Math.min(good.length - 1, Math.floor(random() * good.length))]!;
}
