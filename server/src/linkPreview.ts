/**
 * Prévia de links (M7): busca título, descrição e imagem das páginas citadas numa
 * mensagem e guarda o resultado na própria mensagem.
 *
 * Segurança (o servidor faz pedidos para endereços escolhidos por qualquer pessoa):
 * - só http/https, nas portas 80, 443, 8080 e 8443;
 * - o nome é resolvido aqui e TODOS os IPs precisam ser públicos; a conexão usa o IP
 *   já verificado (sem segunda resolução, o que evita "DNS rebinding");
 * - cada redirecionamento passa pela mesma verificação (no máximo 4);
 * - tempo total de 6 s, no máximo 1 MB lido, só HTML.
 */
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { LINK_PREVIEW_ALLOW_PRIVATE, LINK_PREVIEWS, PUBLIC_URL } from './config.js';
import { q } from './db.js';

export interface Embed {
  url: string;
  siteName: string | null;
  title: string | null;
  description: string | null;
  image: string | null;
  /** imagem grande (abaixo) ou miniatura (ao lado) */
  largeImage: boolean;
  color: string | null;
}

const MAX_LINKS = 3;
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 4;
const ALLOWED_PORTS = new Set(['', '80', '443', '8080', '8443']);
const CACHE_OK_MS = 24 * 60 * 60_000;
const CACHE_FAIL_MS = 60 * 60_000;
const IMAGE_URL = /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i;
/** Imagem guardada no Concord (`/api/media/<id>`): o app já mostra como imagem (Markdown.tsx). */
const MEDIA_URL = /^https?:\/\/[^/?#]+\/api\/media\/[A-Za-z0-9_-]+\/?(\?[^#]*)?$/i;

// ---------------------------------------------------------------------------
// Endereços que o servidor nunca acessa
// ---------------------------------------------------------------------------

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
  ['100::', 64],
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

/** IP público? (IPv6 com IPv4 embutido — ::ffff:a.b.c.d, 64:ff9b::a.b.c.d — é checado pelo IPv4.) */
export function isPublicIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  if (v !== 6) return false;
  const lower = ip.toLowerCase();
  const embedded = /^(?:::ffff:|::ffff:0:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (embedded) return isPublicIp(embedded[1]!);
  const hexV4 = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hexV4) {
    const a = parseInt(hexV4[1]!, 16);
    const b = parseInt(hexV4[2]!, 16);
    return isPublicIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`);
  }
  return !blocked.check(ip, 'ipv6');
}

async function resolvePublic(hostname: string): Promise<{ address: string; family: number }> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i.test(host) && !LINK_PREVIEW_ALLOW_PRIVATE) {
    throw new Error('endereço interno');
  }
  const addrs = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true, verbatim: true });
  if (!addrs.length) throw new Error('sem endereço');
  if (!LINK_PREVIEW_ALLOW_PRIVATE && addrs.some((a) => !isPublicIp(a.address))) throw new Error('endereço interno');
  return addrs[0]!;
}

// ---------------------------------------------------------------------------
// Busca
// ---------------------------------------------------------------------------

interface Fetched {
  url: string;
  contentType: string;
  body: Buffer;
}

function requestOnce(
  url: URL,
  ip: { address: string; family: number },
  deadline: number,
  opts: { headersOnly?: boolean; userAgent?: string } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        // Conecta no IP já verificado; o nome continua indo no Host e no SNI. O Node 20+ pede a
        // lista de endereços (all: true, para tentar IPv4 e IPv6); devolver um só dava
        // "Invalid IP address: undefined" em todo site com nome.
        lookup: (_h, o, cb) => {
          if ((o as { all?: boolean }).all) (cb as (e: null, a: { address: string; family: number }[]) => void)(null, [ip]);
          else (cb as (e: null, a: string, f: number) => void)(null, ip.address, ip.family);
        },
        headers: {
          'User-Agent': opts.userAgent ?? 'ConcordBot/1.0 (prévia de links)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.6',
        },
        timeout: Math.max(1, deadline - Date.now()),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (opts.headersOnly || (status >= 300 && status < 400)) {
          // Sem ler o corpo: fecha a conexão (resume() baixaria a página inteira à toa).
          res.destroy();
          resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
          return;
        }
        const type = String(res.headers['content-type'] ?? '');
        if (status !== 200 || !/text\/html|application\/xhtml/i.test(type)) {
          res.destroy();
          resolve({ status: status === 200 ? 415 : status, headers: res.headers, body: Buffer.alloc(0) });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          chunks.push(c);
          // O <head> costuma estar no começo: ao passar do limite, usa o que já veio.
          if (size >= MAX_BYTES) res.destroy();
        });
        const done = () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks).subarray(0, MAX_BYTES) });
        res.on('end', done);
        res.on('close', done);
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('tempo esgotado')));
    req.on('error', reject);
    req.end();
  });
}

async function safeFetch(start: string): Promise<Fetched | null> {
  const deadline = Date.now() + TIMEOUT_MS;
  let url = new URL(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!/^https?:$/.test(url.protocol) || !ALLOWED_PORTS.has(url.port) || url.username || url.password) return null;
    const ip = await resolvePublic(url.hostname);
    const res = await requestOnce(url, ip, deadline);
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.location;
      if (!loc) return null;
      url = new URL(loc, url);
      continue;
    }
    if (res.status !== 200) return null;
    return { url: url.toString(), contentType: String(res.headers['content-type'] ?? ''), body: res.body };
  }
  return null;
}

/**
 * Só os cabeçalhos da página (as atividades por link conferem se o site deixa ser aberto
 * num <iframe>). Mesmas regras da prévia: endereço público, cada redirecionamento conferido.
 * Lança um erro se o site não responder.
 */
export async function probeUrl(start: string, userAgent: string): Promise<{ url: string; status: number; headers: http.IncomingHttpHeaders }> {
  const deadline = Date.now() + TIMEOUT_MS;
  let url = new URL(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!/^https?:$/.test(url.protocol) || !ALLOWED_PORTS.has(url.port) || url.username || url.password) throw new Error('endereço não aceito');
    const ip = await resolvePublic(url.hostname);
    const res = await requestOnce(url, ip, deadline, { headersOnly: true, userAgent });
    const loc = res.headers.location;
    if (res.status >= 300 && res.status < 400 && loc) {
      url = new URL(loc, url);
      continue;
    }
    return { url: url.toString(), status: res.status, headers: res.headers };
  }
  throw new Error('redirecionamentos demais');
}

// ---------------------------------------------------------------------------
// Leitura do HTML
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function decodeBody(body: Buffer, contentType: string): string {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!charset) charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString('latin1'))?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

const clean = (s: string | undefined | null, max: number) => {
  if (!s) return null;
  const v = decodeEntities(s).replace(/\s+/g, ' ').trim();
  if (!v) return null;
  return v.length > max ? `${v.slice(0, max - 1).trimEnd()}…` : v;
};

export function parsePreview(html: string, pageUrl: string): Embed | null {
  const head = html.slice(0, 300_000);
  const meta = new Map<string, string>();
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = new Map<string, string>();
    for (const a of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs.set(a[1]!.toLowerCase(), a[3] ?? a[4] ?? a[5] ?? '');
    }
    const key = (attrs.get('property') ?? attrs.get('name') ?? attrs.get('itemprop'))?.toLowerCase();
    const content = attrs.get('content');
    if (key && content !== undefined && !meta.has(key)) meta.set(key, content);
  }
  const title = clean(meta.get('og:title') ?? meta.get('twitter:title') ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1], 256);
  const description = clean(meta.get('og:description') ?? meta.get('twitter:description') ?? meta.get('description'), 350);
  const siteName = clean(meta.get('og:site_name') ?? meta.get('application-name'), 80) ?? new URL(pageUrl).hostname.replace(/^www\./, '');
  let image: string | null = null;
  const rawImage = meta.get('og:image:secure_url') ?? meta.get('og:image') ?? meta.get('og:image:url') ?? meta.get('twitter:image') ?? meta.get('twitter:image:src');
  if (rawImage) {
    try {
      const u = new URL(decodeEntities(rawImage.trim()), pageUrl);
      if (/^https?:$/.test(u.protocol) && u.toString().length <= 2048) image = u.toString();
    } catch {
      /* imagem inválida: sem imagem */
    }
  }
  const color = /^#[0-9a-f]{6}$/i.test(meta.get('theme-color') ?? '') ? meta.get('theme-color')!.toLowerCase() : null;
  if (!title && !description && !image) return null;
  return {
    url: pageUrl,
    siteName,
    title,
    description,
    image,
    largeImage: meta.get('twitter:card') === 'summary_large_image' || (!!image && !description),
    color,
  };
}

// ---------------------------------------------------------------------------
// Links da mensagem
// ---------------------------------------------------------------------------

/** Link para mensagem desta instância (M10): o app mostra um atalho próprio, sem prévia. */
function isOwnMessageLink(url: string) {
  try {
    const u = new URL(url);
    return u.host === new URL(PUBLIC_URL).host && /^\/m\/[^/]+\/[^/]+\/\d+\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

/** Endereços que ganham prévia: tira blocos de código, `<link sem prévia>` e imagens diretas. */
export function linksToPreview(content: string): string[] {
  const text = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\|\|[\s\S]*?\|\|/g, ' ') // spoiler: não revela o link
    .replace(/<https?:\/\/[^\s>]+>/g, ' ');
  const found: string[] = [];
  for (const m of text.matchAll(/\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g)) {
    const url = m[1] ?? m[2]!;
    if (IMAGE_URL.test(url) || MEDIA_URL.test(url) || found.includes(url) || url.length > 2048 || isOwnMessageLink(url)) continue;
    found.push(url);
    if (found.length >= MAX_LINKS) break;
  }
  return found;
}

let inFlight = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (inFlight >= 4) await new Promise<void>((r) => waiting.push(r));
  inFlight++;
  try {
    return await fn();
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

export async function previewFor(url: string): Promise<Embed | null> {
  const cached = await q.one<{ data: Embed | null; fetched_at: string }>('SELECT data, fetched_at FROM link_previews WHERE url = $1', url);
  if (cached && Date.now() - Number(cached.fetched_at) < (cached.data ? CACHE_OK_MS : CACHE_FAIL_MS)) return cached.data;
  let data: Embed | null = null;
  try {
    const page = await withSlot(() => safeFetch(url));
    if (page) {
      data = parsePreview(decodeBody(page.body, page.contentType), page.url);
      if (data) data.url = url;
    }
  } catch {
    data = null;
  }
  await q.run(
    `INSERT INTO link_previews (url, data, fetched_at) VALUES ($1, $2, $3)
     ON CONFLICT (url) DO UPDATE SET data = EXCLUDED.data, fetched_at = EXCLUDED.fetched_at`,
    url,
    data ? JSON.stringify(data) : null,
    Date.now(),
  );
  return data;
}

/**
 * Gera (ou refaz, após edição) as prévias de uma mensagem e avisa quando mudarem.
 * Roda em segundo plano: a mensagem aparece na hora e o cartão chega depois.
 */
export async function refreshEmbeds(messageId: number, content: string, onChange: () => Promise<void>) {
  if (!LINK_PREVIEWS) return;
  const urls = linksToPreview(content);
  const current = await q.one<{ embeds: Embed[]; embeds_suppressed: boolean }>('SELECT embeds, embeds_suppressed FROM messages WHERE id = $1', messageId);
  if (!current || current.embeds_suppressed) return;
  const embeds = (await Promise.all(urls.map((u) => previewFor(u)))).filter((e): e is Embed => !!e);
  if (JSON.stringify(embeds) === JSON.stringify(current.embeds)) return;
  const n = await q.run('UPDATE messages SET embeds = $2 WHERE id = $1 AND NOT embeds_suppressed', messageId, JSON.stringify(embeds));
  if (n) await onChange();
}
