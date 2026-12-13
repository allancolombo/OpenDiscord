import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Embed } from './linkPreview.js';

// IDs publicados por /service/shops/v1?country=BR.
export const DEAL_SHOPS = [{ id: 61, name: 'Steam' }, { id: 50, name: 'Nuuvem' }, { id: 16, name: 'Epic Games' }] as const;
const money = z.object({ amount: z.number().finite().nonnegative(), currency: z.literal('BRL') });
const item = z.object({
  id: z.string().uuid(), title: z.string().trim().min(1).max(500),
  // Metadados opcionais: uma imagem inválida nunca deve descartar a oferta.
  assets: z.object({
    banner600: z.unknown().optional(), banner400: z.unknown().optional(),
    banner300: z.unknown().optional(), banner145: z.unknown().optional(), boxart: z.unknown().optional(),
  }).catch({}).optional(),
  deal: z.object({
    shop: z.object({ id: z.number().int() }), price: money, regular: money,
    cut: z.number().min(0).max(100), voucher: z.string().max(100).nullish(),
    expiry: z.string().datetime({ offset: true }).nullish(),
    url: z.string().url().max(2048).refine((value) => {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    }),
  }),
});
export type GameDeal = z.infer<typeof item>;

/** Usa somente imagens da CDN oficial, referentes ao mesmo jogo, sem repassar a chave da API. */
export function gameDealImage(game: GameDeal): string | null {
  for (const candidate of [game.assets?.banner600, game.assets?.banner400, game.assets?.banner300, game.assets?.banner145, game.assets?.boxart]) {
    if (typeof candidate !== 'string' || candidate.length > 2048) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol !== 'https:' || url.hostname !== 'assets.isthereanydeal.com' || url.port || url.username || url.password) continue;
      if (!url.pathname.startsWith(`/${game.id}/`) || !/\/(?:banner(?:600|400|300|145)|boxart)\.(?:png|jpe?g|webp|avif)$/i.test(url.pathname)) continue;
      return url.href;
    } catch { /* tenta o próximo tamanho ou a capa */ }
  }
  return null;
}

export function gameDealEmbeds(game: GameDeal): Embed[] {
  const image = gameDealImage(game);
  if (!image) return [];
  return [{ url: game.deal.url, siteName: DEAL_SHOPS.find((s) => s.id === game.deal.shop.id)!.name,
    title: game.title, description: null, image, largeImage: true, color: null }];
}

export async function fetchGameDeals(key: string, minCut: number, fetcher: typeof fetch = fetch, now = Date.now()): Promise<GameDeal[]> {
  const deals: GameDeal[] = [];
  // Uma consulta por loja evita que os descontos de uma delas escondam as outras.
  for (const shop of DEAL_SHOPS) {
    let response: Response;
    try {
      response = await fetcher('https://api.isthereanydeal.com/deals/v2', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'ITAD-API-Key': key },
        body: JSON.stringify({ country: 'BR', shops: [shop.id], limit: 60, sort: '-cut', nondeals: false, filter: { cut: { min: minCut, max: null } } }),
        signal: AbortSignal.timeout(10_000), redirect: 'error',
      });
    } catch { throw new Error('Não foi possível consultar a IsThereAnyDeal. Nova tentativa em uma hora.'); }
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403
      ? 'A IsThereAnyDeal recusou a chave de API. Confira ITAD_API_KEY no servidor.'
      : `IsThereAnyDeal indisponível (HTTP ${response.status}). Nova tentativa em uma hora.`);
    const payload = z.object({ list: z.array(z.unknown()).max(200) }).safeParse(await response.json().catch(() => null));
    if (!payload.success) throw new Error('Resposta inválida da IsThereAnyDeal.');
    for (const raw of payload.data.list) {
      const parsed = item.safeParse(raw);
      if (!parsed.success) continue;
      const game = parsed.data;
      const d = game.deal;
      if (d.shop.id !== shop.id || d.cut < minCut || d.price.amount >= d.regular.amount) continue;
      if (d.expiry && Date.parse(d.expiry) <= now) continue;
      deals.push(game);
    }
  }
  return deals;
}

export function dealFingerprint(game: GameDeal): string {
  return createHash('sha256').update(JSON.stringify([game.id, game.deal.shop.id, game.deal.price.amount, game.deal.voucher ?? null])).digest('hex');
}

// Conteúdo externo não pode produzir menções ou formatação nas mensagens do bot.
const plain = (s: string) => s.replace(/[\\`*_~|<>#[\]()@\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
const brl = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
export function formatGameDeal(game: GameDeal): string {
  const d = game.deal;
  const shop = DEAL_SHOPS.find((s) => s.id === d.shop.id)!.name;
  return [
    `**${plain(game.title)}** · ${shop}`,
    `~~${brl(d.regular.amount)}~~ → **${d.price.amount === 0 ? 'GRÁTIS' : brl(d.price.amount)}** (−${d.cut}%)`,
    ...(d.voucher ? [`Cupom: **${plain(d.voucher)}**`] : []),
    ...(d.expiry ? [`Até <t:${Math.floor(Date.parse(d.expiry) / 1000)}:f>`] : []),
    `[Ver oferta](${new URL(d.url).href.replace(/[()[\]<>]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})`,
    'Fonte: [IsThereAnyDeal](https://isthereanydeal.com/) · Confira o preço e a ativação na loja.',
  ].join('\n');
}
