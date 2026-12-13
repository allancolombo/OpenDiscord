import { integrationKeySnapshot } from './integrationSecrets.js';
import { q, tx } from './db.js';
import { DEAL_SHOPS, dealFingerprint, fetchGameDeals, formatGameDeal, gameDealEmbeds, type GameDeal } from './dealProvider.js';
import { getMessage } from './repo.js';
import { emitToChannel } from './realtime.js';

export const DEAL_INTERVAL = 60 * 60 * 1000;
export const DEAL_REPEAT_AFTER = 7 * 24 * DEAL_INTERVAL;
export interface DealFeed {
  server_id: string; channel_id: string; enabled: boolean; min_cut: number; revision: number;
  next_check_at: number; last_attempt_at: number | null; last_check_at: number | null; last_error: string | null;
}
// Compartilha consultas entre servidores e entre atualizações manuais por 15 minutos.
const cache = new Map<string, { until: number; promise: Promise<GameDeal[]> }>();
function loadDeals(minCut: number, snapshot: { key: string; revision: string }) {
  const cacheId = `${snapshot.revision}:${minCut}`;
  for (const [id, entry] of cache) if (entry.until <= Date.now()) cache.delete(id);
  const hit = cache.get(cacheId);
  if (hit && hit.until > Date.now()) return hit.promise;
  const promise = fetchGameDeals(snapshot.key, minCut).catch((err) => { cache.delete(cacheId); throw err; });
  cache.set(cacheId, { until: Date.now() + 15 * 60_000, promise });
  return promise;
}

/** Claim persistente: várias instâncias/reinícios não publicam o mesmo ciclo. */
export async function checkGameDeals(serverId: string, manual = false): Promise<{ posted: number; checked: boolean }> {
  const snapshot = await integrationKeySnapshot();
  if (!snapshot) return { posted: 0, checked: false };
  const now = Date.now();
  const feed = await q.one<DealFeed>(
    `UPDATE game_deal_feeds SET last_attempt_at = $2, next_check_at = $3
     WHERE server_id = $1 AND enabled AND
       ${manual ? '(last_attempt_at IS NULL OR last_attempt_at <= $4)' : 'next_check_at <= $2'} RETURNING *`,
    ...(manual ? [serverId, now, now + DEAL_INTERVAL, now - 5 * 60_000] : [serverId, now, now + DEAL_INTERVAL]),
  );
  if (!feed) return { posted: 0, checked: false };
  try {
    const deals = await loadDeals(feed.min_cut, snapshot);
    const posted = await tx(async (t) => {
      // Trocar/remover a chave invalida consultas e cache da revisão antiga, inclusive em outras instâncias.
      const secret = await t.one<{ revision: string; ciphertext: string | null }>("SELECT revision, ciphertext FROM integration_secrets WHERE provider = 'itad' FOR SHARE");
      if (secret ? secret.revision !== snapshot.revision || secret.ciphertext === null : snapshot.revision !== 'environment') return [];
      const current = await t.one<DealFeed>('SELECT * FROM game_deal_feeds WHERE server_id = $1 FOR UPDATE', serverId);
      if (!current?.enabled || current.revision !== feed.revision || current.channel_id !== feed.channel_id) return [];
      const ids: number[] = [];
      for (const shop of DEAL_SHOPS) {
        let count = 0;
        for (const game of deals.filter((g) => g.deal.shop.id === shop.id)) {
          // Uma oferta que expirou durante a consulta não deve ser enviada.
          if (game.deal.expiry && Date.parse(game.deal.expiry) <= Date.now()) continue;
          const claimed = await t.one(
            `INSERT INTO game_deal_posts (server_id, fingerprint, posted_at) VALUES ($1,$2,$3)
             ON CONFLICT (server_id, fingerprint) DO UPDATE SET posted_at = EXCLUDED.posted_at
             WHERE game_deal_posts.posted_at <= $4 RETURNING 1`,
            serverId, dealFingerprint(game), now, now - DEAL_REPEAT_AFTER,
          );
          if (!claimed) continue;
          const message = await t.one<{ id: number }>(
            `INSERT INTO messages (channel_id, author_id, content, created_at, reply_mention, webhook_id, webhook_name, embeds)
             VALUES ($1,NULL,$2,$3,FALSE,$4,'Promoções de jogos',$5::jsonb) RETURNING id`,
            current.channel_id, formatGameDeal(game), Date.now(), `game-deals:${serverId}`, JSON.stringify(gameDealEmbeds(game)),
          );
          ids.push(message!.id);
          if (++count >= 3) break;
        }
      }
      await t.run('UPDATE game_deal_feeds SET last_check_at = $2, last_error = NULL WHERE server_id = $1', serverId, Date.now());
      await t.run('DELETE FROM game_deal_posts WHERE server_id = $1 AND posted_at < $2', serverId, now - DEAL_REPEAT_AFTER);
      return ids;
    });
    for (const id of posted) {
      // A mensagem já está persistida; falha no socket não deve repetir a publicação.
      try {
        const message = await getMessage(id);
        if (message) await emitToChannel(serverId, feed.channel_id, 'message:new', message);
      } catch { console.error('[promoções] falha ao avisar clientes da mensagem', id); }
    }
    return { posted: posted.length, checked: true };
  } catch (err) {
    const message = err instanceof Error && /^(IsThereAnyDeal|A IsThereAnyDeal|Não foi possível consultar|Resposta inválida)/.test(err.message)
      ? err.message : 'Falha ao publicar promoções. Nova tentativa em uma hora.';
    await q.run('UPDATE game_deal_feeds SET last_error = $2 WHERE server_id = $1 AND revision = $3', serverId, message, feed.revision);
    throw new Error(message);
  }
}

export function startGameDeals() {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const rows = await q.all<{ server_id: string }>('SELECT server_id FROM game_deal_feeds WHERE enabled AND next_check_at <= $1', Date.now());
      for (const row of rows) {
        try { await checkGameDeals(row.server_id); }
        catch (err) { console.error('[promoções]', (err as Error).message); }
      }
    } catch { console.error('[promoções] falha ao consultar canais configurados'); }
    finally { busy = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
}
