/**
 * Atividades: jogos web que o pessoal da chamada abre e joga junto.
 *
 * Dois tipos de jogo:
 *  - de fábrica: pastas em server/activities/games/<nome>/ com um manifest.json; valem em
 *    todo servidor e nas chamadas privadas;
 *  - enviados por membros de um servidor (.zip ou .html), guardados no banco.
 *
 * Os arquivos são entregues por /api/activities/files/<jogo>/<caminho> com o cabeçalho
 * `Content-Security-Policy: sandbox`, e o app abre o jogo num <iframe sandbox> sem
 * allow-same-origin: o jogo roda numa origem opaca e não alcança o login de quem joga.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { SERVER_ROOT } from './config.js';
import { q, tx } from './db.js';
import { HttpError } from './http.js';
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
  createdBy: r.created_by,
  createdAt: Number(r.created_at),
});

const GAME_COLUMNS = 'id, server_id, name, description, entry, icon, size, created_by, created_at';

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
    const stats = await t.one<{ n: string; mine: string; bytes: string | null }>(
      `SELECT count(*) AS n, count(*) FILTER (WHERE created_by = $2) AS mine, sum(size) AS bytes
         FROM activity_games WHERE server_id = $1`,
      serverId,
      userId,
    );
    if (Number(stats?.n ?? 0) >= MAX_GAMES_PER_SERVER) throw new HttpError(400, `O servidor já tem ${MAX_GAMES_PER_SERVER} jogos, o máximo. Apague algum antes.`);
    if (Number(stats?.mine ?? 0) >= MAX_GAMES_PER_MEMBER) throw new HttpError(400, `Você já enviou ${MAX_GAMES_PER_MEMBER} jogos neste servidor, o máximo por pessoa.`);
    if (Number(stats?.bytes ?? 0) + unpacked.size > MAX_SERVER_GAME_BYTES) {
      throw new HttpError(400, `Os jogos do servidor passariam de ${MAX_SERVER_GAME_BYTES / 1024 / 1024} MB. Apague algum antes.`);
    }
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
