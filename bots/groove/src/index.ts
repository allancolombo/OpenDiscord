/**
 * Groove 🎵: bot de música do Concord. Entra na chamada de quem pede e toca músicas do YouTube
 * (e SoundCloud, e músicas do Spotify buscadas no YouTube), com fila, votação para pular e autoplay
 * no mesmo estilo quando a fila acaba.
 *
 * Variáveis de ambiente: veja o README.md deste pacote.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { dispose } from '@livekit/rtc-node';
import { Commands } from './commands.js';
import type { AudioMode } from './player.js';
import { Client } from './sdk/client.js';
import { Sources } from './sources.js';
import { fileStorage, serverStorage, Settings } from './store.js';

/** Ligado pelo próprio servidor do Concord (o Groove que vem em todo servidor, server/src/groove.ts). */
const EMBEDDED = process.env.GROOVE_EMBUTIDO === '1';
if (!EMBEDDED) {
  try {
    process.loadEnvFile(resolve(import.meta.dirname, '../.env'));
  } catch {
    // sem .env: usa só as variáveis do ambiente
  }
}

const env = (name: string) => process.env[name]?.trim() || undefined;

const token = env('GROOVE_TOKEN');
if (!token) {
  console.error('[groove] falta GROOVE_TOKEN (o token do bot, de "Meus bots" no Concord). Coloque em bots/groove/.env ou nas variáveis do ambiente.');
  process.exit(1);
}

const client = new Client({
  baseUrl: env('GROOVE_URL') ?? 'http://localhost:3001',
  token,
  publicUrl: env('GROOVE_PUBLIC_URL'),
});

const sources = new Sources({
  ytdlp: env('YTDLP_PATH') ?? 'yt-dlp',
  cookies: env('GROOVE_YTDLP_COOKIES'),
  extraArgs: env('GROOVE_YTDLP_ARGS')?.split(/\s+/) ?? [],
  jsRuntime: env('GROOVE_YTDLP_JS') ?? 'node',
});

/**
 * Como a música chega a quem ouve. "app" (padrão): cada pessoa toca no próprio app, pelo player do
 * YouTube; o Groove só manda o que tocar e o relógio. "servidor": o Groove baixa o áudio (yt-dlp +
 * ffmpeg) e manda pela chamada; precisa de um IP que o YouTube não bloqueie.
 */
const audio: AudioMode = env('GROOVE_AUDIO') === 'servidor' ? 'servidor' : 'app';

let commands: Commands | null = null;
let settings: Settings | null = null;

/**
 * Ligado pelo servidor (a imagem principal não passa pelo start.sh): atualiza o yt-dlp do venv sem
 * esperar, porque o YouTube muda sempre e uma versão velha para de tocar. GROOVE_YTDLP_UPDATE=0 desliga.
 */
function updateYtDlp(bin: string | undefined) {
  if (!bin || env('GROOVE_YTDLP_UPDATE') === '0') return;
  const pip = join(dirname(bin), process.platform === 'win32' ? 'pip.exe' : 'pip');
  if (!existsSync(pip)) return;
  const proc = spawn(pip, ['install', '-q', '--no-cache-dir', '--disable-pip-version-check', '-U', 'yt-dlp[default]'], { stdio: 'ignore' });
  proc.on('error', () => {});
  proc.on('exit', (code) => {
    if (code !== 0) console.error(`[groove] não consegui atualizar o yt-dlp (pip saiu com ${code}); seguindo com a versão instalada`);
  });
}
if (EMBEDDED) updateYtDlp(env('YTDLP_PATH'));

client.on('ready', () => {
  console.log(`[groove] conectado como @${client.me.username} em ${client.servers.size} servidor(es) · música ${audio === 'app' ? 'no app de cada um' : 'pelo servidor'}`);
});
client.on('message', (m) => void commands?.handle(m).catch((err: Error) => console.error('[groove] mensagem:', err)));
client.on('voiceStates', (serverId) => {
  const player = commands?.players.get(serverId);
  player?.checkAlone();
  // Quem está ouvindo mudou: os votos para pular do painel também.
  if (player) commands?.panel.notify(serverId);
});
client.on('panelAction', (action) => void commands?.panel.handle(action));
client.on('serverLeave', (serverId) => {
  void commands?.players.get(serverId)?.destroy();
  settings?.forget(serverId);
});
client.on('revoked', () => {
  console.error('[groove] o token foi trocado ou o bot foi apagado: desligando.');
  void shutdown(1);
});
client.on('error', (err) => console.error('[groove]', err.message));

let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  const players = [...(commands?.players.values() ?? [])];
  await Promise.all(players.map((p) => p.destroy().catch(() => {})));
  await settings?.flush();
  client.close();
  await dispose().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
// Ligado pelo servidor: ele fecha o stdin ao parar (e o sistema fecha se o servidor cair).
if (EMBEDDED) {
  process.stdin.on('end', () => void shutdown(0));
  process.stdin.on('error', () => void shutdown(0));
  process.stdin.resume();
}

try {
  await client.login();
  const storage = env('GROOVE_STORAGE') === 'arquivo' ? fileStorage(env('GROOVE_DATA') ?? 'data/groove.json') : serverStorage(client);
  settings = await Settings.open(storage);
  commands = new Commands({ client, audio, sources, settings, ffmpeg: env('FFMPEG_PATH') ?? 'ffmpeg' });
  console.log(`[groove] configurações em: ${storage.where}`);
} catch (err) {
  console.error(`[groove] não consegui começar: ${(err as Error).message}`);
  await dispose().catch(() => {});
  process.exit(1);
}
