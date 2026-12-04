/** B2: regras das aplicações que outras partes do servidor também usam (ex.: excluir a conta do dono). */
import { forgetBot } from './bots.js';
import { q, tx } from './db.js';
import { deleteMedia } from './media.js';
import { removeMember } from './membership.js';
import * as rt from './realtime.js';
import { getUser } from './repo.js';

/**
 * Apaga a aplicação: o bot sai de todos os servidores (o cargo dele vai junto), o token para de valer
 * e a conta do bot vira "Bot excluído" (as mensagens antigas continuam, como numa conta excluída).
 */
export async function deleteApplication(botId: string) {
  for (const s of await q.all<{ server_id: string }>('SELECT server_id FROM members WHERE user_id = $1', botId)) {
    await removeMember(s.server_id, botId, 'leave');
  }
  const user = await getUser(botId);
  await tx(async (t) => {
    await t.run('DELETE FROM applications WHERE id = $1', botId);
    await t.run(
      `UPDATE users SET username = $2, display_name = 'Bot excluído', avatar_id = NULL, avatar_color = '#747f8d',
              cs_text = NULL, cs_emoji = NULL, cs_expires = NULL, deleted_at = $3
        WHERE id = $1`,
      botId,
      `bot_excluido_${botId.replace(/-/g, '').slice(0, 12)}`,
      Date.now(),
    );
    await deleteMedia(t, user?.avatar_id ?? null);
  });
  forgetBot(botId);
  rt.disconnectUser(botId);
}

/** A5: quem exclui a conta leva junto as próprias aplicações. */
export async function deleteApplicationsOf(ownerId: string) {
  for (const a of await q.all<{ id: string }>('SELECT id FROM applications WHERE owner_id = $1', ownerId)) {
    await deleteApplication(a.id);
  }
}
