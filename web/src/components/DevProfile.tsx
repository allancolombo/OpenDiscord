/**
 * Perfil de quem tem a insígnia Desenvolvedor do Concord: abre torto e desalinhado, como uma tela
 * ainda em construção (grade, medidas, letra de código, faixa de obra), e depois de uns segundos o
 * cursor da própria pessoa arrasta tudo para o lugar. É só aparência: os botões funcionam o tempo
 * todo. Quem pediu menos movimento no sistema vê o perfil normal.
 */
import { useEffect, useState } from 'react';
import type { UserProfile } from '../types';
import { cls } from '../util';
import './DevProfile.css';

export type DevIntro = 'off' | 'crooked' | 'fixing';

const CROOKED_MS = 4600;
const FIXING_MS = 1700;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A fase da abertura. Toca uma vez cada vez que o perfil é aberto, contando de quando ele fica pronto. */
export function useDevIntro(userId: string, profile: UserProfile | null | undefined, ready: boolean): DevIntro {
  const [still] = useState(reducedMotion);
  const active = !still && !!profile?.badges.some((b) => b.id === 'creator' && !b.hidden);
  const [state, setState] = useState<{ id: string; phase: DevIntro }>({ id: userId, phase: 'crooked' });
  const playing = active && ready;
  useEffect(() => {
    if (!playing) return;
    setState({ id: userId, phase: 'crooked' });
    const fix = setTimeout(() => setState({ id: userId, phase: 'fixing' }), CROOKED_MS);
    const end = setTimeout(() => setState({ id: userId, phase: 'off' }), CROOKED_MS + FIXING_MS);
    return () => {
      clearTimeout(fix);
      clearTimeout(end);
    };
  }, [userId, playing]);
  if (!active) return 'off';
  return state.id === userId ? state.phase : 'crooked';
}

export const devIntroClass = (phase: DevIntro) => (phase === 'crooked' ? 'devp' : phase === 'fixing' ? 'devp-fix' : undefined);

/** O que fica por cima do cartão enquanto ele está torto: grade, terminal, faixa de obra e o cursor. */
export function DevIntroOverlay({ phase, username }: { phase: DevIntro; username: string }) {
  if (phase === 'off') return null;
  return (
    <div className={cls('devp-overlay', phase === 'fixing' && 'fixing')} aria-hidden>
      <div className="devp-grid" />
      <div className="devp-term">
        <span>&gt; concord abrir @{username}</span>
        <span className="warn">! foto 34px fora da grade</span>
        <span className="warn">! cartão torto: -3.2deg</span>
        <span className="ok">✓ tudo no lugar</span>
      </div>
      <div className="devp-tape">
        <span>EM CONSTRUÇÃO • EM CONSTRUÇÃO • EM CONSTRUÇÃO • EM CONSTRUÇÃO</span>
      </div>
      <div className="devp-cursor">
        <svg viewBox="0 0 20 22" width="20" height="22">
          <path d="M3 2L17 11.5L10.5 12.8L7.2 19Z" fill="#ff4f9d" stroke="#ffffff" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
        <b>{username}</b>
      </div>
    </div>
  );
}
