/**
 * Atividades: jogos web que o pessoal da chamada abre e joga junto.
 *
 * Três tipos de jogo:
 *  - de fábrica: pastas em server/activities/games/<nome>/ com um manifest.json; valem em
 *    todo servidor e nas chamadas privadas;
 *  - enviados por membros de um servidor (.zip ou .html), guardados no banco;
 *  - por link: um site de jogo (https), também de um servidor. Não há arquivos aqui.
 *
 * Os arquivos são entregues por /api/activities/files/<jogo>/<caminho> com o cabeçalho
 * `Content-Security-Policy: sandbox`, e o app abre o jogo num <iframe sandbox> sem
 * allow-same-origin: o jogo roda numa origem opaca e não alcança o login de quem joga.
 * O jogo por link roda na origem do próprio site (outra origem: também não alcança o app);
 * se o site não deixar ser aberto dentro de outro, ele abre numa janela à parte.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import path from 'node:path';
import { LINK_PREVIEW_ALLOW_PRIVATE, SERVER_ROOT } from './config.js';
import { q, tx, type Queries } from './db.js';
import { HttpError } from './http.js';
import { probeUrl } from './linkPreview.js';
import { isZip, readZip, ZipError, type ZipEntry } from './zip.js';

export const ACTIVITIES_DIR = path.resolve(SERVER_ROOT, process.env.ACTIVITIES_DIR ?? 'activities');
const BUILTIN_DIR = path.join(ACTIVITIES_DIR, 'games');

/** Jogos enviados por servidor, e por pessoa em cada servidor. */
export const MAX_GAMES_PER_SERVER = 25;
export const MAX_GAMES_PER_MEMBER = 5;
/** Tamanho do envio (.zip ou .html) e do jogo descompactado. */
export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
export const MAX_GAME_BYTES = 48 * 1024 * 1024;
/** Soma dos jogos de um servidor. */
export const MAX_SERVER_GAME_BYTES = 300 * 1024 * 1024;
export const MAX_GAME_FILES = 500;

export interface ActivityGame {
  id: string;
  /** null: jogo de fábrica */
  serverId: string | null;
  name: string;
  description: string;
  /** arquivo que abre o jogo (index.html) */
  entry: string;
  /** caminho da imagem do jogo dentro dele, se tiver */
  icon: string | null;
  size: number;
  builtin: boolean;
  /** jogo por link: o endereço do site (sem arquivos aqui) */
  url: string | null;
  /** false: o site não deixa ser aberto dentro de outro e abre numa janela à parte */
  embed: boolean;
  createdBy: string | null;
  createdAt: number;
}

// --- Tipos de arquivo --------------------------------------------------------

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  wasm: 'application/wasm',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
};

export const mimeOf = (file: string) => MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';

/**
 * Regras para o documento do jogo. `sandbox allow-scripts` deixa a página numa origem
 * opaca mesmo se alguém abrir o endereço direto numa aba. O jogo só busca coisas do próprio
 * servidor (nada de mandar dados para fora nem carregar rastreadores).
 */
export const GAME_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts allow-pointer-lock',
].join('; ');

/** Cabeçalhos de todo arquivo de jogo. A origem opaca pede CORS até para o próprio servidor. */
export function gameFileHeaders(mime: string, immutable: boolean): Record<string, string> {
  return {
    'Content-Type': mime,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': GAME_CSP,
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Referrer-Policy': 'no-referrer',
  };
}

// --- Jogos de fábrica --------------------------------------------------------

interface Builtin extends ActivityGame {
  dir: string;
}
let builtins: Builtin[] = [];

const BUILTIN_ID = /^builtin-[a-z0-9-]{1,40}$/;
export const GAME_ID = /^(?:[a-f0-9]{32}|builtin-[a-z0-9-]{1,40})$/;

