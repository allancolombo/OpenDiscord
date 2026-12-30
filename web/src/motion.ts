/**
 * Movimento do app: janelas, menus e avisos entram e saem; quem entra na chamada abre espaço na lista;
 * a marca do canal desliza até o canal escolhido.
 *
 * Um observador só olha o que o React põe e tira da página. Assim nenhum componente precisa atrasar o
 * próprio fechamento: o React tira o elemento na hora, e o que sai é o elemento já solto, devolvido por
 * um instante sem receber clique. O CSS da mesma família fica em motion.css e motionIcons.css.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { setReveal } from './appearance';

const OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const IN = 'cubic-bezier(0.4, 0, 1, 1)';
let spring = OUT;

/** Escala da interface neste elemento: medida na tela ÷ zoom = medida para o CSS dele. */
export const zoomOf = (el: Element) => (el as Element & { currentCSSZoom?: number }).currentCSSZoom || 1;

/** A pessoa (ou o sistema) pediu menos movimento, ou a janela não está à vista. */
export const calm = () =>
  document.hidden ||
  document.documentElement.hasAttribute('data-reduce-motion') ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// O que se move
// ---------------------------------------------------------------------------

/** Abrem por cima da tela. `grow`: crescem a partir de onde a pessoa clicou. */
const POPUPS: [selector: string, kind: 'modal' | 'viewer' | 'grow' | 'toast' | 'drop' | 'rise' | 'peek'][] = [
  ['.modal-backdrop', 'modal'],
  ['.viewer-backdrop', 'viewer'],
  ['.context-menu, .context-submenu, .menu, .pins-panel, .search-filters, .emoji-picker, .composer-picker, .profile-popout', 'grow'],
  ['.table-panel:not(.table-tools, .table-zoom, .table-empty)', 'grow'],
  ['.toast', 'toast'],
  ['.incoming-call', 'drop'],
  ['.radio-dock, .mention-suggest', 'rise'],
  ['.server-peek', 'peek'],
];
/** Ficam numa lista ou empilhadas: abrem e fecham o próprio espaço. */
const FOLDS = '.voice-user, .voice-users, .voice-panel, .offline-bar, .reply-bar, .pending-files, .upload-progress, .rail-item:not(.add, .folder, .in-folder)';
/** Aparecem com um salto curto. */
const POPS = '.reaction, .reactions, .mention-badge, .rail-mentions, .rail-badge, .channel-count, .tile, .pending-file';
/** Chegam em fila, uma logo depois da outra, quando a lista abre. */
const CASCADE = '.friend-row, .pin-item, .search-result, .badge-row-item, .settings-tab, .ov-row';
/** Mais que isto de uma vez é a tela carregando, não alguém chegando. */
const MANY = 4;

const popupKind = (el: Element) => POPUPS.find(([selector]) => el.matches(selector))?.[1];

// ---------------------------------------------------------------------------
// Entradas
// ---------------------------------------------------------------------------

let pointer: { x: number; y: number; at: number; on: Element | null } = { x: 0, y: 0, at: 0, on: null };

/** O ponto do elemento mais perto do último clique: é dali que o menu cresce. */
function originOf(el: HTMLElement) {
  if (performance.now() - pointer.at > 700) return '50% 0';
  const r = el.getBoundingClientRect();
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return `${clamp(pointer.x - r.left, r.width)}px ${clamp(pointer.y - r.top, r.height)}px`;
}

