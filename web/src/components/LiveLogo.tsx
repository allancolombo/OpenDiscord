import { useEffect, useRef } from 'react';
import { useAppearance } from '../appearance';
import logo from '../assets/logo-vivo.svg?raw';
import logoDeadlock from '../assets/logo-deadlock.svg?raw';
import logoCs2 from '../assets/logo-cs2.svg?raw';
import logoNatal from '../assets/logo-natal.svg?raw';
import logoValorant from '../assets/logo-valorant.svg?raw';
import logoLol from '../assets/logo-lol.svg?raw';
import logoMinecraft from '../assets/logo-minecraft.svg?raw';
import { calm } from '../motion';

const SKINS: Record<string, string> = { deadlock: logoDeadlock, cs2: logoCs2, valorant: logoValorant, lol: logoLol, minecraft: logoMinecraft, natal: logoNatal };

const DANCE: Keyframe[] = [
  { rotate: '0deg', scale: '1 1', easing: 'ease-out' },
  { rotate: '-5deg', scale: '1.03 0.95', offset: 0.25, easing: 'ease-in-out' },
  { rotate: '0deg', scale: '0.98 1.02', offset: 0.5, easing: 'ease-in-out' },
  { rotate: '5deg', scale: '1.03 0.95', offset: 0.75, easing: 'ease-in-out' },
  { rotate: '0deg', scale: '1 1' },
];

function piece(box: Element | null, name: string) {
  return box?.querySelector<SVGElement>(`.lg-${name}`) ?? null;
}

/** Fecha e abre os olhos. */
function blink(box: Element | null, twice = false) {
  piece(box, 'eyes')?.animate({ scale: ['1 1', '1 0.06', '1 1'] }, { duration: 190, easing: 'ease-in-out', iterations: twice ? 2 : 1 });
}

/** O "C" se encolhe, pula e cai, com as luzinhas piscando. Usado no clique e quando chega um aviso. */
export function hopLogo(box: Element | null) {
  if (calm()) return;
  // Só o desenho de sempre tem folga em cima; os dos temas dão um pulinho, para não cortar o chapéu nem o gorro.
  const roomy = !!piece(box, 'arc');
  piece(box, 'all')?.animate(
    [
      { scale: '1 1', translate: '0 0', easing: 'ease-out' },
      { scale: '1.1 0.86', translate: '0 0', offset: 0.18, easing: 'cubic-bezier(0.2, 0.8, 0.4, 1)' },
      { scale: roomy ? '0.95 1.07' : '1 1', translate: roomy ? '0 -11%' : '0 -2.5%', offset: 0.48, easing: 'cubic-bezier(0.6, 0, 0.9, 0.5)' },
      { scale: '1.07 0.92', translate: '0 0', offset: 0.76, easing: 'ease-out' },
      { scale: '1 1', translate: '0 0' },
    ],
    { duration: 520, id: 'hop' },
  );
  for (const [i, name] of ['play', 'pause'].entries())
    piece(box, name)?.animate({ opacity: [1, 0.15, 1] }, { duration: 200, delay: i * 90, iterations: 2 });
}

/**
 * O logo do Concord com vida: pisca de vez em quando e, com o mouse no botão em volta (`follow`), o
 * controle e o olhar acompanham o ponteiro. Com `dance`, balança (alguém fala na chamada). As peças são as classes `lg-*` dos três desenhos (o de
 * sempre, Deadlock e Natal); as entradas e o "carregando" ficam em motion.css, por `mode`.
 * Nada roda parado: a piscada é um relógio, não uma animação sem fim. Com menos movimento, fica imóvel.
 */
export function LiveLogo({ mode, follow = false, dance = false }: { mode?: 'enter' | 'busy'; follow?: boolean; dance?: boolean }) {
  const svg = useAppearance((a) => (a.highContrast ? undefined : SKINS[a.palette])) ?? logo;
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let timer = 0;
    const next = () => {
      timer = window.setTimeout(() => {
        if (!calm()) blink(box.current, Math.random() < 0.25);
        next();
      }, 3500 + Math.random() * 6500);
    };
    next();
    return () => window.clearTimeout(timer);
  }, []);

  // Alguém fala na chamada: o "C" balança. Vai de compasso em compasso, então para sempre no lugar.
  useEffect(() => {
    if (!dance) return;
    let on = true;
    let timer = 0;
    const beat = () => {
      if (!on) return;
      const step = calm() ? undefined : piece(box.current, 'all')?.animate(DANCE, { duration: 760, id: 'dance' });
      if (step) step.onfinish = beat;
      else timer = window.setTimeout(beat, 1000);
    };
    beat();
    return () => {
      on = false;
      window.clearTimeout(timer);
    };
  }, [dance]);

  useEffect(() => {
    const target = follow && box.current?.closest('button');
    if (!target) return;
    let frame = 0;
    const pose = (stick: string, look: string) => {
      const s = piece(box.current, 'stick');
      const l = piece(box.current, 'look');
      if (s) s.style.rotate = stick;
      if (l) l.style.translate = look;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || calm()) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = target.getBoundingClientRect();
        const x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
        const y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
        // Parado, o controle já pende uns 30 graus para a direita: daí vai até o mesmo tanto para a esquerda.
        pose(`${(x * 38 - 30).toFixed(1)}deg`, `${(x * 1.6).toFixed(2)}px ${(y * 1.4).toFixed(2)}px`);
      });
    };
    const enter = () => {
      if (!calm()) blink(box.current);
    };
    const leave = () => {
      cancelAnimationFrame(frame);
      pose('', '');
    };
    const click = () => hopLogo(box.current);
    target.addEventListener('pointerenter', enter);
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerleave', leave);
    target.addEventListener('click', click);
    return () => {
      leave();
      target.removeEventListener('pointerenter', enter);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerleave', leave);
      target.removeEventListener('click', click);
    };
  }, [follow, svg]);

  return <span className="logo-img logo-live" data-mode={mode} ref={box} aria-hidden dangerouslySetInnerHTML={{ __html: svg }} />;
}