/** Lê as pastas de server/activities/games (na subida do servidor). */
export function loadBuiltinGames() {
  builtins = [];
  if (!existsSync(BUILTIN_DIR)) return;
  for (const slug of readdirSync(BUILTIN_DIR).sort()) {
    const dir = path.join(BUILTIN_DIR, slug);
    const manifestPath = path.join(dir, 'manifest.json');
    if (!/^[a-z0-9-]{1,40}$/.test(slug) || !existsSync(manifestPath)) continue;
    try {
      const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string; description?: string; entry?: string; icon?: string; order?: number };
      const entry = m.entry ?? 'index.html';
      if (!m.name || !existsSync(path.join(dir, entry))) continue;
      let size = 0;
      const walk = (d: string) => {
        for (const f of readdirSync(d)) {
          const full = path.join(d, f);
          const st = statSync(full);
          if (st.isDirectory()) walk(full);
          else size += st.size;
        }
      };
      walk(dir);
      builtins.push({
        id: `builtin-${slug}`,
        serverId: null,
        name: m.name,
        description: m.description ?? '',
        entry,
        icon: m.icon && existsSync(path.join(dir, m.icon)) ? m.icon : null,
        size,
        builtin: true,
        url: null,
        embed: true,
        createdBy: null,
        createdAt: 0,
        dir,
      });
    } catch (err) {
      console.error(`[atividades] não consegui ler ${manifestPath}`, err);
    }
  }
  if (builtins.length) console.log(`[atividades] ${builtins.length} jogo(s) de fábrica: ${builtins.map((b) => b.name).join(', ')}`);
}

const publicGame = (b: Builtin): ActivityGame => {
  const g: ActivityGame & { dir?: string } = { ...b };
  delete g.dir;
  return g;
};
export const builtinGames = (): ActivityGame[] => builtins.map(publicGame);

/** Caminho no disco de um arquivo de jogo de fábrica (null se sair da pasta do jogo). */
export function builtinFile(gameId: string, file: string): string | null {
  const b = BUILTIN_ID.test(gameId) ? builtins.find((g) => g.id === gameId) : undefined;
  if (!b) return null;
  const full = path.resolve(b.dir, file);
  if (!full.startsWith(b.dir + path.sep) || path.basename(full) === 'manifest.json') return null;
  return existsSync(full) && statSync(full).isFile() ? full : null;
}

// --- Jogos enviados ----------------------------------------------------------

interface GameRow {
  id: string;
  server_id: string;
  name: string;
  description: string;
  entry: string;
  icon: string | null;
  size: string | number;
  url: string | null;
  embed: boolean;
  created_by: string | null;
  created_at: string | number;
}

const toGame = (r: GameRow): ActivityGame => ({
  id: r.id,
  serverId: r.server_id,
  name: r.name,
  description: r.description,
  entry: r.entry,
  icon: r.icon,
  size: Number(r.size),
  builtin: false,
  url: r.url,
  embed: r.embed,
  createdBy: r.created_by,
  createdAt: Number(r.created_at),
});

const GAME_COLUMNS = 'id, server_id, name, description, entry, icon, size, url, embed, created_by, created_at';

export async function listServerGames(serverId: string): Promise<ActivityGame[]> {
  const rows = await q.all<GameRow>(`SELECT ${GAME_COLUMNS} FROM activity_games WHERE server_id = $1 ORDER BY created_at, id`, serverId);
  return rows.map(toGame);
}

/** Os jogos que dá para abrir numa chamada deste servidor (de fábrica primeiro). */
export async function gamesFor(serverId: string | null): Promise<ActivityGame[]> {
  return serverId ? [...builtinGames(), ...(await listServerGames(serverId))] : builtinGames();
}

export async function getGame(id: string): Promise<ActivityGame | null> {
  if (!GAME_ID.test(id)) return null;
  const b = builtins.find((g) => g.id === id);
  if (b) return publicGame(b);
  const row = await q.one<GameRow>(`SELECT ${GAME_COLUMNS} FROM activity_games WHERE id = $1`, id);
  return row ? toGame(row) : null;
}

export async function gameFile(gameId: string, file: string) {
  if (!/^[a-f0-9]{32}$/.test(gameId)) return undefined;
  return q.one<{ mime: string; data: Buffer }>('SELECT mime, data FROM activity_files WHERE game_id = $1 AND path = $2', gameId, file);
}

/** Lixo que os compactadores põem junto (macOS, Windows) e não faz parte do jogo. */
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;