function openPopup(el: HTMLElement, kind: string, swap: boolean) {
  if (kind === 'modal') {
    const card = el.querySelector<HTMLElement>(':scope > *');
    if (!swap) el.animate({ opacity: [0, 1] }, { duration: 160, easing: 'ease-out' });
    card?.animate(
      swap ? { opacity: [0.3, 1], translate: ['0 6px', '0 0'] } : { translate: ['0 12px', '0 0'], scale: ['0.96', '1'] },
      { duration: swap ? 180 : 280, easing: swap ? OUT : spring },
    );
  } else if (kind === 'viewer') {
    if (!growFromThumb(el)) el.animate({ opacity: [0, 1] }, { duration: 160, easing: 'ease-out' });
  } else if (kind === 'grow') {
    el.style.transformOrigin = originOf(el);
    el.animate({ scale: ['0.92', '1'] }, { duration: 240, easing: spring });
    el.animate({ opacity: [0, 1] }, { duration: 100, easing: 'ease-out' });
  } else if (kind === 'drop') {
    el.animate({ translate: ['0 -24px', '0 0'], opacity: [0, 1] }, { duration: 300, easing: spring });
  } else if (kind === 'rise') {
    el.animate({ translate: ['0 14px', '0 0'], opacity: [0, 1] }, { duration: 240, easing: spring });
  } else if (kind === 'peek') {
    el.animate({ translate: ['-6px 0', '0 0'], opacity: [0, 1] }, { duration: 160, easing: OUT });
  }
}

// Imagem aberta em tela cheia: cresce da miniatura e, ao fechar, volta para ela.

/** A imagem grande encolhida e cortada até ficar igual à miniatura. */
function asThumb(big: HTMLElement, thumb: Element): Keyframe | null {
  const a = thumb.getBoundingClientRect();
  const b = big.getBoundingClientRect();
  if (!a.width || !b.width || a.bottom < 0 || a.top > window.innerHeight) return null;
  const z = zoomOf(big);
  const s = Math.max(a.width / b.width, a.height / b.height);
  const cut = (size: number, shown: number) => Math.max(0, (size - shown / s) / 2 / z);
  return {
    translate: `${(a.left + a.width / 2 - b.left - b.width / 2) / z}px ${(a.top + a.height / 2 - b.top - b.height / 2) / z}px`,
    scale: String(s),
    clipPath: `inset(${cut(b.height, a.height)}px ${cut(b.width, a.width)}px round ${8 / s}px)`,
  };
}
const FULL: Keyframe = { translate: '0 0', scale: '1', clipPath: 'inset(0px 0px round 0px)' };

const thumbOf = (big: HTMLImageElement) =>
  [...document.querySelectorAll<HTMLImageElement>('.attachment-image img')].find((x) => x.src === big.src);

/** Em volta da imagem: o fundo escurece e os botões acendem, sem deixar a imagem transparente. */
function viewerFrame(viewer: HTMLElement, open: boolean) {
  const opacity = open ? [0, 1] : [1, 0];
  for (const x of viewer.querySelectorAll(':scope > header, .viewer-nav')) x.animate({ opacity }, { duration: 160, easing: 'ease-out', fill: open ? 'none' : 'forwards' });
}

function growFromThumb(viewer: HTMLElement) {
  const big = viewer.querySelector<HTMLImageElement>('.viewer-image');
  const thumb = big && thumbOf(big);
  if (!thumb) return false;
  const since = performance.now();
  const go = () => {
    const from = performance.now() - since < 250 && asThumb(big, thumb);
    if (from) big.animate([from, FULL], { duration: 300, easing: OUT });
  };
  if (big.complete) go();
  else big.addEventListener('load', go, { once: true });
  viewer.animate({ backgroundColor: ['transparent', getComputedStyle(viewer).backgroundColor] }, { duration: 220, easing: 'ease-out' });
  viewerFrame(viewer, true);
  return true;
}

/** Imagens que já apareceram nesta sessão: voltar ao canal não as acende de novo. */
const seen = new Set<string>();
function onImage(e: Event) {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.matches('.attachment-image img, .embed-image img') || seen.has(img.src)) return;
  seen.add(img.src);
  if (!calm()) img.animate({ opacity: [0, 1] }, { duration: 220, easing: 'ease-out' });
}

