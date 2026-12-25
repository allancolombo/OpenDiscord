import { useEffect, useRef, useState } from 'react';
import { useAppearance } from '../appearance';
import festa from '../assets/logo-natal-festa.svg';
import { startLoop, useSounds } from '../sounds';
import { useVoice } from '../voice/store';
import { hopLogo, LiveLogo } from './LiveLogo';

/** Caixinha de música por código, com canções em domínio público (Jingle Bells e Deck the Halls). */
const MUSIC = '/sounds/natal.mp3';
/** Só começa se o mouse parar no ícone: passar por cima a caminho de um servidor não toca nada. */
const WAIT = 250;

/**
 * O logo do início. No tema de Natal, deixar o mouse nele começa a festa: o "C" dança, saem notas e
 * toca a música (só para você), até o mouse sair. Sem som se os sons do app ou a "Música de Natal"
 * estiverem desligados; com menos movimento, só a música.
 * Em todos os temas, o "C" pula quando chega um aviso novo no início (`alerts`).
 */
export function HomeLogo({ alerts = 0 }: { alerts?: number }) {
  const natal = useAppearance((a) => a.palette === 'natal' && !a.highContrast);
  const still = useAppearance((a) => a.reduceMotion);
  const music = useSounds((s) => s.enabled && s.natalMusic);
  const inCall = useVoice((s) => s.status !== 'idle');
  const talking = useVoice((s) => s.status !== 'idle' && Object.values(s.speaking).some(Boolean));
  const box = useRef<HTMLSpanElement>(null);
  const [on, setOn] = useState(false);

  // O botão inteiro vale como alvo, não só o desenho.
  useEffect(() => {
    const target = box.current?.closest('button');
    if (!natal || !target) return;
    let timer = 0;
    const enter = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setOn(true), WAIT);
    };
    const leave = () => {
      window.clearTimeout(timer);
      setOn(false);
    };
    target.addEventListener('pointerenter', enter);
    target.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    return () => {
      leave();
      target.removeEventListener('pointerenter', enter);
      target.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
    };
  }, [natal]);

  const seen = useRef(alerts);
  useEffect(() => {
    if (alerts > seen.current) hopLogo(box.current);
    seen.current = alerts;
  }, [alerts]);

  // Em chamada toca bem baixinho, para não cobrir a conversa.
  useEffect(() => (on && music ? startLoop(MUSIC, inCall ? 0.3 : 1) : undefined), [on, music, inCall]);

  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    root.toggleAttribute('data-natal-party', true);
    return () => void root.toggleAttribute('data-natal-party', false);
  }, [on]);

  return (
    <>
      <span className="rail-logo" ref={box}>
        {on && !still ? <img className="logo-img" src={festa} width={30} height={30} alt="" aria-hidden draggable={false} /> : <LiveLogo follow dance={talking} />}
      </span>
      {on && !still && (
        <span className="natal-notes" aria-hidden>
          <i>♪</i>
          <i>♫</i>
          <i>♪</i>
          <i>♫</i>
        </span>
      )}
    </>
  );
}