/** Caminho limpo e seguro dentro do jogo, ou null para pular. */
function cleanPath(raw: string): string | null {
  const p = raw.replace(/^\.?\/+/, '');
  if (!p || JUNK.test(p)) return null;
  const parts = p.split('/');
  if (p.length > 200 || parts.some((s) => !s || s === '.' || s === '..' || /[\u0000-\u001f\u007f:*?"<>|]/.test(s))) {
    throw new HttpError(400, `Nome de arquivo não aceito no jogo: "${raw.slice(0, 80)}".`);
  }
  return p;
}

const ICONS = ['icon.png', 'icon.webp', 'icon.jpg', 'icon.jpeg', 'icon.gif', 'icone.png', 'icone.webp', 'icone.jpg'];

/**
 * Abre o envio (.zip com a pasta do jogo, ou um .html sozinho) e devolve os arquivos, o
 * arquivo de entrada e o ícone. Se tudo estiver numa pasta só dentro do zip, ela vira a raiz.
 */
export function unpackGame(body: Buffer, filename: string): { files: ZipEntry[]; entry: string; icon: string | null; size: number } {
  if (!body.length) throw new HttpError(400, 'Escolha o arquivo do jogo (.zip ou .html).');
  let files: ZipEntry[];
  if (isZip(body)) {
    try {
      files = readZip(body, { maxTotal: MAX_GAME_BYTES, maxFiles: MAX_GAME_FILES });
    } catch (err) {
      if (err instanceof ZipError) throw new HttpError(400, err.message);
      throw err;
    }
  } else {
    const head = body.subarray(0, 512).toString('utf8').replace(/^﻿/, '').trimStart().toLowerCase();
    if (!/\.html?$/i.test(filename) && !head.startsWith('<')) throw new HttpError(400, 'Envie um .zip com o jogo ou um arquivo .html.');
    if (body.length > MAX_GAME_BYTES) throw new HttpError(400, 'O jogo é grande demais.');
    files = [{ path: 'index.html', data: body }];
  }
  const cleaned: ZipEntry[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    const p = cleanPath(f.path);
    if (!p) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) throw new HttpError(400, `O arquivo "${p}" aparece duas vezes no .zip.`);
    seen.add(key);
    cleaned.push({ path: p, data: f.data });
  }
  if (!cleaned.length) throw new HttpError(400, 'O .zip está vazio.');
  // Tudo dentro de uma pasta só ("meu-jogo/index.html"): a pasta vira a raiz.
  const tops = new Set(cleaned.map((f) => (f.path.includes('/') ? f.path.split('/')[0] : '')));
  if (tops.size === 1 && !tops.has('')) {
    const prefix = `${[...tops][0]}/`;
    for (const f of cleaned) f.path = f.path.slice(prefix.length);
  }
  const root = cleaned.filter((f) => !f.path.includes('/'));
  const htmls = root.filter((f) => /\.html?$/i.test(f.path));
  const entry = root.find((f) => f.path.toLowerCase() === 'index.html')?.path ?? (htmls.length === 1 ? htmls[0].path : null);
  if (!entry) throw new HttpError(400, 'O jogo precisa de um index.html na pasta principal do .zip.');
  const icon = ICONS.map((n) => root.find((f) => f.path.toLowerCase() === n)).find((f) => f && f.data.length <= 1024 * 1024)?.path ?? null;
  return { files: cleaned, entry, icon, size: cleaned.reduce((s, f) => s + f.data.length, 0) };
}

/** Cabe mais um jogo (de `addBytes`) no servidor e na conta de quem envia? Os jogos por link contam igual. */
async function checkLimits(t: Queries, serverId: string, userId: string, addBytes: number) {
  const stats = await t.one<{ n: string; mine: string; bytes: string | null }>(
    `SELECT count(*) AS n, count(*) FILTER (WHERE created_by = $2) AS mine, sum(size) AS bytes
       FROM activity_games WHERE server_id = $1`,
    serverId,
    userId,
  );
  if (Number(stats?.n ?? 0) >= MAX_GAMES_PER_SERVER) throw new HttpError(400, `O servidor já tem ${MAX_GAMES_PER_SERVER} jogos, o máximo. Apague algum antes.`);
  if (Number(stats?.mine ?? 0) >= MAX_GAMES_PER_MEMBER) throw new HttpError(400, `Você já enviou ${MAX_GAMES_PER_MEMBER} jogos neste servidor, o máximo por pessoa.`);
  if (Number(stats?.bytes ?? 0) + addBytes > MAX_SERVER_GAME_BYTES) {
    throw new HttpError(400, `Os jogos do servidor passariam de ${MAX_SERVER_GAME_BYTES / 1024 / 1024} MB. Apague algum antes.`);
  }
}

/** Grava um jogo enviado por um membro, conferindo os limites do servidor. */
export async function createGame(
  serverId: string,
  userId: string,
  meta: { name: string; description: string },
  unpacked: ReturnType<typeof unpackGame>,
): Promise<ActivityGame> {
  const id = randomBytes(16).toString('hex');
  await tx(async (t) => {
    // Um envio por vez no servidor: a conta dos limites não pode correr em paralelo.
    await t.run('SELECT id FROM servers WHERE id = $1 FOR UPDATE', serverId);
    await checkLimits(t, serverId, userId, unpacked.size);
    await t.run(
      `INSERT INTO activity_games (id, server_id, name, description, entry, icon, size, file_count, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      id,
      serverId,
      meta.name,
      meta.description,
      unpacked.entry,
      unpacked.icon,
      unpacked.size,
      unpacked.files.length,
      userId,
      Date.now(),
    );
    for (const f of unpacked.files) {
      await t.run('INSERT INTO activity_files (game_id, path, mime, data) VALUES ($1, $2, $3, $4)', id, f.path, mimeOf(f.path), f.data);
    }
  });
  return (await getGame(id))!;
}

export async function deleteGame(id: string) {
  await q.run('DELETE FROM activity_games WHERE id = $1', id);
}

// --- Jogos por link ----------------------------------------------------------

/** Uma fonte de frame-ancestors (`*`, `https:`, `https://*.site.com:443`…) inclui esta origem? */
function sourceMatches(source: string, origin: URL): boolean {
  const s = source.toLowerCase();
  if (s === '*') return true;
  if (/^[a-z][a-z0-9+.-]*:$/.test(s)) return s === origin.protocol || (s === 'http:' && origin.protocol === 'https:');
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([a-z0-9.-]+|\*)(?::(\d+|\*))?(?:\/.*)?$/.exec(s);
  if (!m) return false; // 'self', 'none' e o resto: não incluem outro endereço
  const [, scheme, wildcard, host, port] = m;
  if (scheme ? !(scheme === origin.protocol.slice(0, -1) || (scheme === 'http' && origin.protocol === 'https:')) : !/^https?:$/.test(origin.protocol)) return false;
  const hostOk = host === '*' || (wildcard ? origin.hostname.endsWith(`.${host}`) : origin.hostname === host);
  const defaultPort = origin.protocol === 'https:' ? '443' : '80';
  const portOk = port === '*' || (port ?? defaultPort) === (origin.port || defaultPort);
  return hostOk && portOk;
}

/**
 * O site deixa ser aberto num <iframe> do app? Como os navegadores decidem: se houver
 * `frame-ancestors` (CSP), vale ele (em todas as políticas); senão, `X-Frame-Options`
 * DENY ou SAMEORIGIN impede.
 */
export function allowsFraming(headers: IncomingHttpHeaders, appOrigins: string[]): boolean {
  const origins = appOrigins.flatMap((o) => {
    try {
      return [new URL(o)];
    } catch {
      return [];
    }
  });
  const csp = [headers['content-security-policy'] ?? []].flat().join(',');
  const ancestors = csp
    .split(',')
    .map((policy) => policy.split(';').map((d) => d.trim()).find((d) => /^frame-ancestors(\s|$)/i.test(d)))
    .filter((d): d is string => !!d);
  if (ancestors.length) {
    return ancestors.every((d) => {
      const sources = d.split(/\s+/).slice(1);
      return origins.some((o) => sources.some((s) => sourceMatches(s, o)));
    });
  }
  const xfo = [headers['x-frame-options'] ?? []].flat().join(',').toLowerCase().split(',').map((v) => v.trim());
  return !xfo.some((v) => v === 'deny' || v === 'sameorigin');
}

function probeError(err: unknown): string {
  const e = err as { code?: string; message?: string };
  if (e.message === 'endereço interno') return 'ele aponta para uma rede interna';
  if (e.message === 'endereço não aceito') return 'o endereço usa uma porta que não é aceita';
  if (e.message === 'redirecionamentos demais') return 'o site redireciona vezes demais';
  if (e.message === 'tempo esgotado') return 'o site demorou demais para responder';
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN' || e.message === 'sem endereço') return 'esse site não existe';
  if (e.code === 'ECONNREFUSED' || e.code === 'ECONNRESET') return 'o site recusou a conexão';
  if (e.code?.startsWith('ERR_TLS') || e.code?.includes('CERT')) return 'o certificado do site é inválido';
  return 'o site não respondeu';
}

/**
 * O formato do link de um jogo: https e de outro endereço (nunca o próprio servidor, que no
 * <iframe> com allow-same-origin teria acesso ao app). Ainda sem buscar o site.
 */
export function parseGameLink(raw: string, appOrigins: string[]): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, 'Esse link não é válido. Cole o endereço completo, com https://.');
  }
  // http só nos testes locais (o mesmo interruptor que deixa acessar a rede interna).
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LINK_PREVIEW_ALLOW_PRIVATE)) throw new HttpError(400, 'O link precisa começar com https://.');
  if (url.username || url.password) throw new HttpError(400, 'O link não pode ter usuário e senha.');
  // Mesmo nome em outra porta também não: os cookies não se separam por porta.
  if (appOrigins.some((o) => URL.canParse(o) && new URL(o).hostname === url.hostname)) {
    throw new HttpError(400, 'Esse link é do próprio servidor. Para um jogo seu, envie o arquivo dele.');
  }
  return url;
}