const FOLDED = { height: '0px', paddingBlock: '0px', marginBlock: '0px', opacity: 0, overflow: 'hidden' };
function openSize(el: HTMLElement) {
  const s = getComputedStyle(el);
  return { height: s.height, paddingBlock: s.paddingBlock, marginBlock: s.marginBlock, opacity: s.opacity, overflow: 'hidden' };
}

function unfold(el: HTMLElement) {
  el.animate([FOLDED, openSize(el)], { duration: 200, easing: OUT });
}

/** A chamada se abre em círculo a partir do canal de voz que a pessoa clicou, na coluna ao lado. */
function openCall(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  if (r.left <= 0 || performance.now() - pointer.at > 1500 || !pointer.on?.closest('.voice-channel')) return false;
  const z = zoomOf(el);
  const [x, y] = [pointer.x - r.left, pointer.y - r.top];
  const far = Math.hypot(Math.max(-x, r.width - x), Math.max(y, r.height - y));
  const at = `at ${x / z}px ${y / z}px`;
  el.animate({ clipPath: [`circle(${Math.max(0, -x) / z}px ${at})`, `circle(${far / z}px ${at})`] }, { duration: 420, easing: 'cubic-bezier(0.3, 0, 0.1, 1)' });
  return true;
}

/** O app apareceu (abriu ou entrou na conta): as colunas chegam em sequência. */
function openApp(el: HTMLElement) {
  const from: [string, string][] = [['.rail', '-14px 0'], ['.sidebar', '-14px 0'], ['.main', '0 10px'], ['.members', '14px 0']];
  from.forEach(([selector, translate], i) => {
    el.querySelector(`:scope > ${selector}`)?.animate(
      { translate: [translate, '0 0'], opacity: [0, 1] },
      { duration: 320, delay: i * 45, easing: OUT, fill: 'backwards' },
    );
  });
}

/** Mensagem que acabou de chegar no fim da conversa. A que eu mandei só termina de acender. */
function arrive(el: HTMLElement, mine: boolean) {
  let next = el.nextElementSibling;
  while (next && !next.classList.contains('msg')) next = next.nextElementSibling;
  if (next) return;
  el.animate(mine ? { opacity: [0.55, 1] } : { translate: ['0 10px', '0 0'], opacity: [0, 1] }, { duration: 200, easing: OUT });
}

// ---------------------------------------------------------------------------
// Saídas
// ---------------------------------------------------------------------------

const ghosts = new WeakSet<Node>();
/** A rolagem se perde quando o elemento sai da página: guarda a de dentro das janelas. */
const scrolls = new WeakMap<Element, number>();

function leave(el: HTMLElement, at: MutationRecord, frames: Keyframe[] | (() => Keyframe[]), duration: number, target = el, easing = IN, around: PropertyIndexedKeyframes = { opacity: [1, 0] }) {
  const parent = at.target;
  // Recolocar um vídeo, um som ou uma página embutida faria ele recomeçar.
  if (!parent.isConnected || el.querySelector('iframe, video, audio')) return;
  ghosts.add(el);
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  el.dataset.leaving = '';
  parent.insertBefore(el, at.nextSibling?.parentNode === parent ? at.nextSibling : null);
  for (const x of [el, ...el.querySelectorAll('*')]) {
    const top = scrolls.get(x);
    if (top) x.scrollTop = top;
  }
  const to = typeof frames === 'function' ? frames() : frames;
  if (target !== el) target.animate(to, { duration, easing, fill: 'forwards' });
  const last = el.animate(target === el ? to : around, { duration, easing, fill: 'forwards' });
  last.onfinish = () => el.remove();
  // Janela escondida no meio do caminho: a animação para, mas o elemento não pode ficar.
  window.setTimeout(() => el.remove(), duration + 200);
}

