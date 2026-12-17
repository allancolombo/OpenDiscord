/**
 * CS2 (app desktop): o placar vem da integração de estado oficial do jogo (desktop/src-tauri/src/cs2.rs,
 * comando `cs2_match`). Para quem está jogando, o CS2 só manda os dados da própria pessoa: mapa, modo,
 * placar CT × TR, quem venceu cada rodada, bomba, K/D/A, MVPs, vida, dinheiro e arma.
 *
 * Aqui ficam o tipo (igual ao server/src/cs2Detail.ts), os nomes em português e o texto curto do placar.
 */

export type Cs2Last = {
  /** null = empate */
  won: boolean | null;
  ally: number;
  enemy: number;
  kills: number;
  deaths: number;
  assists: number;
  mvps: number;
  map: string;
  mode: string;
  /** fim da partida (ms) */
  endedAt: number;
};

export type Cs2Info = {
  state: 'MENU' | 'WARMUP' | 'LIVE' | 'GAMEOVER';
  /** "de_mirage" */
  map: string;
  /** "competitive" */
  mode: string;
  team: 'CT' | 'T' | '';
  ct: number;
  t: number;
  /** Vencedor de cada rodada, em ordem: "C" ou "T". */
  rounds: string;
  roundPhase: string;
  /** planted, exploded, defused ou vazio */
  bomb: string;
  kills: number;
  deaths: number;
  assists: number;
  mvps: number;
  score: number;
  /** -1 = morta, assistindo um colega */
  health: number;
  armor: number;
  money: number;
  roundKills: number;
  /** "ak47" */
  weapon: string;
  name: string;
  last: Cs2Last | null;
};

const MAPS: Record<string, string> = {
  de_dust2: 'Dust II',
  de_mirage: 'Mirage',
  de_inferno: 'Inferno',
  de_nuke: 'Nuke',
  de_overpass: 'Overpass',
  de_vertigo: 'Vertigo',
  de_ancient: 'Ancient',
  de_anubis: 'Anubis',
  de_train: 'Train',
  de_cache: 'Cache',
  de_thera: 'Thera',
  de_mills: 'Mills',
  de_memento: 'Memento',
  de_assembly: 'Assembly',
  de_basalt: 'Basalt',
  de_edin: 'Edin',
  de_palais: 'Palais',
  de_whistle: 'Whistle',
  de_jura: 'Jura',
  de_grail: 'Grail',
  de_brewery: 'Brewery',
  de_dogtown: 'Dogtown',
  de_golden: 'Golden',
  de_rooftop: 'Rooftop',
  de_sanctum: 'Sanctum',
  de_poseidon: 'Poseidon',
  cs_office: 'Office',
  cs_italy: 'Italy',
  cs_agency: 'Agency',
  ar_baggage: 'Baggage',
  ar_shoots: 'Shoots',
  ar_pool_day: 'Pool Day',
};

const MODES: Record<string, string> = {
  competitive: 'Competitivo',
  premier: 'Premier',
  casual: 'Casual',
  deathmatch: 'Mata-mata',
  scrimcomp2v2: 'Dupla',
  wingman: 'Dupla',
  gungameprogressive: 'Corrida armamentista',
  armsrace: 'Corrida armamentista',
  training: 'Treino',
  custom: 'Personalizada',
  cooperative: 'Cooperativo',
  coopmission: 'Cooperativo',
  survival: 'Zona de perigo',
  retakes: 'Retomada',
};

const WEAPONS: Record<string, string> = {
  ak47: 'AK-47',
  m4a1: 'M4A4',
  m4a1_silencer: 'M4A1-S',
  awp: 'AWP',
  deagle: 'Desert Eagle',
  glock: 'Glock-18',
  usp_silencer: 'USP-S',
  hkp2000: 'P2000',
  p250: 'P250',
  fiveseven: 'Five-SeveN',
  tec9: 'Tec-9',
  cz75a: 'CZ75-Auto',
  elite: 'Dual Berettas',
  revolver: 'R8',
  galilar: 'Galil AR',
  famas: 'FAMAS',
  sg556: 'SG 553',
  aug: 'AUG',
  ssg08: 'SSG 08',
  scar20: 'SCAR-20',
  g3sg1: 'G3SG1',
  mac10: 'MAC-10',
  mp9: 'MP9',
  mp7: 'MP7',
  mp5sd: 'MP5-SD',
  ump45: 'UMP-45',
  p90: 'P90',
  bizon: 'PP-Bizon',
  nova: 'Nova',
  xm1014: 'XM1014',
  mag7: 'MAG-7',
  sawedoff: 'Sawed-Off',
  negev: 'Negev',
  m249: 'M249',
  taser: 'Zeus',
  hegrenade: 'Granada',
  flashbang: 'Flash',
  smokegrenade: 'Fumaça',
  molotov: 'Molotov',
  incgrenade: 'Incendiária',
  decoy: 'Chamariz',
  c4: 'C4',
};

const words = (id: string) =>
  id
    .split('_')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');

/** "de_mirage" → "Mirage"; mapa que não conhecemos: sem o prefixo, com maiúsculas. */
export function cs2MapName(id: string): string {
  if (!id) return '';
  return MAPS[id] ?? words(id.replace(/^[a-z]{2}_/, ''));
}

/** "competitive" → "Competitivo". */
export function cs2ModeName(id: string): string {
  if (!id) return '';
  return MODES[id] ?? words(id);
}

/** "ak47" → "AK-47"; facas → "Faca". */
export function cs2WeaponName(id: string): string {
  if (!id) return '';
  if (/^(knife|bayonet)/.test(id)) return 'Faca';
  return WEAPONS[id] ?? id.toUpperCase();
}

/** Placar do lado da pessoa e do outro (sem lado: CT primeiro). */
export function cs2Score(m: Pick<Cs2Info, 'team' | 'ct' | 't'>): { ally: number; enemy: number } {
  return m.team === 'T' ? { ally: m.t, enemy: m.ct } : { ally: m.ct, enemy: m.t };
}

/** Lado do adversário. */
export const cs2Enemy = (team: Cs2Info['team']): 'CT' | 'T' => (team === 'T' ? 'CT' : 'T');

/** Número da rodada em andamento (ou a última, no fim do jogo). */
export function cs2Round(m: Pick<Cs2Info, 'ct' | 't' | 'state'>): number {
  return m.state === 'GAMEOVER' ? m.ct + m.t : m.ct + m.t + 1;
}

/** Resultado de uma partida terminada. */
export function cs2Result(l: Pick<Cs2Last, 'won'>): { label: string; tone: 'win' | 'loss' | 'draw' } {
  if (l.won === null) return { label: 'Empate', tone: 'draw' };
  return l.won ? { label: 'Vitória', tone: 'win' } : { label: 'Derrota', tone: 'loss' };
}

/** Texto curto do placar (lista de quem está em call, notificações): "Competitivo · Mirage · 8–5". */
export function cs2Detail(m: Cs2Info | null): string {
  if (!m) return '';
  const map = cs2MapName(m.map);
  const mode = cs2ModeName(m.mode);
  const { ally, enemy } = cs2Score(m);
  if (m.state === 'MENU') return 'No menu';
  if (m.state === 'WARMUP') return ['Aquecimento', mode, map].filter(Boolean).join(' · ');
  if (m.state === 'GAMEOVER') return ['Fim de partida', map, `${ally}–${enemy}`].filter(Boolean).join(' · ');
  return [mode, map, `${ally}–${enemy}`].filter(Boolean).join(' · ');
}
