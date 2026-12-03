/**
 * Reconhecimento automático dos jogos: a partir do executável e do título da janela, busca o
 * nome oficial e a capa na loja da Steam e na IGDB (se configurada), dá uma nota a cada
 * resultado e guarda os melhores como sugestão. Com nota alta, já preenche nome, imagem e cor
 * (o admin continua aprovando). Executáveis que caem no mesmo jogo (mesmo external_id) herdam
 * a aprovação de quem já estava aprovado.
 *
 * IGDB: crie um app em https://dev.twitch.tv/console e preencha IGDB_CLIENT_ID e
 * IGDB_CLIENT_SECRET no .env. Sem isso, só a Steam é usada.
 */
import sharp from 'sharp';
import { q, tx } from './db.js';
import { deleteMedia, storeImage } from './media.js';
import { rememberRow, type GameRow } from './games.js';

export interface Candidate {
  /** "steam:730", "igdb:1942" ou "alias:aoe2de" (sem base externa). */
  id: string;
  source: 'steam' | 'igdb' | 'alias';
  name: string;
  image: string | null;
  score: number;
}

/** A partir desta nota o resultado é aplicado sozinho. */
export const AUTO_SCORE = 0.86;
const UA = 'Concord/1.0 (game lookup)';
const IMAGE_HOSTS = /^https:\/\/(shared\.akamai\.steamstatic\.com|cdn\.akamai\.steamstatic\.com|shared\.fastly\.steamstatic\.com|images\.igdb\.com)\//;

/** Aviso para o resto do servidor (presença) quando um jogo muda. */
let notify: (exe: string) => void = () => undefined;
export const onGameLookupChange = (fn: (exe: string) => void) => {
  notify = fn;
};

// ---------- nomes ----------

/** Minúsculas, sem acento nem símbolos ("ELDEN RING™" → "elden ring"). */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[™®©]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const NOISE = /\b(win64|win32|x64|x86|amd64|shipping|dx9|dx11|dx12|d3d11|d3d12|vulkan|opengl|launcher|client|retail|release|final|steam|epic|eac|be|game|bin|test|demo|beta|64bit|32bit|64|32|s)\b/g;