function closePopup(el: HTMLElement, kind: string, at: MutationRecord) {
  if (kind === 'modal') {
    const card = el.querySelector<HTMLElement>(':scope > *') ?? el;
    leave(el, at, [{}, { translate: '0 8px', scale: '0.97' }], 130, card);
  } else if (kind === 'viewer') {
    const big = el.querySelector<HTMLImageElement>('.viewer-image-box:not(.zoomed) > .viewer-image');
    const thumb = big && thumbOf(big);
    if (thumb && big) {
      leave(el, at, () => [FULL, asThumb(big, thumb) ?? { ...FULL, scale: '0.9', opacity: 0 }], 230, big, 'cubic-bezier(0.3, 0, 0.1, 1)', { backgroundColor: 'transparent' });
      viewerFrame(el, false);
    } else leave(el, at, [{}, { opacity: 0 }], 110);
  } else if (kind === 'toast') leave(el, at, [{}, { translate: '0 10px', opacity: 0 }], 140);
  else if (kind === 'drop') leave(el, at, [{}, { translate: '0 -20px', opacity: 0 }], 160);
  else if (kind === 'rise') leave(el, at, [{}, { translate: '0 12px', opacity: 0 }], 140);
  else if (kind === 'grow') leave(el, at, [{}, { scale: '0.96', opacity: 0 }], 90);
  else leave(el, at, [{}, { opacity: 0 }], 110);
}

const fold = (el: HTMLElement, at: MutationRecord) => leave(el, at, () => [openSize(el), FOLDED], 170);

// ---------------------------------------------------------------------------
// O observador
// ---------------------------------------------------------------------------

function onMutations(records: MutationRecord[]) {
  const added: HTMLElement[] = [];
  const removed: [HTMLElement, MutationRecord][] = [];
  for (const r of records) {
    for (const n of r.addedNodes) if (n instanceof HTMLElement && n.isConnected && !ghosts.has(n)) added.push(n);
    for (const n of r.removedNodes) if (n instanceof HTMLElement && !n.isConnected && !ghosts.has(n)) removed.push([n, r]);
  }
  if ((!added.length && !removed.length) || calm()) return;

  // Uma janela no lugar da outra: o fundo escuro fica, só o cartão troca.
  const swap = added.some((el) => el.matches('.modal-backdrop')) && removed.some(([el]) => el.matches('.modal-backdrop'));
  const sent = removed.some(([el]) => el.matches('.msg.sending'));
  const arrived = added.filter((el) => el.matches('.msg'));
  const folds = added.filter((el) => el.matches(FOLDS));
  const pops = added.filter((el) => el.matches(POPS));
  const rows = added.flatMap((el) => (el.matches('.msg') ? [] : el.matches(CASCADE) ? [el] : [...el.querySelectorAll<HTMLElement>(CASCADE)]));

  for (const el of added) {
    const kind = popupKind(el);
    if (kind) openPopup(el, kind, swap);
    else if (el.matches('.app')) openApp(el);
    else if (el.matches('.main > .voice-split') && openCall(el)) continue;
    else if (el.parentElement?.matches('main.main') ? !el.matches(FOLDS) : el.matches('.sidebar > .channel-scroll')) el.animate({ opacity: [0.2, 1] }, { duration: 140, easing: OUT });
    else if (el.matches('.members, .search-panel')) el.animate({ translate: ['16px 0', '0 0'], opacity: [0, 1] }, { duration: 200, easing: OUT });
  }
  if (arrived.length < MANY) for (const el of arrived) arrive(el, sent);
  const rolls = added.filter((el) => el.matches('.table-msg'));
  if (rolls.length < MANY) for (const el of rolls) el.animate({ translate: ['0 10px', '0 0'], opacity: [0, 1] }, { duration: 200, easing: OUT });
  if (folds.length < MANY) folds.forEach(unfold);
  if (pops.length < MANY) for (const el of pops) {
    // O quadro da chamada que só mudou de lugar já está deslizando (useFlip).
    if (!el.getAnimations().length) el.animate({ scale: ['0.6', '1'], opacity: [0, 1] }, { duration: 260, easing: spring });
  }

  rows.slice(0, 12).forEach((el, i) => {
    const pop = el.matches('.badge-row-item');
    el.animate(pop ? { scale: ['0.5', '1'], opacity: [0, 1] } : { translate: ['0 8px', '0 0'], opacity: [0, 1] }, {
      duration: pop ? 280 : 200,
      delay: i * 28,
      easing: pop ? spring : OUT,
      fill: 'backwards',
    });
  });
  // Reagi agora: o emoji estoura. (Abrir uma conversa traz as reações dentro das mensagens, não soltas.)
  const mine = pops.flatMap((el) => (el.matches('.reaction.mine') ? [el] : [...el.querySelectorAll('.reaction.mine')]));
  if (mine.length === 1 && performance.now() - pointer.at < 2500) burst(mine[0]!.querySelector('.reaction-emoji'));

  const leaving = removed.filter(([el]) => el.matches(FOLDS));
  for (const [el, at] of removed) {
    const kind = popupKind(el);
    if (kind && !(kind === 'modal' && swap)) closePopup(el, kind, at);
    else if (el.matches('.splash')) leave(el, at, [{}, { opacity: 0 }], 220);
    else if (el.matches('.typing-line')) leave(el, at, [{}, { translate: '0 6px', opacity: 0 }], 140);
    else if (el.matches('.badge-notice')) leave(el, at, [{}, { translate: '24px 0', scale: '0.97', opacity: 0 }], 180);
  }
  if (leaving.length < MANY) for (const [el, at] of leaving) fold(el, at);
  for (const [el, at] of removed) {
    if (el.matches('.pending-file') && at.target.isConnected) leave(el, at, () => [{ width: getComputedStyle(el).width }, { width: '0px', paddingInline: '0px', marginInline: '0px', opacity: 0, scale: '0.8' }], 160);
  }
  // Apagaram uma mensagem: as de baixo sobem. Trocar de conversa tira todas, e aí não.
  const gone = removed.filter(([el]) => el.matches('.msg:not(.sending)'));
  if (gone.length === 1 && !arrived.length && gone[0]![1].target instanceof Element && gone[0]![1].target.querySelector(':scope > .msg')) fold(...gone[0]!);
}

