/**
 * Kit "Sombras do Deserto" da mesa de RPG: as contas do livro de regras, sem rede nem banco
 * (tests/table-sombras.mjs). Os nomes seguem o livro: Teste, Aposta, Fôlego, Fardos, Olhos de Teracek.
 */
import { rollDice, type Roll } from './dice.js';
import type { Scene, TableToken } from './tableRules.js';

/** Força, Agilidade, Carisma e Inteligência, na ordem da ficha (e dos Fardos). */
export const ATTRS = ['for', 'agi', 'car', 'int'] as const;
export type Attr = (typeof ATTRS)[number];
const ATTR_NAMES: Record<Attr, string> = { for: 'Força', agi: 'Agilidade', car: 'Carisma', int: 'Inteligência' };
export const BURDENS = ['Ferido', 'Lento', 'Abalado', 'Confuso'] as const;
/** a escada dos dados */
export const GRADES = [4, 6, 8, 10, 12] as const;
export const MAX_EYES = 5;
/** Saúde de todo personagem */
export const HEALTH = 8;

interface Body {
  /** o dano passa por estas duas camadas antes de chegar na Saúde (hp da fichinha) */
  armor: number;
  maxArmor: number;
  breath: number;
  maxBreath: number;
  /** marcados, na ordem de BURDENS */
  burdens: boolean[];
}
export interface Hero extends Body {
  kind: 'heroi';
  dice: Record<Attr, number>;
  /** o Dado das Sombras (d12) está disponível */
  shadow: boolean;
  level: number;
  /** bônus da arma e o atributo com que ela ataca */
  weapon: number;
  hit: Attr;
  origin: string;
  group: string;
  crafts: string[];
  question: string;
  /** Suprimentos e Recursos Raros */
  sp: number;
  rr: number;
  notes: string;
}
export interface Threat extends Body {
  kind: 'ameaca';
  die: number;
  res: number;
  grade: number;
  damage: number;
  /** o dano dela soma os Olhos de Teracek */
  damageEyes: boolean;
  limit: number;
  notes: string;
}
export type Sd = Hero | Threat;

/** O Fôlego de um personagem vem do dado de Força, e a Saúde é igual para todos. */
export function fixHero(t: Pick<TableToken, 'hp' | 'maxHp'>, sd: Sd) {
  if (sd.kind === 'heroi') {
    sd.maxBreath = sd.dice.for;
    t.maxHp = HEALTH;
    t.hp = Math.min(t.hp, HEALTH);
  }
  sd.armor = Math.min(sd.armor, sd.maxArmor);
  sd.breath = Math.min(sd.breath, sd.maxBreath);
}

/** Dano: Armadura, depois Fôlego, depois Saúde. */
export function hit(t: Pick<TableToken, 'hp' | 'sd'>, amount: number) {
  let left = amount;
  const take = (have: number) => {
    const used = Math.min(have, left);
    left -= used;
    return have - used;
  };
  if (t.sd) {
    t.sd.armor = take(t.sd.armor);
    t.sd.breath = take(t.sd.breath);
  }
  t.hp = take(t.hp);
}

/** Fim da Cena: Armadura e Fôlego cheios. Descanso: gasta 1 Suprimento (sem ele, nada feito) e enche a Saúde também. */
export function recover(t: Pick<TableToken, 'hp' | 'maxHp' | 'sd'>, rest: boolean) {
  const { sd } = t;
  if (sd?.kind !== 'heroi') return;
  sd.armor = sd.maxArmor;
  sd.breath = sd.maxBreath;
  if (!rest || !sd.sp) return;
  sd.sp--;
  t.hp = t.maxHp;
}

/** Dano fixo: nível + metade do dado (para cima) + arma; nas ameaças, o da ficha delas. */
export const damageOf = (sd: Sd, eyes: number) =>
  sd.kind === 'heroi' ? sd.level + Math.ceil(sd.dice[sd.hit] / 2) + sd.weapon : sd.damage + (sd.damageEyes ? eyes : 0);

export interface Try {
  kind: 'teste' | 'aposta' | 'dano';
  /** atributo do personagem; nas ameaças, 'ameaca' ou 'recursos' */
  what: Attr | 'ameaca' | 'recursos';
  /** vantagens menos desvantagens, de -2 a 2 */
  edge: number;
  /** usa o Dado das Sombras no lugar do atributo */
  shadow: boolean;
}

