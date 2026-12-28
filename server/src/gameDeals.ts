/**
 * Promoções de jogos: uma consulta só, por hora, para o Concord inteiro. As ofertas ficam em
 * game_deals com a origem (provider + loja); cada servidor com a opção ligada lê dessa tabela.
 * Nada vira mensagem: o canal de promoções não acende "não lido" nem notifica.
 */
import { integrationKeySnapshot } from './integrationSecrets.js';
import { q, tx } from './db.js';
import { DEAL_SHOPS, dealFingerprint, fetchGameDeals, gameDealImage } from './dealProvider.js';

export const DEAL_INTERVAL = 60 * 60 * 1000;
/** Consultas pedidas por pessoas ("Consultar agora", ligar a opção) respeitam este intervalo, no app todo. */
export const DEAL_MANUAL_INTERVAL = 5 * 60_000;
/** Oferta que some e volta depois desse tempo aparece de novo no topo. */
export const DEAL_REPEAT_AFTER = 7 * 24 * DEAL_INTERVAL;
/** Quanto tempo uma oferta encerrada fica guardada na tabela. */
export const DEAL_KEEP = 90 * 24 * DEAL_INTERVAL;
const PROVIDER = 'itad';

export interface DealFeed { server_id: string; channel_id: string; enabled: boolean; min_cut: number }
export interface DealSource {
  provider: string; next_check_at: number; last_attempt_at: number | null; last_check_at: number | null;
  last_min_cut: number | null; last_error: string | null;
}

export const dealSource = async () => (await q.one<DealSource>('SELECT * FROM game_deal_sources WHERE provider = $1', PROVIDER))!;

/** Consulta as lojas e atualiza a tabela central. O UPDATE inicial reserva a vez entre instâncias e reinícios. */
export async function refreshGameDeals(manual = false): Promise<{ added: number; checked: boolean }> {
  const skipped = { added: 0, checked: false };
  const snapshot = await integrationKeySnapshot();
  if (!snapshot) return skipped;
  // O menor desconto pedido por algum servidor; cada um filtra o seu na leitura.
  const min = (await q.one<{ cut: number | null }>('SELECT min(min_cut) AS cut FROM game_deal_feeds WHERE enabled'))?.cut ?? null;
  if (min === null) return skipped;
  const now = Date.now();
  const claimed = await q.one(
    `UPDATE game_deal_sources SET last_attempt_at = $2, next_check_at = $3
      WHERE provider = $1 AND ${manual ? '(last_attempt_at IS NULL OR last_attempt_at <= $4)' : 'next_check_at <= $2'} RETURNING 1`,
    ...(manual ? [PROVIDER, now, now + DEAL_INTERVAL, now - DEAL_MANUAL_INTERVAL] : [PROVIDER, now, now + DEAL_INTERVAL]),
  );
  if (!claimed) return skipped;
  try {
    const deals = await fetchGameDeals(snapshot.key, min);
    const added = await tx(async (t) => {
      // Trocar ou remover a chave durante a consulta descarta o resultado, inclusive em outras instâncias.
      const secret = await t.one<{ revision: string; ciphertext: string | null }>("SELECT revision, ciphertext FROM integration_secrets WHERE provider = 'itad' FOR SHARE");
      if (secret ? secret.revision !== snapshot.revision || secret.ciphertext === null : snapshot.revision !== 'environment') return null;
      await t.one('SELECT 1 FROM game_deal_sources WHERE provider = $1 FOR UPDATE', PROVIDER);
      let count = 0;
      for (const game of deals) {
        const d = game.deal;
        const row = await t.one<{ fresh: boolean }>(
          `INSERT INTO game_deals (fingerprint, provider, shop_id, game_id, title, price_cents, regular_cents, cut,
                                   voucher, expires_at, url, image, first_seen_at, last_seen_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)
           ON CONFLICT (fingerprint) DO UPDATE SET
             title = EXCLUDED.title, regular_cents = EXCLUDED.regular_cents, cut = EXCLUDED.cut,
             expires_at = EXCLUDED.expires_at, url = EXCLUDED.url, image = EXCLUDED.image,
             first_seen_at = CASE WHEN game_deals.last_seen_at <= $14 THEN EXCLUDED.first_seen_at ELSE game_deals.first_seen_at END,
             last_seen_at = EXCLUDED.last_seen_at
           RETURNING first_seen_at = $13 AS fresh`,
          dealFingerprint(game), PROVIDER, d.shop.id, game.id, game.title,
          Math.round(d.price.amount * 100), Math.round(d.regular.amount * 100), Math.round(d.cut),
          d.voucher ?? null, d.expiry ? Date.parse(d.expiry) : null, d.url, gameDealImage(game), now, now - DEAL_REPEAT_AFTER,
        );
        if (row?.fresh) count++;
      }
      await t.run('UPDATE game_deal_sources SET last_check_at = $2, last_min_cut = $3, last_error = NULL WHERE provider = $1', PROVIDER, now, min);
      await t.run('DELETE FROM game_deals WHERE provider = $1 AND last_seen_at < $2', PROVIDER, now - DEAL_KEEP);
      return count;
    });
    return added === null ? skipped : { added, checked: true };
  } catch (err) {
    const message = err instanceof Error && /^(IsThereAnyDeal|A IsThereAnyDeal|Não foi possível consultar|Resposta inválida)/.test(err.message)
      ? err.message : 'Falha ao atualizar as promoções. Nova tentativa em uma hora.';
    await q.run('UPDATE game_deal_sources SET last_error = $2 WHERE provider = $1 AND last_attempt_at = $3', PROVIDER, message, now);
    throw new Error(message);
  }
}

/**
 * Um servidor ligou a opção ou mudou o desconto. Se a última consulta já cobre o pedido, ele só lê a
 * tabela; senão adianta a próxima consulta, sem passar do limite das consultas manuais.
 */
export async function requestDealsFor(minCut: number) {
  await q.run(
    `UPDATE game_deal_sources SET next_check_at = LEAST(next_check_at, COALESCE(last_attempt_at + $2, 0))
      WHERE provider = $1 AND (last_check_at IS NULL OR last_min_cut > $3)`,
    PROVIDER, DEAL_MANUAL_INTERVAL, minCut,
  );
}

interface DealRow {
  id: number; provider: string; shop_id: number; title: string; price_cents: number; regular_cents: number; cut: number;
  voucher: string | null; expires_at: number | null; url: string; image: string | null; first_seen_at: number;
}

/** Ofertas vistas na última consulta que deu certo, com o desconto do servidor e ainda dentro da validade. */
export async function currentDeals(minCut: number) {
  const rows = await q.all<DealRow>(
    `SELECT d.* FROM game_deals d JOIN game_deal_sources s ON s.provider = d.provider
      WHERE d.last_seen_at >= s.last_check_at AND d.cut >= $1 AND (d.expires_at IS NULL OR d.expires_at > $2)
      ORDER BY d.first_seen_at DESC, d.cut DESC, d.id`,
    minCut, Date.now(),
  );
  return rows.map((d) => ({
    id: d.id, source: d.provider, shop: DEAL_SHOPS.find((s) => s.id === d.shop_id)?.name ?? 'Loja', title: d.title,
    priceCents: d.price_cents, regularCents: d.regular_cents, cut: d.cut, voucher: d.voucher,
    expiresAt: d.expires_at, url: d.url, image: d.image, firstSeenAt: d.first_seen_at,
  }));
}

export function startGameDeals() {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await refreshGameDeals(); }
    catch (err) { console.error('[promoções]', (err as Error).message); }
    finally { busy = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
}