// ---------------------------------------------------------------------------
// Cliques: a marca que desliza e os grupos que abrem espaço
// ---------------------------------------------------------------------------

const GLIDES = [
  { box: '.channel-scroll', item: '.channel' },
  { box: '.settings-nav', item: '.settings-tab', body: '.settings-body' },
  { box: '.friends-tabs', item: '.friends-tab', body: '.friends-body' },
  { box: '.tabs', item: '.tab' },
];
/** Abrir ou fechar um destes empurra os vizinhos: eles deslizam em vez de pular. */
const SHOVES = [
  { button: '.category-toggle', box: '.channel-scroll', items: ':scope > *' },
  { button: '.rail-item.folder', box: '.rail-list', items: ':scope > *' },
];

function glide(box: HTMLElement, from: DOMRect, to: HTMLElement) {
  const r = to.getBoundingClientRect();
  if (!r.width || !from.width || (Math.abs(r.left - from.left) < 1 && Math.abs(r.top - from.top) < 1)) return;
  const s = getComputedStyle(to);
  // Tema com desenho próprio no item escolhido (papel rasgado, fita): a marca lisa não combina.
  if (s.clipPath !== 'none' || s.backgroundImage !== 'none') return;
  const b = box.getBoundingClientRect();
  const z = zoomOf(box);
  const mark = document.createElement('i');
  mark.className = 'glide';
  mark.ariaHidden = 'true';
  ghosts.add(mark);
  Object.assign(mark.style, {
    left: `${(r.left - b.left) / z - box.clientLeft + box.scrollLeft}px`,
    top: `${(r.top - b.top) / z - box.clientTop + box.scrollTop}px`,
    width: `${r.width / z}px`,
    height: `${r.height / z}px`,
    background: s.backgroundColor,
    borderRadius: s.borderRadius,
  });
  box.append(mark);
  const duration = 220;
  to.animate({ backgroundColor: ['transparent', 'transparent'] }, { duration });
  mark.animate(
    { transform: [`translate(${(from.left - r.left) / z}px, ${(from.top - r.top) / z}px) scale(${from.width / r.width}, ${from.height / r.height})`, 'none'] },
    { duration, easing: OUT },
  ).onfinish = () => mark.remove();
  window.setTimeout(() => mark.remove(), duration + 200);
}

