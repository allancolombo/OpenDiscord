/**
 * Groove 🎵, o bot de música que vem com todo servidor (bots/groove): toca na chamada pelo LiveKit,
 * com fila, autoplay e o painel que abre ao clicar nele na chamada (B3). O mecanismo de bot padrão
 * está em builtinBots.ts. `GROOVE=off` desliga.
 *
 * O programa precisa do ffmpeg e do yt-dlp (o Dockerfile da raiz instala os dois). Sem o LiveKit
 * ligado ele responde, mas não entra em chamada.
 */
import { GROOVE_FRAME_MS, grooveAvatarFrames, grooveBackground, grooveBanner } from './botArt/grooveArt.js';
import { svgFramesToGif, svgToWebp } from './botProfile.js';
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
  // Estilo anime, como os cartões dele: a foto curtindo o som, a banda e o pôster de show (desenhos em
  // botArt/grooveArt.ts e grooveAnime.ts).
  profile: {
    version: '5',
    avatar: () => svgFramesToGif(grooveAvatarFrames(), 320, GROOVE_FRAME_MS),
    banner: () => svgToWebp(grooveBanner()),
    background: () => svgToWebp(grooveBackground()),
    bio: '🎧 DJ oficial do Concord! Pede que eu toco: monto a fila, emendo uma música na outra e, se acabar, sigo no mesmo estilo. Digite !ajuda ou clique em mim na chamada 🤘',
    style: {
      theme: { primary: '#0c3a2b', accent: '#051a16' },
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
