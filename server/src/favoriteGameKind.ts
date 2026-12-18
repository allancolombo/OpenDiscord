/**
 * Qual dos jogos com integração do Concord (placar ao vivo e vitórias contadas) é o jogo favorito do
 * perfil. Com isso o cartão do favorito usa o visual do Concord para o jogo: CS2 em graffiti, Valorant
 * em cartaz, LoL em Hextech e Deadlock em colagem punk. Sem imports, para testar sozinho.
 */
export type FavoriteKind = 'valorant' | 'lol' | 'cs2' | 'deadlock';

/** appid da Steam. Valorant e LoL não estão na Steam. */
const BY_APPID: Record<string, FavoriteKind> = { '730': 'cs2', '1422450': 'deadlock' };

/** Executável que o app desktop vê (em minúsculas). */
const BY_EXE: Record<string, FavoriteKind> = {
  'cs2.exe': 'cs2',
  'deadlock.exe': 'deadlock',
  'project8.exe': 'deadlock',
  'valorant-win64-shipping.exe': 'valorant',
  'valorant.exe': 'valorant',
  'league of legends.exe': 'lol',
};

/** Nome do jogo, para um exe que o admin aprovou com outro nome de arquivo. */
const BY_NAME: Record<string, FavoriteKind> = {
  'counter-strike 2': 'cs2',
  cs2: 'cs2',
  deadlock: 'deadlock',
  valorant: 'valorant',
  'league of legends': 'lol',
};

export function favoriteKind(source: 'steam' | 'app', id: string, name: string): FavoriteKind | null {
  if (source === 'steam') return BY_APPID[id] ?? null;
  return BY_EXE[id.trim().toLowerCase()] ?? BY_NAME[name.trim().toLowerCase()] ?? null;
}