/** "FortniteClient-Win64-Shipping.exe" → "fortnite"; "RocketLeague.exe" → "rocket league". */
export function cleanExeName(exe: string): string {
  const base = exe.replace(/\.exe$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  let s = normalize(base.replace(/[_\-.]+/g, ' '));
  for (let i = 0; i < 3; i++) s = s.replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
  return s || normalize(exe.replace(/\.exe$/i, ''));
}

/** Títulos que não dizem nada sobre o jogo. */
function usefulTitle(title: string | null): string | null {
  const t = title ? normalize(title) : '';
  if (t.length < 2 || /^(unity|unreal|window|game|main|default|untitled|loading|launcher|direct3d|opengl)\b/.test(t)) return null;
  return title!.replace(/[™®©]/g, '').replace(/\s+[-|–]\s+.*$/, '').trim() || null;
}

const bigrams = (s: string) => {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
  return out;
};

/** Semelhança 0–1 entre dois nomes (Dice nos pares de letras, com bônus quando um contém o outro). */
const ROMAN: Record<string, string> = { ii: '2', iii: '3', iv: '4', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
/** Para comparar: sem espaços e com algarismos romanos em número ("Hades II" = "hades2"). */
const compare = (s: string) => normalize(s).replace(/\b(ii|iii|iv|vi|vii|viii|ix|x)\b/g, (m) => ROMAN[m]!).replace(/ /g, '');

export function similarity(a: string, b: string): number {
  const x = compare(a);
  const y = compare(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = bigrams(x);
  const B = bigrams(y);
  let hit = 0;
  for (const [k, n] of A) hit += Math.min(n, B.get(k) ?? 0);
  const dice = (2 * hit) / Math.max(1, x.length - 1 + (y.length - 1));
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const contains = short.length >= 4 && long.includes(short) ? 0.75 + 0.2 * (short.length / long.length) : 0;
  return Math.min(1, Math.max(dice, contains));
}

// ---------- palavras-chave ----------

export interface Alias {
  keyword: string;
  name: string;
  externalId: string | null;
}

export async function listAliases(): Promise<Alias[]> {
  const rows = await q.all<{ keyword: string; name: string; external_id: string | null }>('SELECT keyword, name, external_id FROM game_aliases ORDER BY keyword');
  return rows.map((r) => ({ keyword: r.keyword, name: r.name, externalId: r.external_id }));
}

export async function saveAlias(keyword: string, name: string) {
  await q.run(
    'INSERT INTO game_aliases (keyword, name, created_at) VALUES ($1, $2, $3) ON CONFLICT (keyword) DO UPDATE SET name = $2',
    normalize(keyword),
    name.trim(),
    Date.now(),
  );
}

export async function deleteAlias(keyword: string) {
  return (await q.run('DELETE FROM game_aliases WHERE keyword = $1', keyword)) > 0;
}

/** Palavra-chave que bate com o executável (começo do nome) ou com o título (palavra inteira). */
async function aliasFor(exe: string, title: string | null): Promise<Alias | null> {
  const plain = normalize(exe.replace(/\.exe$/i, ''));
  const compact = plain.replace(/ /g, '');
  const t = title ? ` ${normalize(title)} ` : '';
  let best: Alias | null = null;
  for (const a of await listAliases()) {
    const k = a.keyword;
    const hit = plain.startsWith(k) || compact.startsWith(k.replace(/ /g, '')) || (k.length >= 4 && t.includes(` ${k} `));
    if (hit && (!best || k.length > best.keyword.length)) best = a;
  }
  return best;
}

// ---------- bases externas ----------

async function getJson<T>(url: string, init: RequestInit = {}): Promise<T | null> {
  try {
    const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function searchSteam(term: string): Promise<Omit<Candidate, 'score'>[]> {
  const data = await getJson<{ items?: { id: number; name: string; type?: string }[] }>(
    `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`,
  );
  return (data?.items ?? [])
    .filter((i) => !i.type || i.type === 'app')
    .slice(0, 6)
    .map((i) => ({
      id: `steam:${i.id}`,
      source: 'steam' as const,
      name: i.name,
      image: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${i.id}/library_600x900.jpg`,
    }));
}

let igdbToken: { value: string; until: number } | null = null;
const igdbConfigured = () => !!process.env.IGDB_CLIENT_ID && !!process.env.IGDB_CLIENT_SECRET;

async function igdbAuth(): Promise<string | null> {
  if (!igdbConfigured()) return null;
  if (igdbToken && igdbToken.until > Date.now() + 60_000) return igdbToken.value;
  const data = await getJson<{ access_token: string; expires_in: number }>(
    `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(process.env.IGDB_CLIENT_ID!)}&client_secret=${encodeURIComponent(process.env.IGDB_CLIENT_SECRET!)}&grant_type=client_credentials`,
    { method: 'POST' },
  );
  if (!data?.access_token) return null;
  igdbToken = { value: data.access_token, until: Date.now() + data.expires_in * 1000 };
  return igdbToken.value;
}

interface IgdbGame {
  id: number;
  name: string;
  cover?: { image_id: string };
  alternative_names?: { name: string }[];
  external_games?: { uid?: string; category?: number; external_game_source?: number }[];
}

/** Resultados da IGDB, com os nomes alternativos (para a nota) e o id da Steam quando houver. */
async function searchIgdb(term: string): Promise<(Omit<Candidate, 'score'> & { alt: string[] })[]> {
  const token = await igdbAuth();
  if (!token) return [];
  const safe = term.replace(/["\\;]/g, ' ').slice(0, 80);
  const data = await getJson<IgdbGame[]>('https://api.igdb.com/v4/games', {
    method: 'POST',
    headers: { 'Client-ID': process.env.IGDB_CLIENT_ID!, Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' },
    body: `search "${safe}"; fields name,cover.image_id,alternative_names.name,external_games.uid,external_games.category,external_games.external_game_source; limit 8;`,
  });
  return (data ?? []).map((g) => {
    const steam = g.external_games?.find((e) => (e.external_game_source ?? e.category) === 1 && e.uid && /^\d+$/.test(e.uid));
    return {
      id: steam ? `steam:${steam.uid}` : `igdb:${g.id}`,
      source: 'igdb' as const,
      name: g.name,
      image: g.cover ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg` : null,
      alt: (g.alternative_names ?? []).map((a) => a.name),
    };
  });
}

/** Busca nas duas bases e devolve os melhores (maior nota primeiro). */
export async function findCandidates(exe: string, title: string | null): Promise<Candidate[]> {
  const alias = await aliasFor(exe, title);
  const cleaned = cleanExeName(exe);
  const niceTitle = usefulTitle(title);
  // O que comparar com os resultados: o nome da palavra-chave vale mais que tudo.
  const refs = alias ? [alias.name] : [niceTitle, cleaned].filter((x): x is string => !!x);
  const terms = [...new Set(refs.map((r) => r.trim()).filter((r) => r.length >= 2))].slice(0, 2);

  const all = new Map<string, Candidate>();
  const add = (c: Omit<Candidate, 'score'>, names: string[]) => {
    const score = Math.max(...names.flatMap((n) => refs.map((r) => similarity(n, r))));
    const prev = all.get(c.id);
    // Steam e IGDB podem trazer o mesmo jogo: fica a melhor nota e a capa que existir (IGDB primeiro).
    if (!prev) all.set(c.id, { ...c, score });
    else all.set(c.id, { ...prev, score: Math.max(prev.score, score), image: c.source === 'igdb' && c.image ? c.image : (prev.image ?? c.image) });
  };

  await Promise.all(
    terms.map(async (term) => {
      const [steam, igdb] = await Promise.all([searchSteam(term), searchIgdb(term)]);
      for (const s of steam) add(s, [s.name]);
      for (const g of igdb) add(g, [g.name, ...g.alt]);
    }),
  );
  const list = [...all.values()].sort((a, b) => b.score - a.score).slice(0, 5);
  // Palavra-chave sem resultado externo: pelo menos o nome certo.
  if (alias && !list.some((c) => c.score >= AUTO_SCORE)) list.unshift({ id: `alias:${alias.keyword}`, source: 'alias', name: alias.name, image: null, score: 1 });
  return list.map((c) => ({ ...c, score: Math.round(c.score * 100) / 100 }));
}

// ---------- imagem ----------

/** Baixa a capa (só das bases conhecidas), devolve um PNG 128×128 e a cor predominante. */
export async function fetchCover(url: string): Promise<{ png: Buffer; color: string | null } | null> {
  if (!IMAGE_HOSTS.test(url)) return null;
  const tries = url.includes('/library_600x900.jpg') ? [url, url.replace('library_600x900.jpg', 'header.jpg')] : [url];
  for (const u of tries) {
    try {
      const res = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 6 * 1024 * 1024) continue;
      const png = await sharp(buf).resize(128, 128, { fit: 'cover', position: 'attention' }).png().toBuffer();
      return { png, color: await dominantColor(buf) };
    } catch {
      /* tenta a próxima */
    }
  }
  return null;
}

/** Cor predominante (ignora pixels transparentes, escuros e acinzentados); o mesmo cálculo do painel. */
export async function dominantColor(image: Buffer): Promise<string | null> {
  try {
    const { data } = await sharp(image).resize(48, 48, { fit: 'cover' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const buckets = new Map<number, [number, number, number, number]>();
    let ar = 0, ag = 0, ab = 0, an = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!, a = data[i + 3]!;
      if (a < 128) continue;
      ar += r; ag += g; ab += b; an++;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (max < 40 || max - min < 40) continue;
      const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const e = buckets.get(k) ?? [0, 0, 0, 0];
      e[0] += r; e[1] += g; e[2] += b; e[3]++;
      buckets.set(k, e);
    }
    let best: [number, number, number, number] | null = null;
    for (const e of buckets.values()) if (!best || e[3] > best[3]) best = e;
    const rgb = best ? [best[0] / best[3], best[1] / best[3], best[2] / best[3]] : an ? [ar / an, ag / an, ab / an] : null;
    return rgb ? '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') : null;
  } catch {
    return null;
  }
}

// ---------- aplicar ----------

/**
 * Usa um resultado no jogo: nome (se o admin não escreveu um), capa e cor (se a imagem não foi
 * enviada pelo admin) e o id externo. `byAdmin` = escolhido no painel: troca tudo e trava o nome.
 */
export async function applyCandidate(exe: string, c: Candidate, ownerId: string | null, byAdmin: boolean): Promise<GameRow | null> {
  const cover = c.image ? await fetchCover(c.image) : null;
  const row = await tx(async (t) => {
    const old = await t.one<GameRow>('SELECT * FROM games WHERE exe = $1 FOR UPDATE', exe);
    if (!old) return null;
    const external = c.source === 'alias' ? old.external_id : c.id;
    // Outro executável do mesmo jogo já aprovado: este entra aprovado também.
    const sibling = external
      ? await t.one<{ status: string }>("SELECT status FROM games WHERE external_id = $1 AND exe <> $2 AND status = 'approved' LIMIT 1", external, exe)
      : null;
    const takeName = byAdmin || !old.name_custom;
    const takeIcon = !!cover && (byAdmin || !old.icon_custom);
    const mediaId = takeIcon ? await storeImage(t, cover!.png, ownerId ?? old.first_user_id) : null;
    const updated = await t.one<GameRow>(
      `UPDATE games SET
         name = CASE WHEN $2 THEN $3 ELSE name END,
         name_custom = name_custom OR $4,
         icon_id = COALESCE($5, icon_id),
         icon_custom = CASE WHEN $5::text IS NOT NULL THEN $4 ELSE icon_custom END,
         color = CASE WHEN $5::text IS NOT NULL AND $6::text IS NOT NULL THEN $6 ELSE color END,
         external_id = COALESCE($7, external_id),
         match_score = $8,
         status = CASE WHEN $9 AND status = 'pending' THEN 'approved' ELSE status END
       WHERE exe = $1 RETURNING *`,
      exe,
      takeName,
      c.name.slice(0, 64),
      byAdmin,
      mediaId,
      cover?.color ?? null,
      external,
      c.score,
      !!sibling && !byAdmin,
    );
    if (mediaId && old.icon_id) await deleteMedia(t, old.icon_id);
    return updated ?? null;
  });
  if (row) {
    rememberRow(row);
    notify(exe);
  }
  return row;
}

/** Busca e guarda as sugestões; aplica sozinho se a melhor tiver nota alta. */
export async function lookupGame(exe: string, force = false): Promise<GameRow | null> {
  const row = await q.one<GameRow>('SELECT * FROM games WHERE exe = $1', exe);
  if (!row || (!force && row.looked_up_at)) return row ?? null;
  const list = await findCandidates(exe, row.last_title);
  const saved = await q.one<GameRow>(
    'UPDATE games SET suggestions = $2, looked_up_at = $3, match_score = $4 WHERE exe = $1 RETURNING *',
    exe,
    JSON.stringify(list),
    Date.now(),
    list[0]?.score ?? null,
  );
  const best = list[0];
  // Sozinho só quando ainda falta algo (nome do admin e imagem enviada nunca são trocados).
  if (best && best.score >= AUTO_SCORE && !(row.name_custom && row.icon_custom)) return (await applyCandidate(exe, best, null, false)) ?? saved ?? null;
  if (saved) rememberRow(saved);
  return saved ?? null;
}

// Fila: uma busca por vez, com folga (a Steam limita ~200 buscas a cada 5 minutos).
const queue: string[] = [];
let running = false;
export function queueLookup(exe: string) {
  if (!queue.includes(exe)) queue.push(exe);
  if (running) return;
  running = true;
  void (async () => {
    while (queue.length) {
      const next = queue.shift()!;
      await lookupGame(next).catch((err) => console.error('[jogos] reconhecer', next, err));
      await new Promise((r) => setTimeout(r, 2000));
    }
    running = false;
  })();
}

/** Na subida: reconhece quem ainda não passou pela busca (ex.: a lista inicial). */
export async function lookupPending() {
  // Importados em massa só são buscados quando alguém joga (senão seriam milhares de buscas).
  const rows = await q.all<{ exe: string }>('SELECT exe FROM games WHERE looked_up_at IS NULL AND (source IS NULL OR seen_count > 0) ORDER BY last_seen DESC');
  for (const r of rows) queueLookup(r.exe);
}