function onClick(e: MouseEvent) {
  const target = e.target;
  if (!(target instanceof Element) || calm()) return;
  for (const g of GLIDES) {
    const box = target.closest(g.item)?.closest<HTMLElement>(g.box);
    const before = box?.querySelector<HTMLElement>(`${g.item}.active`);
    if (!box || !before) continue;
    const from = before.getBoundingClientRect();
    // O React já trocou o item escolhido quando este quadro começa, e nada foi pintado ainda.
    requestAnimationFrame(() => {
      const now = box.isConnected ? box.querySelector<HTMLElement>(`${g.item}.active`) : null;
      if (!now || now === before) return;
      glide(box, from, now);
      if (g.body) {
        box.closest('.modal, .main')?.querySelector(g.body)?.animate({ opacity: [0, 1], translate: ['0 6px', '0 0'] }, { duration: 180, easing: OUT });
      }
    });
    return;
  }
  for (const s of SHOVES) {
    const box = target.closest(s.button)?.closest<HTMLElement>(s.box);
    if (!box) continue;
    const tops = new Map([...box.querySelectorAll(s.items)].map((el) => [el, el.getBoundingClientRect().top]));
    requestAnimationFrame(() => {
      const moved = [...tops].map(([el, top]) => [el, top - el.getBoundingClientRect().top] as const);
      for (const [el, dy] of moved) if (Math.abs(dy) > 1 && el.isConnected) el.animate({ translate: [`0 ${dy / zoomOf(el)}px`, '0 0'] }, { duration: 220, easing: OUT });
    });
    return;
  }
}

export function installMotion() {
  setReveal(reveal);
  document.addEventListener('load', onImage, true);
  spring = getComputedStyle(document.documentElement).getPropertyValue('--spring').trim() || OUT;
  new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('pointerdown', (e) => (pointer = { x: e.clientX, y: e.clientY, at: performance.now(), on: e.target instanceof Element ? e.target : null }), { capture: true, passive: true });
  document.addEventListener('click', onClick, { capture: true });
  document.addEventListener(
    'scroll',
    (e) => {
      if (e.target instanceof Element && e.target.closest('.modal-backdrop, .context-menu, .pins-panel, .profile-popout')) scrolls.set(e.target, e.target.scrollTop);
    },
    { capture: true, passive: true },
  );
}

/** O tema novo se abre em círculo a partir de onde a pessoa clicou. */
function reveal(change: () => void) {
  // Sem clique recente, quem trocou foi a conta ou o sistema: muda sem cena.
  if (!document.startViewTransition || calm() || performance.now() - pointer.at > 1500) return change();
  const { x, y } = pointer;
  const far = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  document.startViewTransition(change).ready.then(
    () => document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
      { duration: 460, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' },
    ),
    () => undefined, // outra troca veio por cima: a cor já está certa
  );
}

// ---------------------------------------------------------------------------
// Para os componentes
// ---------------------------------------------------------------------------

/** O cartão que acompanha o ponteiro ao arrastar: o próprio item, levantado e um pouco torto. */
export function liftCard(e: { dataTransfer: DataTransfer; clientX: number; clientY: number }, el: HTMLElement) {
  if (calm()) return;
  const r = el.getBoundingClientRect();
  const z = zoomOf(el);
  const holder = document.createElement('div');
  holder.className = 'drag-lift';
  holder.style.zoom = String(z);
  const card = el.cloneNode(true) as HTMLElement;
  Object.assign(card.style, { width: `${r.width / z}px`, height: `${r.height / z}px` });
  holder.append(card);
  ghosts.add(holder);
  document.body.append(holder);
  e.dataTransfer.setDragImage(holder, e.clientX - r.left + 14 * z, e.clientY - r.top + 14 * z);
  // O navegador fotografa o cartão agora; depois disso ele pode sair da página.
  window.setTimeout(() => holder.remove(), 0);
}

