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
  // Periquito animado, pôr do sol retrô e papagaios de todas as cores (desenhos em botArt/loritoArt.ts).
  profile: {
    version: '3',
    avatar: () => svgFramesToGif(loritoAvatarFrames(), 320, LORITO_FRAME_MS),
    banner: () => svgToWebp(loritoBanner()),
    background: () => svgToWebp(loritoBackground()),
    bio: '🦜 O papagaio do Concord: brincadeiras, sementes, níveis, boas-vindas e moderação. Digite l!ajuda para ver tudo o que eu sei fazer.',
    style: {
      theme: { primary: '#b8407c', accent: '#1b1446' },
      decoration: 'aurora',
      effect: 'petalas',
      nameFont: 'arredondada',
      nameColor: { from: '#ff9ad5', to: '#7ee8fa' },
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
