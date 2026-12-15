/**
 * Groove 🎵, o bot de música que vem com todo servidor (bots/groove): toca na chamada pelo LiveKit,
 * com fila, autoplay e o painel que abre ao clicar nele na chamada (B3). O mecanismo de bot padrão
 * está em builtinBots.ts. `GROOVE=off` desliga.
 *
 * O programa precisa do ffmpeg e do yt-dlp (o Dockerfile da raiz instala os dois). Sem o LiveKit
 * ligado ele responde, mas não entra em chamada.
 */
import { BuiltinBot } from './builtinBots.js';
import { GROOVE_ENABLED, PORT, PUBLIC_URL } from './config.js';
import { GROOVE_SVG } from './grooveAvatar.js';
import { Perm } from './perm-flags.js';

export const GROOVE_NAME = 'Groove';

/** O cargo do Groove: ler e responder nos canais, entrar na chamada e tocar. */
export const GROOVE_PERMISSIONS = Perm.VIEW_CHANNEL | Perm.SEND_MESSAGES | Perm.CONNECT | Perm.SPEAK;

export const groove = new BuiltinBot({
  key: 'groove',
  name: GROOVE_NAME,
  username: 'groove',
  description: 'O bot de música do Concord 🎵: toca na sua chamada, com fila e autoplay no mesmo estilo. Digite !ajuda, ou clique nele na chamada.',
  color: '#8b5cf6',
  permissions: GROOVE_PERMISSIONS,
  enabled: GROOVE_ENABLED,
  avatar: { version: '1', svg: GROOVE_SVG },
  // As de conexão vêm daqui; as do yt-dlp e do ffmpeg (GROOVE_YTDLP_*, YTDLP_PATH...) passam.
  hideEnv: /^GROOVE_(TOKEN|URL|PUBLIC_URL|STORAGE|DATA|EMBUTIDO)$/,
  env: (token) => ({
    GROOVE_EMBUTIDO: '1',
    GROOVE_TOKEN: token,
    GROOVE_STORAGE: 'servidor',
    GROOVE_URL: `http://127.0.0.1:${PORT}`,
    GROOVE_PUBLIC_URL: PUBLIC_URL,
  }),
});

export const grooveBotId = () => groove.botId;