/**
 * Altura do ponteiro dentro do item, de 0 a 1, sem contar o espaço aberto pelo arrasto (que é a borda dele,
 * em motion.css): no espaço de cima dá negativo; no de baixo, mais de 1.
 */
export function pointerIn(e: { clientY: number; currentTarget: EventTarget }) {
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  const z = zoomOf(el);
  const top = r.top + el.clientTop * z;
  return (e.clientY - top) / (el.clientHeight * z || 1);
}

/** O item solto assenta no lugar novo. */
export function settle(selector: string) {
  requestAnimationFrame(() => {
    if (calm()) return;
    document.querySelector(selector)?.animate({ scale: ['1.06', '1'], opacity: [0.6, 1] }, { duration: 260, easing: spring });
  });
}

/** Cópias do emoji saltam de onde ele está e somem. */
export function burst(emoji: Element | null | undefined) {
  const r = emoji?.getBoundingClientRect();
  if (!emoji || !r?.width || calm()) return;
  const layer = document.createElement('div');
  layer.className = 'burst';
  layer.ariaHidden = 'true';
  Object.assign(layer.style, { left: `${r.left + r.width / 2}px`, top: `${r.top + r.height / 2}px` });
  for (let i = 0; i < 7; i++) {
    const bit = document.createElement('span');
    bit.append(...[...emoji.childNodes].map((n) => n.cloneNode(true)));
    layer.append(bit);
    const angle = ((-155 + i * 21.7 + Math.random() * 12) * Math.PI) / 180;
    const far = 30 + Math.random() * 26;
    const [dx, dy] = [Math.cos(angle) * far, Math.sin(angle) * far];
    bit.animate(
      [
        { translate: '-50% -50%', scale: '0.4', opacity: 1 },
        { translate: `calc(-50% + ${dx}px) calc(-50% + ${dy}px)`, scale: '1', opacity: 1, offset: 0.55, easing: 'ease-in' },
        { translate: `calc(-50% + ${dx * 1.15}px) calc(-50% + ${dy + 20}px)`, scale: '0.7', opacity: 0 },
      ],
      { duration: 620 + Math.random() * 140, easing: OUT, fill: 'forwards' },
    );
  }
  document.body.append(layer);
  window.setTimeout(() => layer.remove(), 800);
  emoji.animate({ scale: ['1', '1.4', '1'] }, { duration: 320, easing: OUT });
}

/** O número antigo sai para um lado e o novo entra pelo outro (Roll.tsx). */
export function rollNumber(box: HTMLElement, before: string, up: boolean) {
  const now = box.firstElementChild;
  if (!now || calm()) return;
  const ghost = document.createElement('i');
  ghost.className = 'roll-out';
  ghost.ariaHidden = 'true';
  ghost.textContent = before;
  box.append(ghost);
  ghost.animate({ translate: ['0 0', up ? '0 -80%' : '0 80%'], opacity: [1, 0] }, { duration: 180, easing: OUT, fill: 'forwards' });
  window.setTimeout(() => ghost.remove(), 200);
  now.animate({ translate: [up ? '0 80%' : '0 -80%', '0 0'], opacity: [0, 1] }, { duration: 260, easing: spring });
}

/**
 * Lista que muda de ordem ou de grupo (as pessoas do servidor): cada `[data-slide]` desliza de onde
 * estava. Quem acabou de chegar, ou veio de muito longe, entra de lado. `scope` diz de quem é a lista.
 */