/** Busca o site (já com o formato conferido): se responde e se deixa ser aberto dentro do app. */
export async function checkGameLink(url: URL, appOrigins: string[]): Promise<{ url: string; embed: boolean }> {
  let probe: Awaited<ReturnType<typeof probeUrl>>;
  try {
    probe = await probeUrl(url.href, 'ConcordBot/1.0 (atividades)');
  } catch (err) {
    throw new HttpError(400, `Não consegui abrir esse link: ${probeError(err)}.`);
  }
  if (probe.status === 404 || probe.status === 410) throw new HttpError(400, 'Esse endereço não existe (o site respondeu "não encontrado").');
  if ([500, 502, 504].includes(probe.status)) throw new HttpError(400, `O site está com erro agora (${probe.status}). Tente de novo mais tarde.`);
  // 401/403/429/503 podem ser só a proteção contra robôs do site: o link entra assim mesmo.
  // Se o site mandar para uma página http, o navegador não mostra dentro do app (conteúdo misto).
  const downgraded = url.protocol === 'https:' && new URL(probe.url).protocol === 'http:';
  return { url: url.href, embed: !downgraded && allowsFraming(probe.headers, appOrigins) };
}

/** Antes de buscar o site: já dá para ver se não cabe mais jogo ou se o link já está na lista. */
export async function precheckLinkGame(serverId: string, userId: string, href: string) {
  await checkLimits(q, serverId, userId, 0);
  const dup = await q.one<{ name: string }>('SELECT name FROM activity_games WHERE server_id = $1 AND url = $2', serverId, href);
  if (dup) throw new HttpError(400, `Esse link já está na lista (${dup.name}).`);
}

/** Grava um jogo por link (já conferido por checkGameLink). */
export async function createLinkGame(
  serverId: string,
  userId: string,
  meta: { name: string; description: string },
  link: { url: string; embed: boolean },
): Promise<ActivityGame> {
  const id = randomBytes(16).toString('hex');
  await tx(async (t) => {
    await t.run('SELECT id FROM servers WHERE id = $1 FOR UPDATE', serverId);
    await checkLimits(t, serverId, userId, 0);
    const dup = await t.one<{ name: string }>('SELECT name FROM activity_games WHERE server_id = $1 AND url = $2', serverId, link.url);
    if (dup) throw new HttpError(400, `Esse link já está na lista (${dup.name}).`);
    await t.run(
      `INSERT INTO activity_games (id, server_id, name, description, entry, icon, size, file_count, url, embed, created_by, created_at)
       VALUES ($1, $2, $3, $4, '', NULL, 0, 0, $5, $6, $7, $8)`,
      id,
      serverId,
      meta.name,
      meta.description,
      link.url,
      link.embed,
      userId,
      Date.now(),
    );
  });
  return (await getGame(id))!;
}