/** Rola um Teste (d20 + dado) ou uma Aposta (só o dado, contra os Olhos ou o Grau). null = não combina com a ficha. */
export function tryRoll(sd: Sd, t: Try, eyes: number, roll?: (faces: number) => number): Roll | null {
  if (t.kind === 'dano') return { formula: 'dano', total: damageOf(sd, eyes), dice: [], label: 'Dano' };
  const attr = ATTRS.find((a) => a === t.what);
  if ((sd.kind === 'heroi') !== !!attr) return null;
  const faces = sd.kind === 'heroi' ? (t.shadow ? 12 : sd.dice[attr!]) : t.what === 'recursos' ? sd.res : sd.die;
  const name = (attr ? ATTR_NAMES[attr] : t.what === 'recursos' ? 'Recursos' : 'Ameaça') + (t.shadow && attr ? ' com o Dado das Sombras' : '');

  if (t.kind === 'aposta' || t.what === 'recursos') {
    const made = rollDice(`1d${faces}`, roll)!;
    const goal = sd.kind === 'heroi' ? eyes : sd.grade;
    // Com os Olhos em 0 o planeta não abre brecha.
    const won = made.total > goal && !(sd.kind === 'heroi' && !eyes);
    const why = sd.kind !== 'heroi' ? `Grau ${goal}` : eyes ? `Olhos em ${goal}` : 'os Olhos estão em 0';
    return { ...made, label: `Aposta de ${name}`, outcome: { good: won, text: `${won ? 'Sucesso' : 'Falha'} (${why})` } };
  }
  const extra = t.edge ? `${t.edge > 0 ? '+' : '-'}${Math.abs(t.edge) * 2}` : '';
  const made = rollDice(`1d20+1d${faces}${extra}`, roll)!;
  const marked = sd.kind === 'heroi' && sd.burdens[ATTRS.indexOf(attr!)] ? BURDENS[ATTRS.indexOf(attr!)] : null;
  const outcome =
    made.total >= 20
      ? { good: true, text: 'Sucesso Crítico' }
      : made.total >= 10
        ? { good: true, text: 'Sucesso Parcial' }
        : { good: false, text: marked ? `Falha, com uma Complicação (${marked})` : 'Falha' };
  return { ...made, label: name, outcome };
}

// --- Turnos: não há iniciativa, os lados se alternam --------------------------------------

export type Side = 'jogadores' | 'mestre';
export interface Sides {
  round: number;
  side: Side;
  /** quem já agiu nesta rodada */
  acted: string[];
}
type InTurns = Pick<Scene, 'tokens' | 'sides'>;

const sideOf = (t: TableToken): Side => (t.ownerId ? 'jogadores' : 'mestre');
const other = (s: Side): Side => (s === 'mestre' ? 'jogadores' : 'mestre');
/** Um personagem Morrendo ainda tem turno (Achar Esperança); uma ameaça caída, não. */
const inFight = (t: TableToken) => t.maxHp > 0 && (t.ownerId !== null || t.hp > 0);
const waiting = (scene: InTurns, side: Side) => scene.tokens.some((t) => inFight(t) && sideOf(t) === side && !scene.sides!.acted.includes(t.id));

/** Passa a vez depois que o lado `last` agiu. A rodada nova começa com o lado oposto ao último que agiu. */
function pass(scene: InTurns, last: Side) {
  const s = scene.sides!;
  if (!waiting(scene, other(last)) && !waiting(scene, last)) {
    s.round++;
    s.acted = [];
  }
  s.side = waiting(scene, other(last)) ? other(last) : last;
}

export function startSides(scene: InTurns, side: Side) {
  scene.sides = { round: 1, side, acted: [] };
  if (!waiting(scene, side)) scene.sides.side = other(side);
}

export function setActed(scene: InTurns, token: TableToken, done: boolean) {
  const s = scene.sides;
  if (!s || s.acted.includes(token.id) === done) return;
  if (done) {
    s.acted.push(token.id);
    pass(scene, sideOf(token));
  } else {
    s.acted = s.acted.filter((id) => id !== token.id);
    s.side = sideOf(token);
  }
}

/** Alguém saiu ou caiu: se o lado da vez ficou sem ninguém para agir, a vez passa. */
export function settleSides(scene: InTurns) {
  if (!scene.sides) return;
  if (!scene.tokens.some(inFight)) {
    scene.sides = null;
    return;
  }
  scene.sides.acted = scene.sides.acted.filter((id) => scene.tokens.some((t) => t.id === id));
  if (!waiting(scene, scene.sides.side)) pass(scene, scene.sides.side);
}