export function useSlide(ref: RefObject<HTMLElement | null>, scope: string, order: string) {
  const last = useRef<{ scope: string; tops: Map<string, number> } | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const items = [...box.querySelectorAll<HTMLElement>('[data-slide]')];
    // Medir centenas de pessoas a cada entrada custaria mais do que o movimento vale.
    if (items.length > 120) {
      last.current = null;
      return;
    }
    for (const a of box.getAnimations({ subtree: true })) if (a.id === 'slide') a.cancel();
    const z = zoomOf(box);
    const base = box.getBoundingClientRect().top;
    const tops = new Map(items.map((el) => [el.dataset.slide!, (el.getBoundingClientRect().top - base) / z + box.scrollTop]));
    const before = last.current?.scope === scope ? last.current.tops : null;
    last.current = { scope, tops };
    if (!before || calm()) return;
    for (const el of items) {
      const was = before.get(el.dataset.slide!);
      const dy = was === undefined ? null : was - tops.get(el.dataset.slide!)!;
      if (dy === 0) continue;
      if (dy === null || Math.abs(dy) > 260) el.animate({ translate: ['12px 0', '0 0'], opacity: [0, 1] }, { id: 'slide', duration: 240, easing: OUT });
      else el.animate({ translate: [`0 ${dy}px`, '0 0'] }, { id: 'slide', duration: 260, easing: OUT });
    }
  }, [ref, scope, order]);
}

/** O conteúdo trocou dentro do mesmo elemento (outro canal, outro servidor): ele surge de novo. */
export function useAppear(ref: RefObject<HTMLElement | null>, key: string) {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (!calm()) ref.current?.animate({ opacity: [0.1, 1], translate: ['0 5px', '0 0'] }, { duration: 160, easing: OUT });
  }, [ref, key]);
}

/**
 * Quadros que mudam de lugar e de tamanho (a chamada): cada `[data-flip]` desliza de onde estava para
 * onde ficou, mesmo se o React montou outro elemento no lugar. `layout` muda quando a arrumação muda.
 */
export function useFlip(ref: RefObject<HTMLElement | null>, layout: string) {
  const rects = useRef(new Map<string, DOMRect>());
  const last = useRef(layout);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    for (const a of box.getAnimations({ subtree: true })) if (a.id === 'flip') a.cancel();
    const measure = () => {
      const b = box.getBoundingClientRect();
      const map = new Map<string, DOMRect>();
      for (const el of box.querySelectorAll<HTMLElement>('[data-flip]')) {
        const r = el.getBoundingClientRect();
        map.set(el.dataset.flip!, new DOMRect(r.left - b.left, r.top - b.top, r.width, r.height));
      }
      return map;
    };
    const now = measure();
    const z = zoomOf(box);
    if (last.current !== layout && !calm()) {
      // A fileira que rola cortaria o quadro que ainda está chegando de fora dela.
      for (const row of box.children) {
        if (!(row instanceof HTMLElement) || row.scrollWidth > row.clientWidth + 1) continue;
        row.dataset.flipping = '';
        window.setTimeout(() => delete row.dataset.flipping, 300);
      }
      for (const el of box.querySelectorAll<HTMLElement>('[data-flip]')) {
        const a = rects.current.get(el.dataset.flip!);
        const b = now.get(el.dataset.flip!)!;
        if (!a || !b.width || (Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1)) continue;
        el.style.transformOrigin = '0 0';
        el.animate(
          { translate: [`${(a.x - b.x) / z}px ${(a.y - b.y) / z}px`, '0 0'], scale: [`${a.width / b.width} ${a.height / b.height}`, '1 1'] },
          { id: 'flip', duration: 280, easing: OUT },
        );
      }
    }
    last.current = layout;
    rects.current = now;
    // Mudou só o tamanho da janela: guarda a posição nova, sem mover nada.
    // (O primeiro aviso vem só por começar a observar, com os quadros ainda deslizando.)
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) first = false;
      else rects.current = measure();
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [ref, layout]);
}
