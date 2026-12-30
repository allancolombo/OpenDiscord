/**
 * A entrada de cada tema de jogo: ao escolher um em Aparência e acessibilidade, uma cena curta cobre a tela
 * e sai mostrando o app já vestido. O desenho fica em themeFx.css, junto com as outras animações dos temas.
 */
import { calm } from './motion';

/** frase da cena e quantas peças soltas ela usa */
const SCENES: Record<string, { text: string; pieces: number }> = {
  deadlock: { text: 'Ao trabalho!', pieces: 12 },
  cs2: { text: 'Go! Go! Go!', pieces: 12 },
  valorant: { text: 'Agente escolhido', pieces: 6 },
  lol: { text: 'Tropas liberadas', pieces: 18 },
  minecraft: { text: 'Mundo carregado!', pieces: 60 },
  natal: { text: 'Ho ho ho!', pieces: 26 },
};
const LENGTH = 1700;

export function playThemeIntro(id: string) {
  const scene = SCENES[id];
  document.querySelector('.theme-intro')?.remove();
  if (!scene || calm()) return;
  const box = document.createElement('div');
  box.className = 'theme-intro';
  box.dataset.scene = id;
  box.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < scene.pieces; i++) {
    const p = document.createElement('i');
    p.style.setProperty('--i', String(i));
    p.style.setProperty('--x', `${Math.round(Math.random() * 100)}%`);
    p.style.setProperty('--y', `${Math.round(Math.random() * 100)}%`);
    p.style.setProperty('--r', String(Math.random().toFixed(2)));
    box.append(p);
  }
  const b = document.createElement('b');
  b.className = `${id}-title`;
  b.textContent = scene.text;
  box.append(b);
  document.body.append(box);
  setTimeout(() => box.remove(), LENGTH);
}
