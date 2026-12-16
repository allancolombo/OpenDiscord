/**
 * Groove 🎵, o bot de música que vem com todo servidor (bots/groove): toca na chamada pelo LiveKit,
 * com fila, autoplay e o painel que abre ao clicar nele na chamada (B3). O mecanismo de bot padrão
 * está em builtinBots.ts. `GROOVE=off` desliga.
 *
 * O programa precisa do ffmpeg e do yt-dlp (o Dockerfile da raiz instala os dois). Sem o LiveKit
 * ligado ele responde, mas não entra em chamada.
 */
import { grooveAvatar, grooveBackground, grooveBanner } from './botArt/grooveArt.js';
import { svgToPng, svgToWebp } from './botProfile.js';
import { BuiltinBot } from './builtinBots.js';
import { GROOVE_ENABLED, PORT, PUBLIC_URL } from './config.js';
import { Perm } from './perm-flags.js';

export const GROOVE_NAME = 'Groove';

/** O cargo do Groove: ler e responder nos canais, entrar na chamada e tocar. */
export const GROOVE_PERMISSIONS = Perm.VIEW_CHANNEL | Perm.SEND_MESSAGES | Perm.CONNECT | Perm.SPEAK;

export const groove = new BuiltinBot({
  key: 'groove',
  name: GROOVE_NAME,
  username: 'groove',
  description: 'O bot de música do Concord 🎵: toca na sua chamada, com fila e autoplay no mesmo estilo. Digite !ajuda, ou clique nele na chamada.',
  color: '#22c55e',
  permissions: GROOVE_PERMISSIONS,
  enabled: GROOVE_ENABLED,
  // Gibi e videogame antigo em fundo verde (desenhos em botArt/grooveArt.ts).
  profile: {
    version: '3',
    avatar: () => svgToPng(grooveAvatar(), 512),
    banner: () => svgToWebp(grooveBanner()),
    background: () => svgToWebp(grooveBackground()),
    bio: '🎧 Toco música na sua chamada, cada um no próprio app: fila, autoplay no mesmo estilo e transição entre as músicas. Digite !ajuda ou clique em mim na chamada.',
    style: {
      theme: { primary: '#178a46', accent: '#06281f' },
      decoration: 'neon',
      effect: 'faiscas',
      nameFont: 'gibi',
      nameColor: { from: '#ffd23f', to: '#ff6a1f' },
    },
  },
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
