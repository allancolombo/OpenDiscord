/**
 * "6, 7!": o presente de 25/12. O logo pesa um 6 e um 7 nas mãos, um sobe e o outro desce, como no meme.
 * Clicar no palco repete a entrada. Tudo desenhado aqui; com menos movimento, os dois ficam parados.
 */
import { useEffect, useRef, useState } from 'react';
import { cannons } from '../party';
import { closeModal, openModal } from '../state';
import { LiveLogo } from './LiveLogo';
import { Modal } from './Modals';
import './turbo67.css';

const SIX = 'M15-33C-6-27-19-9-19 11A19 19 0 1 0 0-8C-9-8-16-3-19 6';
const SEVEN = 'M-21-31H20L-7 31';

/** Braço, luva e número de um lado. O grupo gira no ombro; o número fica em pé. */
function Side({ digit, path }: { digit: '6' | '7'; path: string }) {
  const flip = digit === '6' ? -1 : 1;
  return (
    <g className={`t67-side t67-${digit}`}>
      <g className="t67-arm">
        <path className="t67-ink" d={`M0 0Q${36 * flip} 34 ${84 * flip} 14`} strokeWidth="19" />
        <path className="t67-sleeve" d={`M0 0Q${36 * flip} 34 ${84 * flip} 14`} strokeWidth="11" />
        <g transform={`translate(${96 * flip} 8) scale(${flip} 1)`}>
          {/* mão aberta para cima: polegar perto do corpo, dedos na ponta */}
          <path className="t67-glove" d="M-18 2C-18 15-4 21 10 20C28 19 42 11 43 0C43-7 34-8 31-2C28 2 24 3 19 3H4C-1 3-2-1-4-7C-7-14-17-11-16-4Z" />
          <path className="t67-crease" d="M20 10C27 9 32 6 35 2M14 14C22 14 29 12 34 9" />
        </g>
        <g transform={`translate(${108 * flip} -42)`}>
          <g className="t67-digit">
            <path className="t67-ink" d={path} strokeWidth="27" />
            <path className="t67-fill" d={path} strokeWidth="16" />
            <path className="t67-shine" d={path} strokeWidth="4" />
          </g>
        </g>
      </g>
    </g>
  );
}

export function Turbo67Modal({ until, added }: { until: number | null; added: boolean }) {
  const [round, setRound] = useState(0);
  const stage = useRef<HTMLButtonElement>(null);
  // O confete sai quando a conta fecha, no "= 13".
  useEffect(() => {
    const t = window.setTimeout(() => {
      const box = stage.current?.closest('.modal')?.getBoundingClientRect();
      if (box) cannons(box);
    }, 2150);
    return () => window.clearTimeout(t);
  }, [round]);

  const day = until === null ? '' : new Date(until).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
  return (
    <Modal title="Feliz Natal! 6+7 dias de Turbo" className="turbo67">
      <button type="button" className="t67-stage" ref={stage} key={round} onClick={() => setRound((n) => n + 1)} aria-label="6, 7! Tocar de novo">
        <span className="t67-rays" />
        <svg viewBox="-190 -112 380 224" aria-hidden>
          <g transform="translate(-34 26)"><Side digit="6" path={SIX} /></g>
          <g transform="translate(34 26)"><Side digit="7" path={SEVEN} /></g>
        </svg>
        <span className="t67-logo"><LiveLogo dance /></span>
      </button>
      <p className="t67-sum" aria-label="6 mais 7 é igual a 13 dias de Turbo">
        <b className="six">6</b>
        <i>+</i>
        <b className="seven">7</b>
        <i>=</i>
        <strong>13 dias</strong>
      </p>
      <p className="t67-text">
        {until === null
          ? 'Seu Turbo já não tem prazo, então fica o meme de presente.'
          : added
            ? `Somamos 13 dias ao Turbo que você já tinha. Agora ele vai até ${day}.`
            : `O Turbo já está ligado e vai até ${day}. É de graça e termina sozinho.`}
      </p>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={() => openModal({ type: 'voiceSettings', tab: 'turbo' })}>
          Ver meu Turbo
        </button>
        <button type="button" className="btn primary" onClick={closeModal} autoFocus>
          6, 7!
        </button>
      </div>
    </Modal>
  );
}
