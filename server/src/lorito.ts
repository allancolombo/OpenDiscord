/**
 * Lorito 🦜, o bot que vem com todo servidor: brincadeiras, sementes, níveis, boas-vindas e
 * moderação (bots/lorito). O mecanismo de bot padrão (criar, pôr em todo servidor, rodar o programa
 * com token novo a cada partida) está em builtinBots.ts. `LORITO=off` desliga tudo isso.
 */
import { LORITO_FRAME_MS, loritoAvatarFrames, loritoBackground, loritoBanner } from './botArt/loritoArt.js';
import { svgFramesToGif, svgToWebp } from './botProfile.js';
import { BuiltinBot } from './builtinBots.js';
import { LORITO_ENABLED, PORT, PUBLIC_URL } from './config.js';
import type { Queries } from './db.js';
import { Perm } from './perm-flags.js';

export const LORITO_NAME = 'Lorito';

/** O cargo do Lorito: o que os comandos dele precisam (limpar, expulsar, banir, castigo...). */
export const LORITO_PERMISSIONS =
  Perm.VIEW_CHANNEL |
  Perm.SEND_MESSAGES |
  Perm.ADD_REACTIONS |
  Perm.ATTACH_FILES |
  Perm.MANAGE_MESSAGES |
  Perm.KICK_MEMBERS |
  Perm.BAN_MEMBERS |
  Perm.MODERATE_MEMBERS;

export const lorito = new BuiltinBot({
  key: 'lorito',
  name: LORITO_NAME,
  username: 'lorito',
  description: 'O papagaio do Concord 🦜: brincadeiras, sementes, níveis, boas-vindas e moderação. Digite l!ajuda.',
  color: '#e86fb0',
  permissions: LORITO_PERMISSIONS,
  enabled: LORITO_ENABLED,
  // Estilo anime, como os cartões dele: foto que acena e pisca, abertura do anime e página de mangá
  // (desenhos em botArt/loritoArt.ts e loritoAnime.ts).
  profile: {
    version: '4',
    avatar: () => svgFramesToGif(loritoAvatarFrames(), 320, LORITO_FRAME_MS),
    banner: () => svgToWebp(loritoBanner()),
    background: () => svgToWebp(loritoBackground()),
    bio: '🦜 O protagonista do Concord! Jogo dados, faço ship, conto seu nível, guardo suas sementes e recebo quem chega. Se alguém aprontar, eu resolvo. Comece com l!ajuda ✨',
    style: {
      theme: { primary: '#c93a94', accent: '#2a1060' },
      decoration: 'prisma',
      effect: 'petalas',
      nameFont: 'impacto',
      nameColor: { from: '#ffe14a', to: '#ff7ac8' },
    },
  },
  hideEnv: /^LORITO_/,
  env: (token) => ({
    LORITO_EMBUTIDO: '1',
    LORITO_TOKEN: token,
    LORITO_STORAGE: 'servidor',
    // Fala com o servidor por dentro; os links que ele manda usam o endereço público.
    OPENDISCORD_URL: `http://127.0.0.1:${PORT}`,
    OPENDISCORD_PUBLIC_URL: PUBLIC_URL,
    ...(process.env.LORITO_PREFIX?.trim() ? { LORITO_PREFIX: process.env.LORITO_PREFIX.trim() } : {}),
  }),
});

/** Id do usuário-bot do Lorito (null quando desligado). */
export const loritoBotId = () => lorito.botId;
export const ensureLorito = () => lorito.ensure();
export const addLoritoTx = (t: Queries, serverId: string, now: number) => lorito.addTx(t, serverId, now);
export const loritoJoined = (server: { id: string }) => lorito.joined(server);
export const startLorito = () => lorito.start();
export const stopLorito = (ms?: number) => lorito.stop(ms);
