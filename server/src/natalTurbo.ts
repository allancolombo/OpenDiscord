/**
 * Presente de Natal de 2026: quem abrir o Concord no dia 25/12 (horário de Brasília) ganha 6+7 dias de
 * Turbo, uma vez por conta. Quem já tem Turbo com prazo ganha esses dias a mais; sem prazo, nada muda.
 */
import { brt } from './badgeCalendar.js';
import { q } from './db.js';
import { addTurboDays } from './turbo.js';

/** Fica junto das respostas aos temas de presente: uma linha por pessoa garante que ninguém ganha duas vezes. */
const GIFT = 'turbo-67-2026';
export const GIFT_DAYS = 6 + 7;
export const GIFT_STARTS_AT = brt(2026, 12, 25);
/** Exclusivo: o dia 25 inteiro vale. */
export const GIFT_ENDS_AT = brt(2026, 12, 26);

export interface TurboGift {
  /** ganhou agora, neste pedido */
  granted: boolean;
  days: number;
  /** até quando vai o Turbo depois do presente (null: sem prazo) */
  until: number | null;
  /** já tinha Turbo: os dias foram somados */
  added: boolean;
  /** quanto falta (ms) para o dia começar; 0 depois que começou */
  startsIn: number;
}

export const giftOpen = (now: number) => now >= GIFT_STARTS_AT && now < GIFT_ENDS_AT;

export async function claimTurboGift(userId: string, now = Date.now()): Promise<TurboGift> {
  const none: TurboGift = { granted: false, days: GIFT_DAYS, until: null, added: false, startsIn: Math.max(0, GIFT_STARTS_AT - now) };
  if (!giftOpen(now)) return none;
  const user = await q.one<{ is_bot: boolean }>('SELECT is_bot FROM users WHERE id = $1 AND deleted_at IS NULL', userId);
  if (!user || user.is_bot) return none;
  const result = await addTurboDays(userId, GIFT_DAYS, 'Presente de Natal: 6+7 dias', async (t) => {
    const first = await t.run(
      'INSERT INTO theme_claims (user_id, theme, kept, decided_at) VALUES ($1, $2, TRUE, $3) ON CONFLICT DO NOTHING',
      userId, GIFT, now,
    );
    return first > 0;
  });
  return result ? { ...none, granted: true, until: result.until, added: !result.isNew } : none;
}
