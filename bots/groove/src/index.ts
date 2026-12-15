/**
 * Groove 🎵: bot de música do Concord. Entra na chamada de quem pede e toca músicas do YouTube
 * (e SoundCloud, e músicas do Spotify buscadas no YouTube), com fila, votação para pular e autoplay
 * no mesmo estilo quando a fila acaba.
 *
 * Variáveis de ambiente: veja o README.md deste pacote.
 */
import { resolve } from 'node:path';
import { dispose } from '@livekit/rtc-node';
import { Commands } from './commands.js';
import { Client } from './sdk/client.js';
import { Sources } from './sources.js';
import { fileStorage, serverStorage, Settings } from './store.js';

try {
  process.loadEnvFile(resolve(import.meta.dirname, '../.env'));
} catch {
  // sem .env: usa só as variáveis do ambiente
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

let commands: Commands | null = null;
let settings: Settings | null = null;

client.on('ready', () => {
  console.log(`[groove] conectado como @${client.me.username} em ${client.servers.size} servidor(es)`);
});
client.on('message', (m) => void commands?.handle(m).catch((err: Error) => console.error('[groove] mensagem:', err)));
client.on('voiceStates', (serverId) => commands?.players.get(serverId)?.checkAlone());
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

try {
  await client.login();
  const storage = env('GROOVE_STORAGE') === 'arquivo' ? fileStorage(env('GROOVE_DATA') ?? 'data/groove.json') : serverStorage(client);
  settings = await Settings.open(storage);
  commands = new Commands({ client, sources, settings, ffmpeg: env('FFMPEG_PATH') ?? 'ffmpeg' });
  console.log(`[groove] configurações em: ${storage.where}`);
} catch (err) {
  console.error(`[groove] não consegui começar: ${(err as Error).message}`);
  await dispose().catch(() => {});
  process.exit(1);
}
